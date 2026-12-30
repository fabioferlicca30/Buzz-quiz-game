
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const questionBank = require('./lib/QuestionBank');
const brainfightingBank = require('./lib/BrainfightingBank');
const gridGame = require('./lib/GridGame');
const { GameRoom, nameKey } = require('./lib/GameRoom');

const app = express();
const server = http.createServer(app);
// I tempi del battito si accorciano solo nei test, per non aspettare un minuto a ogni caduta.
const io = new Server(server, {
  pingInterval: Number(process.env.PING_INTERVAL_MS) || 25000,
  pingTimeout: Number(process.env.PING_TIMEOUT_MS) || 20000,
});

const PORT = process.env.PORT || 3000;

app.use(express.json());
// La voce del presentatore: il nome di ogni file dipende da quello che dice, quindi non cambia mai.
app.use('/voce', express.static(path.join(__dirname, '..', 'public', 'voce'), { maxAge: '30d', immutable: true }));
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

const isPlayingNow = (room) => room.isInMatch();

// Riporta nel canale della partita chi la seguiva da fuori: si ricomincia, o si cambia, insieme.
function gather(room) {
  io.in(outside(room.code)).socketsJoin(room.code);
  io.in(outside(room.code)).socketsLeave(outside(room.code));
}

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

// L'elenco "Partite aperte" per chi si presenta con questo nome: le stanze pubbliche in cui si può
// entrare, più quelle già cominciate in cui lui c'era e adesso manca. Quelle col codice non
// compaiono mai: ci si rientra dal codice, sempre con lo stesso nome.
function openRooms(nickname) {
  const list = [];
  for (const r of rooms.values()) {
    if (r.visibility !== 'public') continue;
    const waiting = r.state === 'lobby' && r.connectedCount > 0;
    const mine = r.canComeBack(nickname) && (r.isInMatch() || r.connectedCount > 0);
    if (!waiting && !mine) continue;
    const { phase, where } = r.progress();
    list.push({
      code: r.code,
      mine,
      started: r.state !== 'lobby',
      where: r.state === 'lobby' ? null : [phase, where.charAt(0).toLowerCase() + where.slice(1)].filter(Boolean).join(': '),
      players: r.connectedCount,
      mode: r.mode,
      difficulty: r.difficulty,
      categories: r.categories,
    });
  }
  return list.sort((a, b) => Number(b.mine) - Number(a.mine));
}

// Il telefono dall'altra parte risponde? Uno che si è spento risulta collegato ancora per quasi un
// minuto, e intanto terrebbe occupato il suo stesso posto.
const SEAT_CHECK_MS = 2500;
function isAnswering(socketId) {
  const other = io.sockets.sockets.get(socketId);
  if (!other) return Promise.resolve(false);
  return new Promise((resolve) => { other.timeout(SEAT_CHECK_MS).emit('seat:check', (err) => resolve(!err)); });
}

// Le stanze vivono in memoria. Quelle rimaste senza nessuno per ore non le riprende più nessuno.
const EMPTY_ROOM_MS = 3 * 3600000;
setInterval(() => {
  for (const [code, room] of rooms) {
    room.emptySince = room.connectedCount ? null : room.emptySince || Date.now();
    if (!room.emptySince || Date.now() - room.emptySince < EMPTY_ROOM_MS) continue;
    room.dropMatch();
    room.playerList.forEach((p) => room.clearTimers(p));
    rooms.delete(code);
  }
}, 10 * 60000).unref();

const reportError = (room) => (err) => {
  console.error('Errore durante la partita', room.code, err);
  io.to(room.code).emit('error', { message: 'Si è verificato un errore nella partita.' });
};

function broadcastLobbyState(room) {
  room.refreshHost();
  io.to(room.code).to(outside(room.code)).emit('lobby:update', room.publicSummary());
  if (room.visibility === 'public') {
    io.emit('lobby:listChanged'); // ognuno richiede il suo: dipende dal nome
  }
}

// Il presentatore commenta chi va e chi viene, ma solo mentre si gioca davvero.
function greet(room, key, player) {
  if (isPlayingNow(room) && !room.paused && !player.leftMatch === (key === 'playerReturns')) room.hostSays(io, key, { name: player.nickname });
}

io.on('connection', (socket) => {
  // Il giocatore ha il suo posto: gli si dice chi è, e gli si mette davanti il momento in cui è la
  // partita (domanda aperta col tempo che resta, pausa, griglia, classifica...).
  const welcome = (room, player, { replaced = null, seen, cb }) => {
    // Il vecchio filo dello stesso posto va staccato, altrimenti due schede giocherebbero insieme.
    const old = replaced && io.sockets.sockets.get(replaced);
    if (old) {
      old.data = {};
      old.emit('session:replaced');
      old.disconnect(true);
    }
    room.learnFrom(seen); // ciò che questo telefono ha già visto, anche in altre stanze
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
    if (room.state !== 'lobby' && !you.leftMatch) room.resumeFor(io, player.id);
    room.wakeWaiters();
    broadcastLobbyState(room);
    room.progressChanged();
  };

  // Si entra scrivendo un nome. Se in quella stanza il nome c'era già e il posto è vuoto, si rientra
  // lì, anche a partita in corso: stesso nome, stesso giocatore. Per questo in una stanza non ci
  // possono essere due nomi uguali.
  const join = async (room, nickname, seen, cb) => {
    const fail = (error) => cb && cb({ error });
    if (!nameKey(nickname)) return fail('Nickname mancante');
    const sameName = () => {
      const seat = room.seatNamed(nickname);
      return seat && seat.connected && seat.socketId !== socket.id ? seat.socketId : null;
    };
    const holder = sameName();
    if (holder && await isAnswering(holder)) return fail(`In questa stanza c'è già ${room.seatNamed(nickname).nickname}: scegli un altro nome`);
    if (rooms.get(room.code) !== room) return fail('La partita non c\'è più');
    const now = sameName();
    if (now && now !== holder) return fail('Qualcuno è appena entrato con questo nome: scegline un altro');

    const isLive = (id) => id !== holder && io.sockets.sockets.has(id);
    const back = room.reconnectPlayer(socket.id, { nickname, isLive, revive: true });
    if (back) {
      welcome(room, back.player, { replaced: back.replaced, seen, cb });
      return greet(room, 'playerReturns', back.player);
    }
    if (room.state === 'lobby') {
      const player = room.addPlayer(newId(), nickname.trim(), { socketId: socket.id });
      welcome(room, player, { seen, cb });
      if (room.playerList.length > 1) room.hostSays(io, 'lobbyJoin', { name: player.nickname });
      return undefined;
    }
    if (room.canComeBack(nickname)) {
      const player = room.comeBack(newId(), nickname.trim(), { socketId: socket.id });
      welcome(room, player, { seen, cb });
      return greet(room, 'playerReturns', player);
    }
    return fail('La partita è già iniziata. Se c\'eri anche tu, usa lo stesso nome di prima');
  };

  socket.on('lobby:create', ({ nickname, visibility, seen, ...settings }, cb) => {
    if (!nameKey(nickname)) return cb && cb({ error: 'Nickname mancante' });
    join(openRoom(generateCode(), null, { visibility, ...settings }), nickname, seen, cb);
  });

  socket.on('lobby:join', ({ code, nickname, seen }, cb) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return cb && cb({ error: 'Codice partita non trovato' });
    join(room, nickname, seen, cb);
  });

  socket.on('lobby:list', ({ nickname } = {}, cb) => {
    if (cb) cb({ rooms: openRooms(nickname) });
    // Il suo posto risulta ancora occupato? Magari è lui, caduto da pochi secondi: se dall'altra
    // parte non risponde nessuno si chiude quel filo, e la stanza compare nell'elenco.
    for (const r of rooms.values()) {
      const seat = r.visibility === 'public' && r.isInMatch() && nameKey(nickname) && r.seatNamed(nickname);
      if (!seat || !seat.connected || seat.socketId === socket.id) continue;
      const id = seat.socketId;
      isAnswering(id).then((alive) => { if (!alive) io.sockets.sockets.get(id)?.conn.close(); });
    }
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
      const wanted = nameKey(nickname);
      const taken = room.playerList.some((p) => p.connected && (p.token === token || nameKey(p.nickname) === wanted));
      // In sala d'attesa, se il posto è scaduto, ci si risiede: col proprio gettone, così chi
      // aveva creato la stanza la ritrova sua.
      if (room.state === 'lobby' && wanted && !taken) {
        player = room.addPlayer(newId(), nickname.trim(), { socketId: socket.id, token: /^[0-9a-f]{24}$/.test(token || '') ? token : null });
      } else {
        return cb && cb({ error: 'Nessun posto da recuperare con questo nome', reason: taken ? 'seatTaken' : 'noSeat' });
      }
    }

    welcome(room, player, { replaced: back && back.replaced, seen, cb });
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

  // Squadre del Tabù: ognuno sceglie la sua, chi conduce può rimescolarle.
  socket.on('lobby:switchTeam', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room || !room.switchTeam(player.id)) return cb && cb({ error: 'Le squadre si cambiano prima di cominciare' });
    cb && cb({ ok: true });
    broadcastLobbyState(room);
  });

  socket.on('lobby:shuffleTeams', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `Può farlo solo ${room.hostName}` });
    if (!room.shuffleTeams()) return cb && cb({ error: 'Le squadre si cambiano prima di cominciare' });
    cb && cb({ ok: true });
    broadcastLobbyState(room);
  });

  socket.on('lobby:start', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `La partita la può avviare solo ${room.hostName}` });
    if (room.state !== 'lobby') return cb && cb({ error: 'Partita già avviata' });
    // Contano anche i posti di chi è caduto da poco: hanno la tolleranza per tornare.
    const problem = room.whyNotStart();
    if (problem) return cb && cb({ error: problem });
    cb && cb({ ok: true });
    room.run(io).catch(reportError(room));
    io.emit('lobby:listChanged');
  });

  // Il posto di chi sta facendo una mossa di gioco. A partita ferma non se ne accettano.
  const playingSeat = (cb) => {
    const { room, player } = seatOf(socket);
    const error = !room ? 'Stanza non trovata' : (room.paused ? 'La partita è in pausa' : null);
    if (!error) return { room, player };
    if (cb) cb({ error });
    return {};
  };

  socket.on('game:answer', ({ answerIndex }) => {
    const { room, player } = playingSeat();
    if (room) room.submitAnswer(player.id, answerIndex);
  });

  // "Non la so": alle domande, nell'eliminazione e nella sfida finale.
  socket.on('game:pass', () => {
    const { room, player } = playingSeat();
    const status = room && room.pass(player.id);
    if (status && status.total) io.to(room.code).emit('brainfight:passStatus', status);
  });

  // Fase "brainfighting": il giocatore preme il pulsante rosso per prenotarsi.
  socket.on('game:buzz', () => {
    const { room, player } = playingSeat();
    if (room) room.buzz(player.id);
  });

  // Fase "brainfighting": il giocatore che si è prenotato sceglie una risposta.
  socket.on('game:brainfightAnswer', ({ answerIndex }) => {
    const { room, player } = playingSeat();
    if (room) room.submitBrainfightAnswer(player.id, answerIndex);
  });

  // Sfida a griglia: il giocatore prova a riempire una casella.
  socket.on('grid:answer', ({ cellIndex, answer }, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.submitGridAnswer(player.id, cellIndex, answer, cb);
  });

  // Sfida a griglia: il giocatore libera una casella già riempita, per spostarne il nome.
  socket.on('grid:clear', ({ cellIndex } = {}, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.clearGridCell(player.id, cellIndex, cb);
  });

  // Sfida a griglia: il giocatore getta la spugna. Tiene le caselle già completate, ma smette
  // di poterne aggiungere; se si arrendono tutti la griglia si chiude senza aspettare il tempo.
  socket.on('grid:giveUp', (_payload, cb) => {
    const { room, player } = playingSeat(cb);
    if (!room) return;
    const res = room.giveUpGrid(player.id, cb);
    if (res) {
      io.to(room.code).emit('grid:gaveUp', { ...room.gridGiveUpStatus(), nickname: res.nickname, id: player.id });
    }
  });

  socket.on('taboo:start', (_payload, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.startTabooTurn(player.id, cb);
  });

  socket.on('taboo:move', (move, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.tabooMove(io, player.id, move || {}, cb);
  });

  socket.on('telepatia:word', ({ word } = {}, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.submitTelepatiaWord(player.id, word, cb);
  });

  socket.on('telepatia:edit', (_payload, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.editTelepatiaWord(player.id, cb);
  });

  // ---- Duello ---------------------------------------------------------------
  socket.on('duel:pick', (data, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.duelPick(player.id, data || {}, cb);
  });

  socket.on('duel:answer', (data, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) room.duelAnswer(player.id, data || {}, cb);
  });

  socket.on('duel:understood', () => {
    const { room, player } = playingSeat();
    if (room) room.duelUnderstood(player.id);
  });

  socket.on('duel:result', (data) => {
    const { room, player } = playingSeat();
    if (room) room.duelResult(player.id, data || {});
  });

  // ---- Modalità impostore ------------------------------------------------
  // Le risposte tornano solo a chi le manda: la parola segreta e i tiri della morra non devono
  // mai finire in un evento di stanza.
  const withRoom = (fn) => (payload, cb) => {
    const { room, player } = playingSeat(cb);
    if (room) fn(room, payload || {}, cb, player.id);
  };

  socket.on('impostor:submitWord', withRoom((room, { word }, cb, me) => {
    room.submitImpostorWord(me, word, cb);
  }));

  // Nella rapida si può riprendere la parola finché manca qualcuno.
  socket.on('impostor:editWord', withRoom((room, payload, cb, me) => {
    room.editImpostorWord(me, cb);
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
    const { room, player } = playingSeat();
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
    greet(room, 'playerLeaves', player);
    cb && cb({ ok: true, progress: room.progress() });
    broadcastLobbyState(room);
  });

  // Rientra nella partita da cui era uscito: di nuovo in gara, o da spettatore se nel frattempo
  // è stato eliminato. A partita finita porta alla classifica.
  socket.on('match:return', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.paused && room.paused.kind === 'tutti') return cb && cb({ error: `Siete usciti tutti: decide ${room.hostName} se riprendere` });
    socket.join(room.code);
    socket.leave(outside(room.code));
    const playing = room.returnToMatch(player.id);
    cb && cb({ ok: true, playing });
    if (room.state !== 'lobby') room.resumeFor(io, player.id);
    greet(room, 'playerReturns', player);
    broadcastLobbyState(room);
  });

  // Dentro è rimasto uno solo, e non vuole aspettare chi è uscito.
  socket.on('match:goOn', (cb) => {
    const { room, player } = seatOf(socket);
    const ok = Boolean(room) && room.goOnAlone(player.id);
    if (cb) cb(ok ? { ok } : { error: 'La partita non è più in pausa' });
  });

  // Erano usciti tutti, ma solo per una pausa: chi conduce fa ripartire la partita da dov'era.
  socket.on('match:resume', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `Può farlo solo ${room.hostName}` });
    if (!room.paused || room.paused.kind !== 'tutti') return cb && cb({ error: 'La partita non è in pausa' });
    if (room.connectedCount < 2) return cb && cb({ error: 'Per riprendere aspetta che torni almeno un altro giocatore' });
    gather(room);
    room.resumeMatch(io);
    cb && cb({ ok: true });
    broadcastLobbyState(room);
  });

  // Chi conduce sceglie un altro gioco, senza cambiare stanza: si torna tutti in sala d'attesa con
  // i punti della serata, e chi arriva adesso può entrare col codice.
  socket.on('room:changeGame', (settings, cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `Il gioco lo sceglie ${room.hostName}` });
    if (!room.changeGame(io, settings || {})) return cb && cb({ error: 'Per cambiare gioco dovete prima uscire tutti dalla partita' });
    gather(room);
    cb && cb({ ok: true });
    io.to(room.code).emit('lobby:open', room.publicSummary());
    broadcastLobbyState(room);
  });

  // Avvia una nuova partita nella stessa stanza/sessione, mantenendo la classifica cumulativa.
  socket.on('match:next', (cb) => {
    const { room, player } = seatOf(socket);
    if (!room) return cb && cb({ error: 'Stanza non trovata' });
    if (room.hostId !== player.id) return cb && cb({ error: `Una nuova partita la può avviare solo ${room.hostName}` });
    if (room.state !== 'finished') return cb && cb({ error: 'La partita in corso non è ancora finita' });
    const problem = room.whyNotStart();
    if (problem) return cb && cb({ error: problem });
    gather(room); // si riparte tutti dentro, anche chi era rimasto fuori dalla precedente
    room.startNextMatch(io);
    cb && cb({ ok: true });
    broadcastLobbyState(room);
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
    room.reviewPause(); // era l'ultimo collegato?
    room.notifyReadyWatcher();
    room.changed();
    room.progressChanged();
  });
});

server.listen(PORT, () => {
  console.log(`Quiz Party in ascolto sulla porta ${PORT}`);
});
