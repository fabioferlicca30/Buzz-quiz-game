
const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const questionBank = require('./lib/QuestionBank');
const brainfightingBank = require('./lib/BrainfightingBank');
const gridGame = require('./lib/GridGame');
const { GameRoom } = require('./lib/GameRoom');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/categories', (req, res) => {
  // Non tutte le discipline hanno contenuti per la sfida finale (problemi a buzzer o griglie):
  // chi crea una partita "Solo Brainfighting" deve poter scegliere solo quelle che ce li hanno.
  const brainfight = [...new Set([...brainfightingBank.getCategories(), ...gridGame.supportedCategories()])].sort();
  res.json({
    categories: questionBank.getCategories(),
    nicheCategories: questionBank.getNicheCategories(),
    brainfightCategories: brainfight,
  });
});

app.post('/api/questions', (req, res) => {
  try {
    const question = questionBank.addQuestion(req.body);
    res.status(201).json({ question });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/stats', (req, res) => {
  res.json({ totalQuestions: questionBank.getAll().length, categories: questionBank.getCategories() });
});

const rooms = new Map();
const socketRoomCode = new Map();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function publicLobbies() {
  return [...rooms.values()]
    .filter((r) => r.visibility === 'public' && r.state === 'lobby')
    .map((r) => ({
      code: r.code,
      players: r.connectedCount,
      mode: r.mode,
      difficulty: r.difficulty,
      categories: r.categories,
    }));
}

function broadcastLobbyState(room) {
  io.to(room.code).emit('lobby:update', room.publicSummary());
  if (room.visibility === 'public') {
    io.emit('lobby:publicList', publicLobbies());
  }
}

io.on('connection', (socket) => {
  socket.on('lobby:create', ({ nickname, visibility, mode, difficulty, categories, hostMode, winningScore, impostorManches, seen }, cb) => {
    if (!nickname || !nickname.trim()) return cb && cb({ error: 'Nickname mancante' });
    const code = generateCode();
    const room = new GameRoom(code, socket.id, { visibility, mode, difficulty, categories, hostMode, winningScore, impostorManches });
    room.addPlayer(socket.id, nickname.trim());
    room.learnFrom(seen); // ciò che questo telefono ha già visto, anche in altre stanze
    rooms.set(code, room);
    socketRoomCode.set(socket.id, code);
    socket.join(code);
    cb && cb({ ok: true, code, summary: room.publicSummary() });
    broadcastLobbyState(room);
  });

  socket.on('lobby:join', ({ code, nickname, seen }, cb) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return cb && cb({ error: 'Codice partita non trovato' });
    if (room.state !== 'lobby') return cb && cb({ error: 'La partita è già iniziata' });
    if (!nickname || !nickname.trim()) return cb && cb({ error: 'Nickname mancante' });
    room.addPlayer(socket.id, nickname.trim());
    room.learnFrom(seen);
    socketRoomCode.set(socket.id, room.code);
    socket.join(room.code);
    cb && cb({ ok: true, code: room.code, summary: room.publicSummary() });
    broadcastLobbyState(room);
  });

  socket.on('lobby:joinPublic', ({ nickname, seen }, cb) => {
    const open = [...rooms.values()].find((r) => r.visibility === 'public' && r.state === 'lobby');
    if (!open) return cb && cb({ error: 'Nessuna partita pubblica disponibile al momento, creane una tu!' });
    if (!nickname || !nickname.trim()) return cb && cb({ error: 'Nickname mancante' });
    open.addPlayer(socket.id, nickname.trim());
    open.learnFrom(seen);
    socketRoomCode.set(socket.id, open.code);
    socket.join(open.code);
    cb && cb({ ok: true, code: open.code, summary: open.publicSummary() });
    broadcastLobbyState(open);
  });

  socket.on('lobby:list', (cb) => {
    cb && cb({ lobbies: publicLobbies() });
  });

  // Rientro dopo una caduta di connessione o dopo aver chiuso il browser: il giocatore riprende
  // la sua scheda (punteggio, eliminazione, qualificazione) invece di ripartire da capo, e il
  // server gli ridisegna davanti esattamente il momento in cui è la partita.
  socket.on('lobby:reconnect', ({ code, nickname, onlyIfFree, seen }, cb) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return cb && cb({ error: 'Partita non più attiva', reason: 'roomGone' });

    // Un socket è "vivo" solo se il server ce l'ha ancora tra le connessioni aperte: se il
    // browser è stato chiuso di colpo, la disconnessione può non essere ancora arrivata e il
    // posto risulterebbe occupato da un socket fantasma.
    const isLive = (id) => io.sockets.sockets.has(id) && id !== socket.id;
    let player = room.reconnectPlayer(socket.id, nickname, isLive);

    // In lobby chi si disconnette viene tolto del tutto dall'elenco: non c'è un posto da
    // recuperare, ma non c'è neanche motivo di respingerlo. Rientra semplicemente.
    // Non vale per la riserva condivisa del browser (onlyIfFree): quella può solo riprendere un
    // posto libero, altrimenti una seconda scheda entrerebbe come doppione della prima.
    if (!player && !onlyIfFree && room.state === 'lobby' && nickname && nickname.trim()) {
      room.addPlayer(socket.id, nickname.trim());
      player = room.players.get(socket.id);
    }
    if (!player) {
      const wanted = String(nickname || '').trim().toLowerCase();
      const taken = room.playerList.some((p) => p.connected && p.nickname.trim().toLowerCase() === wanted);
      return cb && cb({ error: 'Nessun posto da recuperare con questo nome', reason: taken ? 'seatTaken' : 'noSeat' });
    }

    room.learnFrom(seen);
    socketRoomCode.set(socket.id, room.code);
    socket.join(room.code);
    cb && cb({
      ok: true,
      code: room.code,
      state: room.state,
      you: {
        id: player.id,
        nickname: player.nickname,
        score: player.score,
        eliminated: player.eliminated,
        spectator: room.isSpectator(player),
      },
      summary: room.publicSummary(),
    });
    // Ricostruisce la schermata: domanda ancora aperta col tempo che resta, pausa col pulsante
    // "Pronto", griglia, buzz o classifica finale, a seconda di dove siamo arrivati.
    if (room.state !== 'lobby') room.resumeFor(io, socket.id);
    room.notifyReadyWatcher();
    broadcastLobbyState(room);
  });

  socket.on('lobby:start', (cb) => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostSocketId !== socket.id) return cb && cb({ error: 'Solo il presentatore (host) può avviare la partita' });
    if (room.connectedCount < 2) return cb && cb({ error: 'Servono almeno 2 giocatori per iniziare' });
    if (room.state !== 'lobby') return cb && cb({ error: 'Partita già avviata' });
    cb && cb({ ok: true });
    io.emit('lobby:publicList', publicLobbies());
    room.run(io).catch((err) => {
      console.error('Errore durante la partita', room.code, err);
      io.to(room.code).emit('error', { message: 'Si è verificato un errore nella partita.' });
    });
  });

  socket.on('game:answer', ({ answerIndex }) => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    room.submitAnswer(socket.id, answerIndex);
  });

  // Fase "brainfighting": il giocatore preme il pulsante rosso per prenotarsi.
  socket.on('game:buzz', () => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    room.buzz(socket.id);
  });

  // Fase "brainfighting": il giocatore che si è prenotato sceglie una risposta.
  socket.on('game:brainfightAnswer', ({ answerIndex }) => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    room.submitBrainfightAnswer(socket.id, answerIndex);
  });

  // Sfida a griglia: il giocatore prova a riempire una casella.
  socket.on('grid:answer', ({ cellIndex, answer }, cb) => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    room.submitGridAnswer(socket.id, cellIndex, answer, cb);
  });

  // Sfida a griglia: il giocatore libera una casella già riempita, per spostarne il nome.
  socket.on('grid:clear', ({ cellIndex } = {}, cb) => {
    const room = rooms.get(socketRoomCode.get(socket.id));
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    room.clearGridCell(socket.id, cellIndex, cb);
  });

  // Sfida a griglia: il giocatore getta la spugna. Tiene le caselle già completate, ma smette
  // di poterne aggiungere; se si arrendono tutti la griglia si chiude senza aspettare il tempo.
  socket.on('grid:giveUp', (_payload, cb) => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    const res = room.giveUpGrid(socket.id, cb);
    if (res) {
      io.to(room.code).emit('grid:gaveUp', { ...room.gridGiveUpStatus(), nickname: res.nickname, id: socket.id });
    }
  });

  // ---- Modalità impostore ------------------------------------------------
  // Le risposte tornano solo a chi le manda: la parola segreta e i tiri della morra non devono
  // mai finire in un evento di stanza.
  const withRoom = (fn) => (payload, cb) => {
    const room = rooms.get(socketRoomCode.get(socket.id));
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    fn(room, payload || {}, cb);
  };

  socket.on('impostor:submitWord', withRoom((room, { word }, cb) => {
    room.submitImpostorWord(socket.id, word, cb);
  }));

  socket.on('impostor:vote', withRoom((room, { targetId }, cb) => {
    const res = room.submitImpostorVote(socket.id, targetId, cb);
    // Si dice quanti hanno votato, mai chi: il conteggio serve a far capire che si sta aspettando.
    if (res) io.to(room.code).emit('impostor:voteStatus', res);
  }));

  socket.on('impostor:throw', withRoom((room, { symbol }, cb) => {
    const res = room.submitImpostorThrow(socket.id, symbol, cb);
    // Solo QUANTI hanno tirato. I simboli restano nascosti finché non hanno tirato tutti,
    // altrimenti chi tira per ultimo vince sempre.
    if (res) io.to(room.code).emit('impostor:throwStatus', res);
  }));

  socket.on('impostor:guess', withRoom((room, { word }, cb) => {
    room.submitImpostorGuess(socket.id, word, cb);
  }));

  // Il giocatore conferma di essere pronto a passare alla domanda successiva.
  socket.on('game:ready', () => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    room.markReady(socket.id);
  });

  // Il giocatore abbandona SOLO la partita in corso: resta nella stanza/sessione e potrà
  // rientrare nella prossima partita, ma non deve più cliccare "Pronto" né rispondere ora.
  socket.on('match:leave', (cb) => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.state === 'lobby' || room.state === 'finished') {
      return cb && cb({ error: 'Nessuna partita in corso da abbandonare al momento.' });
    }
    room.leaveMatch(socket.id);
    cb && cb({ ok: true });
    broadcastLobbyState(room);
  });

  // Avvia una nuova partita nella stessa stanza/sessione, mantenendo la classifica cumulativa.
  socket.on('match:next', (cb) => {
    const code = socketRoomCode.get(socket.id);
    const room = rooms.get(code);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostSocketId !== socket.id) return cb && cb({ error: 'Solo il presentatore (host) può avviare una nuova partita' });
    if (room.state !== 'finished') return cb && cb({ error: 'La partita in corso non è ancora finita' });
    const started = room.startNextMatch(io);
    if (!started) return cb && cb({ error: 'Impossibile avviare una nuova partita' });
    cb && cb({ ok: true });
  });

  // Il giocatore lascia del tutto la stanza/sessione (equivalente a disconnettersi, ma esplicito).
  socket.on('session:leave', () => {
    handleLeave(socket);
    socket.disconnect(true);
  });

  socket.on('disconnect', () => {
    handleLeave(socket);
  });
});

// Logica condivisa tra "disconnessione di rete" e "uscita esplicita dalla sessione".
function handleLeave(socket) {
  const code = socketRoomCode.get(socket.id);
  const room = rooms.get(code);
  if (!room) return;
  const player = room.players.get(socket.id);
  socketRoomCode.delete(socket.id);
  if (player && room.state !== 'lobby') {
    // A partita in corso non si esce per una disconnessione: parte la tolleranza, e chi
    // rientra in tempo ritrova il suo posto. Vedi RECONNECT_GRACE_MS in GameRoom.js.
    room.markDisconnected(player);
  } else if (player) {
    player.connected = false;
  }

  if (room.state === 'lobby') {
    room.removePlayer(socket.id);
    if (room.hostSocketId === socket.id) {
      const next = room.playerList[0];
      if (next) {
        room.hostSocketId = next.id;
        next.isHost = true;
      }
    }
    if (room.playerList.length === 0) {
      rooms.delete(room.code);
    }
  } else {
    room.notifyReadyWatcher();
  }
  broadcastLobbyState(room);
}

server.listen(PORT, () => {
  console.log(`Quiz Party in ascolto sulla porta ${PORT}`);
});
