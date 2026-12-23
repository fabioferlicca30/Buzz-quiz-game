
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const questionBank = require('./lib/QuestionBank');
const brainfightingBank = require('./lib/BrainfightingBank');
const gridGame = require('./lib/GridGame');
const { GameRoom } = require('./lib/GameRoom');

const app = express();
const server = http.createServer(app);
// I tempi del battito si accorciano solo nei test, per non aspettare un minuto a ogni caduta.
const io = new Server(server, {
  pingInterval: Number(process.env.PING_INTERVAL_MS) || 25000,
  pingTimeout: Number(process.env.PING_TIMEOUT_MS) || 20000,
});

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

// Ogni stanza ha due canali. `codice` è la partita: lo ascolta chi gioca o guarda. `codice:fuori`
// è la sala di chi è uscito dalla partita: riceve solo l'andamento, mai domande o risposte. Chi
// esce cambia canale, quindi il gioco non ha bisogno di sapere chi non deve vederlo.
const outside = (code) => `${code}:fuori`;

// Chi è seduto a questa connessione: { room, player }, oppure {} se non è in nessuna stanza.
function seatOf(socket) {
  const room = rooms.get(socket.data.code);
  const player = room && room.players.get(socket.data.playerId);
  return player && player.socketId === socket.id ? { room, player } : {};
}

// Aggancia una connessione al posto di un giocatore. Il canale col nome del giocatore è quello
// che permette alla stanza di scrivergli con io.to(id) qualunque sia la sua connessione.
function sit(socket, room, player) {
  socket.data.code = room.code;
  socket.data.playerId = player.id;
  socket.join(player.id);
  socket.join(player.leftMatch && isPlayingNow(room) ? outside(room.code) : room.code);
}

const isPlayingNow = (room) => room.state !== 'lobby' && room.state !== 'finished';

// Quello che serve al telefono per sapere chi è, e per dimostrarlo al prossimo rientro.
const youAre = (room, player) => ({
  id: player.id,
  token: player.token,
  nickname: player.nickname,
  score: player.score,
  eliminated: player.eliminated,
  spectator: room.isSpectator(player),
  leftMatch: player.leftMatch && isPlayingNow(room),
});

function openRoom(code, hostId, settings) {
  const room = new GameRoom(code, hostId, settings);
  room.onChange = () => {
    if (room.playerList.every((p) => p.gone)) { rooms.delete(code); return; } // se ne sono andati tutti
    broadcastLobbyState(room);
  };
  room.onProgress = () => {
    if (room.playerList.some((p) => p.leftMatch && p.connected)) io.to(outside(code)).emit('match:progress', room.progress());
  };
  rooms.set(code, room);
  return room;
}

const newId = () => 'p' + crypto.randomBytes(6).toString('hex');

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
    .filter((r) => r.visibility === 'public' && r.state === 'lobby' && r.connectedCount > 0)
    .map((r) => ({
      code: r.code,
      players: r.connectedCount,
      mode: r.mode,
      difficulty: r.difficulty,
      categories: r.categories,
    }));
}

function broadcastLobbyState(room) {
  room.refreshHost();
  io.to(room.code).to(outside(room.code)).emit('lobby:update', room.publicSummary());
  if (room.visibility === 'public') {
    io.emit('lobby:publicList', publicLobbies());
  }
}

io.on('connection', (socket) => {
  // Un posto nuovo, oppure il proprio se con quel nome ce n'è uno rimasto vuoto: chi rientra
  // riscrivendo il codice non deve comparire due volte.
  const enter = (room, nickname, seen, cb) => {
    const back = room.reconnectPlayer(socket.id, { nickname });
    const player = back ? back.player : room.addPlayer(newId(), nickname.trim(), { socketId: socket.id });
    room.learnFrom(seen); // ciò che questo telefono ha già visto, anche in altre stanze
    sit(socket, room, player);
    cb && cb({ ok: true, code: room.code, you: youAre(room, player), summary: room.publicSummary() });
    broadcastLobbyState(room);
  };

  socket.on('lobby:create', ({ nickname, visibility, mode, difficulty, categories, hostMode, winningScore, impostorManches, impostorGiri, seen }, cb) => {
    if (!nickname || !nickname.trim()) return cb && cb({ error: 'Nickname mancante' });
    const room = openRoom(generateCode(), null, { visibility, mode, difficulty, categories, hostMode, winningScore, impostorManches, impostorGiri });
    enter(room, nickname, seen, cb);
  });

  socket.on('lobby:join', ({ code, nickname, seen }, cb) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return cb && cb({ error: 'Codice partita non trovato' });
    if (room.state !== 'lobby') return cb && cb({ error: 'La partita è già iniziata' });
    if (!nickname || !nickname.trim()) return cb && cb({ error: 'Nickname mancante' });
    enter(room, nickname, seen, cb);
  });

  socket.on('lobby:joinPublic', ({ nickname, seen }, cb) => {
    const open = [...rooms.values()].find((r) => r.visibility === 'public' && r.state === 'lobby' && r.connectedCount > 0);
    if (!open) return cb && cb({ error: 'Nessuna partita pubblica disponibile al momento, creane una tu!' });
    if (!nickname || !nickname.trim()) return cb && cb({ error: 'Nickname mancante' });
    enter(open, nickname, seen, cb);
  });

  socket.on('lobby:list', (cb) => {
    cb && cb({ lobbies: publicLobbies() });
  });

  // Rientro dopo una caduta di connessione, un ricaricamento o una scheda riaperta: il giocatore
  // riprende il suo posto e il server gli ridisegna davanti il momento in cui è la partita.
  socket.on('lobby:reconnect', ({ code, nickname, token, onlyIfFree, seen }, cb) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return cb && cb({ error: 'Partita non più attiva', reason: 'roomGone' });

    // Una connessione è "viva" solo se il server ce l'ha ancora tra quelle aperte.
    const isLive = (id) => io.sockets.sockets.has(id);
    const back = room.reconnectPlayer(socket.id, { token, nickname, isLive, onlyIfFree });
    let player = back && back.player;

    if (!player) {
      const wanted = String(nickname || '').trim().toLowerCase();
      const taken = room.playerList.some((p) => p.connected && (p.token === token || p.nickname.trim().toLowerCase() === wanted));
      // In sala d'attesa, se il posto è scaduto, ci si risiede: col proprio gettone, così chi
      // aveva creato la stanza la ritrova sua.
      if (room.state === 'lobby' && wanted && !taken) {
        player = room.addPlayer(newId(), nickname.trim(), { socketId: socket.id, token: /^[0-9a-f]{24}$/.test(token || '') ? token : null });
      } else {
        return cb && cb({ error: 'Nessun posto da recuperare con questo nome', reason: taken ? 'seatTaken' : 'noSeat' });
      }
    }

    // Il vecchio filo dello stesso posto va staccato, altrimenti due schede giocherebbero insieme.
    const old = back && back.replaced && io.sockets.sockets.get(back.replaced);
    if (old) {
      old.data = {};
      old.emit('session:replaced');
      old.disconnect(true);
    }

    room.learnFrom(seen);
    sit(socket, room, player);
    const you = youAre(room, player);
    cb && cb({
      ok: true,
      code: room.code,
      state: room.state,
      you,
      progress: you.leftMatch ? room.progress() : null,
      summary: room.publicSummary(),
    });
    // Ricostruisce la schermata: domanda ancora aperta col tempo che resta, pausa col pulsante
    // "Pronto", griglia, buzz o classifica finale, a seconda di dove siamo arrivati.
    if (room.state !== 'lobby' && !you.leftMatch) room.resumeFor(io, player.id);
    room.wakeWaiters();
    broadcastLobbyState(room);
    room.progressChanged();
  });

  // Una scheda che torna in primo piano controlla di essere ancora seduta e si rimette in pari:
  // mentre dormiva può essersi persa qualunque cosa, a cominciare da chi avvia la partita.
  socket.on('lobby:sync', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ ok: false });
    const you = youAre(room, player);
    cb && cb({ ok: true, state: room.state, you, progress: you.leftMatch ? room.progress() : null, summary: room.publicSummary() });
  });

  // Vedi vouchFor in GameRoom: una scheda sveglia garantisce per le altre dello stesso browser.
  socket.on('presence:siblings', ({ tokens } = {}) => {
    const { room } = seatOf(socket);
    if (room && Array.isArray(tokens)) room.vouchFor(tokens.slice(0, 12));
  });

  // Chi può avviare toglie dall'elenco un posto rimasto vuoto, per non doverlo aspettare.
  socket.on('lobby:remove', ({ id } = {}, cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `Può farlo solo ${room.hostName}` });
    const target = room.players.get(id);
    if (room.state !== 'lobby' || !target || target.connected) return cb && cb({ error: 'Si può togliere solo chi è disconnesso, prima di cominciare' });
    room.removePlayer(id);
    cb && cb({ ok: true });
    broadcastLobbyState(room);
  });

  socket.on('lobby:start', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `La partita la può avviare solo ${room.hostName}` });
    // Contano anche i posti di chi è caduto da poco: hanno la tolleranza per tornare.
    if (room.players.size < 2) return cb && cb({ error: 'Servono almeno 2 giocatori per iniziare' });
    if (room.state !== 'lobby') return cb && cb({ error: 'Partita già avviata' });
    cb && cb({ ok: true });
    room.run(io).catch((err) => {
      console.error('Errore durante la partita', room.code, err);
      io.to(room.code).emit('error', { message: 'Si è verificato un errore nella partita.' });
    });
    io.emit('lobby:publicList', publicLobbies());
  });

  socket.on('game:answer', ({ answerIndex }) => {
    const { room, player } = seatOf(socket);
    if (room) room.submitAnswer(player.id, answerIndex);
  });

  // Fase "brainfighting": il giocatore preme il pulsante rosso per prenotarsi.
  socket.on('game:buzz', () => {
    const { room, player } = seatOf(socket);
    if (room) room.buzz(player.id);
  });

  // Fase "brainfighting": il giocatore che si è prenotato sceglie una risposta.
  socket.on('game:brainfightAnswer', ({ answerIndex }) => {
    const { room, player } = seatOf(socket);
    if (room) room.submitBrainfightAnswer(player.id, answerIndex);
  });

  // Sfida a griglia: il giocatore prova a riempire una casella.
  socket.on('grid:answer', ({ cellIndex, answer }, cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    room.submitGridAnswer(player.id, cellIndex, answer, cb);
  });

  // Sfida a griglia: il giocatore libera una casella già riempita, per spostarne il nome.
  socket.on('grid:clear', ({ cellIndex } = {}, cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    room.clearGridCell(player.id, cellIndex, cb);
  });

  // Sfida a griglia: il giocatore getta la spugna. Tiene le caselle già completate, ma smette
  // di poterne aggiungere; se si arrendono tutti la griglia si chiude senza aspettare il tempo.
  socket.on('grid:giveUp', (_payload, cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    const res = room.giveUpGrid(player.id, cb);
    if (res) {
      io.to(room.code).emit('grid:gaveUp', { ...room.gridGiveUpStatus(), nickname: res.nickname, id: player.id });
    }
  });

  // ---- Modalità impostore ------------------------------------------------
  // Le risposte tornano solo a chi le manda: la parola segreta e i tiri della morra non devono
  // mai finire in un evento di stanza.
  const withRoom = (fn) => (payload, cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    fn(room, payload || {}, cb, player.id);
  };

  socket.on('impostor:submitWord', withRoom((room, { word }, cb, me) => {
    room.submitImpostorWord(me, word, cb);
  }));

  socket.on('impostor:vote', withRoom((room, { targetId }, cb, me) => {
    const res = room.submitImpostorVote(me, targetId, cb);
    // Si dice quanti hanno votato, mai chi: il conteggio serve a far capire che si sta aspettando.
    if (res) io.to(room.code).emit('impostor:voteStatus', res);
  }));

  socket.on('impostor:throw', withRoom((room, { symbol }, cb, me) => {
    const res = room.submitImpostorThrow(me, symbol, cb);
    // Solo QUANTI hanno tirato. I simboli restano nascosti finché non hanno tirato tutti,
    // altrimenti chi tira per ultimo vince sempre.
    if (res) io.to(room.code).emit('impostor:throwStatus', res);
  }));

  socket.on('impostor:guess', withRoom((room, { word }, cb, me) => {
    room.submitImpostorGuess(me, word, cb);
  }));

  // Il giocatore conferma di essere pronto a passare alla domanda successiva.
  socket.on('game:ready', () => {
    const { room, player } = seatOf(socket);
    if (room) room.markReady(player.id);
  });

  // Il giocatore esce SOLO dalla partita in corso: passa nella sala da cui la segue, e da lì può
  // rientrare. Nessuno lo aspetta più per "Pronto", risposte e turni.
  socket.on('match:leave', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (!isPlayingNow(room)) return cb && cb({ error: 'Nessuna partita in corso da cui uscire.' });
    socket.join(outside(room.code));
    socket.leave(room.code);
    room.leaveMatch(player.id);
    cb && cb({ ok: true, progress: room.progress() });
    broadcastLobbyState(room);
  });

  // Rientra nella partita da cui era uscito: di nuovo in gara, o da spettatore se nel frattempo
  // è stato eliminato. A partita finita porta alla classifica.
  socket.on('match:return', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    socket.join(room.code);
    socket.leave(outside(room.code));
    const playing = room.returnToMatch(player.id);
    cb && cb({ ok: true, playing });
    if (room.state !== 'lobby') room.resumeFor(io, player.id);
    broadcastLobbyState(room);
  });

  // Avvia una nuova partita nella stessa stanza/sessione, mantenendo la classifica cumulativa.
  socket.on('match:next', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `Una nuova partita la può avviare solo ${room.hostName}` });
    if (room.state !== 'finished') return cb && cb({ error: 'La partita in corso non è ancora finita' });
    // Si riparte tutti dentro, anche chi era rimasto fuori dalla precedente.
    io.in(outside(room.code)).socketsJoin(room.code);
    io.in(outside(room.code)).socketsLeave(outside(room.code));
    const started = room.startNextMatch(io);
    if (!started) return cb && cb({ error: 'Impossibile avviare una nuova partita' });
    cb && cb({ ok: true });
  });

  // Il giocatore lascia del tutto la stanza, per sua scelta: il posto si libera subito.
  socket.on('session:leave', (cb) => {
    const { room, player } = seatOf(socket);
    socket.data = {};
    if (room) {
      room.leaveSession(player.id);
      room.changed();
    }
    if (typeof cb === 'function') cb({ ok: true });
    socket.disconnect(true);
  });

  // Una caduta di rete, invece, non libera niente: parte la tolleranza (vedi markDisconnected) e
  // chi rientra ritrova il suo posto, in sala d'attesa come in partita.
  socket.on('disconnect', () => {
    const { room, player } = seatOf(socket);
    if (!room) return;
    room.markDisconnected(player);
    room.notifyReadyWatcher();
    room.changed();
    room.progressChanged();
  });
});

server.listen(PORT, () => {
  console.log(`Quiz Party in ascolto sulla porta ${PORT}`);
});
