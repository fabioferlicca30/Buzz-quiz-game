// La fase di gioco della modalità impostore. Sta in un file suo perché GameRoom è già grosso,
// e perché queste sono tutte cose che non c'entrano niente con le domande a risposta multipla.
//
// Le funzioni qui dentro vengono innestate sul prototipo di GameRoom (vedi in fondo), quindi
// `this` è la stanza: usano i suoi giocatori, il suo punteggio e il suo sistema di ripristino.
//
// REGOLA DI SICUREZZA: la parola segreta e il ruolo NON passano mai per un evento di stanza.
// Vengono mandati socket per socket, altrimenti chiunque apra la console vede chi è l'impostore.

const imp = require('./ImpostorGame');

// Tempi di gioco. Una stanza può sovrascriverli con `room.impostorTimings`: serve ai test, che
// altrimenti dovrebbero aspettare davvero tre quarti d'ora per giocare una manche.
const TIMINGS = {
  word: 45000, // per consegnare la propria parola quando tocca a te (nella rapida si sceglie)
  comeback: 60000, // per rientrare, se la prossima manche non può partire senza di te
  vote: 60000,
  rps: 12000,
  guess: 100000, // l'ultima carta dell'impostore beccato
  reveal: 2600, // pausa sulle rivelazioni, perché si legga quel che è successo
  intro: 2200,
  result: 45000, // l'esito resta lì finché non sono pronti tutti, anche all'ultima manche
};

const SESSION_PER_POINT = 100;

function T(room, key) {
  const override = room.impostorTimings && room.impostorTimings[key];
  return Number.isFinite(override) ? override : TIMINGS[key];
}

// Attesa generica con scadenza: si chiude quando `isDone()` dice di sì (perché è arrivato
// l'ultimo input che serviva) oppure quando scade il tempo, e dice quale delle due è stata: true
// se era tutto pronto. Il "watcher" viene richiamato dal server a ogni input dei giocatori.
function waitForInputs(room, watcherName, isDone, timeoutMs) {
  return room.clock.hold(new Promise((resolve) => {
    let settled = false;
    const done = (ready) => {
      if (settled) return;
      settled = true;
      room[watcherName] = null;
      room.clock.cancel(timer);
      resolve(ready);
    };
    room[watcherName] = () => { if (isDone()) done(true); };
    const timer = room.clock.after(timeoutMs, () => done(false), { deadline: true });
    if (isDone()) done(true);
  }));
}

const ImpostorPhase = {
  // ---- Stato e viste --------------------------------------------------------

  impostorPlayers() {
    return this.playerList.filter((p) => this.isPlaying(p)).map((p) => p.id);
  },

  nicknameOf(id) {
    return this.players.get(id)?.nickname || '???';
  },

  // Quello che un singolo giocatore ha diritto di sapere. Va mandato SOLO a lui.
  impostorRoleFor(socketId) {
    const r = this.impostorRound;
    if (!r) return null;
    const isImpostor = r.impostorId === socketId;
    return {
      manche: r.manche,
      totalManches: r.totalManches,
      theme: r.theme,
      isImpostor,
      word: isImpostor ? null : r.word,
      clue: isImpostor ? r.clue : null,
      draft: (r.drafts && r.drafts.get(socketId)) || null, // la parola già scritta, nella rapida
    };
  },

  emitImpostorRole(io, socketId) {
    const role = this.impostorRoleFor(socketId);
    if (role) io.to(socketId).emit('impostor:role', role);
  },

  // Il tabellone che vedono tutti: le parole consegnate, divise per giocatore e per giro.
  // Non contiene né la parola segreta né chi è l'impostore.
  impostorBoard() {
    const r = this.impostorRound;
    if (!r) return null;
    return {
      manche: r.manche,
      totalManches: r.totalManches,
      theme: r.theme,
      giro: r.giro,
      totalGiri: this.impostorGiri,
      order: r.order.map((id) => ({ id, nickname: this.nicknameOf(id) })),
      currentPlayerId: r.currentPlayerId,
      quick: this.impostorPace === 'rapida',
      writing: Boolean(r.drafts), // stanno scrivendo tutti insieme
      ...this.impostorQuickStatus(),
      players: r.players.map((id) => ({
        id,
        nickname: this.nicknameOf(id),
        words: r.submissions.filter((s) => s.playerId === id).map((s) => ({ giro: s.giro, word: s.word })),
      })),
      scoreboard: this.scoreboard(),
    };
  },

  broadcastImpostorBoard(io, extra = {}) {
    const payload = { ...this.impostorBoard(), ...extra };
    io.to(this.code).emit('impostor:board', payload);
    this.rememberStep('impostor:board', payload, extra.timeLimitMs || null);
    this.progressChanged();
    return payload;
  },

  // ---- Input dei giocatori (chiamati da server.js) --------------------------

  submitImpostorWord(socketId, word, cb) {
    const r = this.impostorRound;
    if (!r || r.phase !== 'words') return cb && cb({ error: 'Non è il momento delle parole' });
    if (this.impostorPace === 'rapida') return this.submitQuickWord(socketId, word, cb);
    if (r.currentPlayerId !== socketId) return cb && cb({ error: 'Non è il tuo turno' });

    const check = this.checkImpostorWord(socketId, word);
    if (check.error) return cb && cb({ error: check.error });

    r.submissions.push({ playerId: socketId, giro: r.giro, word: check.word });
    cb && cb({ ok: true, word: check.word });
    if (this._impostorWatcher) this._impostorWatcher();
  },

  // Chi sa la parola segreta non la può scrivere. All'impostore che la scrive per caso, invece, non
  // si dice niente e la parola vale: rifiutandola gliela si confermerebbe.
  checkImpostorWord(id, word) {
    const r = this.impostorRound;
    return imp.validateSubmission(word, {
      secretWord: id === r.impostorId ? null : r.word,
      usedWords: r.submissions.map((s) => s.word),
    });
  },

  // Rapida: la parola resta nascosta, e si può cambiare, finché non sono pronti tutti. Due che
  // scrivono la stessa non potevano saperlo: valgono entrambe.
  submitQuickWord(id, word, cb) {
    const r = this.impostorRound;
    if (!r.drafts) return cb && cb({ error: 'Le parole sono già state scoperte' });
    if (!r.players.includes(id)) return cb && cb({ error: 'Non stai giocando questa manche' });
    const check = this.checkImpostorWord(id, word);
    if (check.error) return cb && cb({ error: check.error });
    r.drafts.set(id, { word: check.word, ready: true });
    cb && cb({ ok: true, word: check.word });
    if (this._impostorWatcher) this._impostorWatcher();
    return null;
  },

  // Ci ripensa: non è più pronto, ma se scade il tempo vale quella che aveva scritto.
  editImpostorWord(id, cb) {
    const r = this.impostorRound;
    const draft = r && r.drafts && r.drafts.get(id);
    if (!draft) return cb && cb({ error: 'Le parole sono già state scoperte' });
    draft.ready = false;
    cb && cb({ ok: true, word: draft.word });
    if (this._impostorWatcher) this._impostorWatcher();
    return null;
  },

  // Chi è pronto e chi si aspetta. Mai le parole.
  impostorQuickStatus() {
    const r = this.impostorRound;
    if (!r || !r.drafts) return { readyIds: [], waitingIds: [] };
    const ready = (id) => Boolean(r.drafts.get(id)?.ready);
    return {
      readyIds: r.players.filter(ready),
      waitingIds: r.players.filter((id) => !ready(id) && this.isPlaying(this.players.get(id))),
    };
  },

  submitImpostorVote(socketId, targetId, cb) {
    const r = this.impostorRound;
    if (!r || r.phase !== 'vote') return cb && cb({ error: 'Non è il momento del voto' });
    if (!r.players.includes(socketId)) return cb && cb({ error: 'Non stai giocando questa manche' });
    if (!r.players.includes(targetId)) return cb && cb({ error: 'Voto non valido' });

    r.votes.set(socketId, targetId);
    cb && cb({ ok: true });
    if (this._impostorWatcher) this._impostorWatcher();
    return { voted: r.votes.size, total: r.players.length };
  },

  // I tiri restano nascosti finché non hanno tirato tutti: se li mandassi alla stanza appena
  // arrivano, chi tira per ultimo vedrebbe gli altri e vincerebbe sempre.
  submitImpostorThrow(socketId, symbol, cb) {
    const r = this.impostorRound;
    if (!r || r.phase !== 'rps') return cb && cb({ error: 'Non è il momento della morra' });
    if (!r.tiedPlayers.includes(socketId)) return cb && cb({ error: 'Non sei tra i pari merito' });
    if (!imp.RPS_SYMBOLS.includes(symbol)) return cb && cb({ error: 'Simbolo non valido' });

    r.throws.set(socketId, symbol);
    cb && cb({ ok: true, symbol });
    if (this._impostorWatcher) this._impostorWatcher();
    return { thrown: r.throws.size, total: r.tiedPlayers.length };
  },

  submitImpostorGuess(socketId, word, cb) {
    const r = this.impostorRound;
    if (!r || r.phase !== 'guess') return cb && cb({ error: 'Non è il momento del tentativo' });
    if (r.impostorId !== socketId) return cb && cb({ error: 'Non tocca a te' });

    r.guess = String(word || '').trim();
    cb && cb({ ok: true });
    if (this._impostorWatcher) this._impostorWatcher();
  },

  // ---- Svolgimento della manche --------------------------------------------

  async runImpostorManche(io, manche, totalManches) {
    const players = this.impostorPlayers();
    const { pair, recycled } = imp.words.pick(this.memory);
    if (!pair) return null;
    // La stanza la ricorda subito; ai telefoni lo si dice solo a parola svelata (vedi sotto).
    const wordKey = imp.words.keyOf(pair);
    this.memory.mark(wordKey);

    const impostorId = imp.pickImpostor(players, this.impostorTimesAsImpostor, this.lastImpostorId);
    this.lastImpostorId = impostorId;
    this.impostorTimesAsImpostor.set(impostorId, (this.impostorTimesAsImpostor.get(impostorId) || 0) + 1);

    this.impostorRound = {
      manche,
      totalManches,
      players,
      impostorId,
      word: pair.word,
      clue: pair.clue,
      theme: pair.theme,
      giro: 0,
      order: players,
      currentPlayerId: null,
      submissions: [],
      drafts: null, // rapida: id -> { word, ready } mentre scrivono
      votes: new Map(),
      tiedPlayers: [],
      throws: new Map(),
      guess: null,
      phase: 'words',
      recycled,
      wordKey,
    };

    // Ruolo e parola: uno per uno, mai alla stanza.
    for (const id of players) this.emitImpostorRole(io, id);
    io.to(this.code).emit('impostor:mancheStart', {
      manche,
      totalManches,
      theme: pair.theme,
      players: players.map((id) => ({ id, nickname: this.nicknameOf(id) })),
    });
    this.rememberContext('impostor:mancheStart', {
      manche,
      totalManches,
      theme: pair.theme,
      players: players.map((id) => ({ id, nickname: this.nicknameOf(id) })),
    });
    this.hostSays(io, 'impostorStart', { giri: this.impostorGiri === 1 ? 'Un giro solo' : `${this.impostorGiri} giri` });
    await this.clock.wait(T(this, 'intro'));

    await this.runImpostorWordRounds(io);
    const accusedId = await this.runImpostorVote(io);
    await this.resolveImpostorManche(io, accusedId);

    const round = this.impostorRound;
    this.impostorRound = null;
    return round;
  },

  // I giri di parole (li sceglie chi crea la stanza). Chi apre cambia a ogni giro: parlare per
  // ultimi avendo già sentito tutti è un vantaggio troppo grosso per lasciarlo sempre alla stessa
  // persona.
  async runImpostorWordRounds(io) {
    const r = this.impostorRound;

    for (let giro = 0; giro < this.impostorGiri; giro++) {
      r.giro = giro;
      r.order = imp.turnOrder(r.players, giro);

      if (this.impostorPace === 'rapida') {
        await this.runImpostorQuickRound(io);
        continue;
      }

      const missed = [];
      for (const playerId of r.order) {
        if (!(await this.runImpostorTurn(io, playerId))) missed.push(playerId);
      }
      // Chi era fuori quando toccava a lui, se è rientrato prima della fine del giro, parla adesso:
      // uscendo tutti per una pausa, il primo che esce perderebbe la parola.
      for (const playerId of missed) await this.runImpostorTurn(io, playerId);
    }

    r.currentPlayerId = null;
    this.broadcastImpostorBoard(io);
  },

  // Rapida: un giro in cui scrivono tutti insieme. Si chiude appena sono pronti tutti.
  async runImpostorQuickRound(io) {
    const r = this.impostorRound;
    r.drafts = new Map();
    const override = this.impostorTimings && this.impostorTimings.word;
    const time = Number.isFinite(override) ? override : this.impostorSeconds * 1000;
    this.broadcastImpostorBoard(io, { timeLimitMs: time, startTs: Date.now() });
    let shown = JSON.stringify(this.impostorQuickStatus());
    await waitForInputs(this, '_impostorWatcher', () => {
      const status = this.impostorQuickStatus();
      const now = JSON.stringify(status);
      if (now !== shown) io.to(this.code).emit('impostor:quickStatus', status);
      shown = now;
      return !status.waitingIds.length;
    }, time);

    const { drafts } = r;
    r.drafts = null;
    const silent = [];
    for (const playerId of r.order) {
      const draft = drafts.get(playerId);
      if (draft) r.submissions.push({ playerId, giro: r.giro, word: draft.word });
      else if (this.isPlaying(this.players.get(playerId))) {
        r.submissions.push({ playerId, giro: r.giro, word: '—' });
        silent.push(playerId);
      }
    }
    this.broadcastImpostorBoard(io); // eccole, tutte insieme
    const victim = this.nextVictim(silent);
    if (victim) this.hostSays(io, 'impostorSilent', { name: victim.nickname });
    await this.clock.wait(T(this, 'reveal'));
  },

  // Il turno di uno. Restituisce false se non l'ha avuto, perché non c'era o perché è uscito.
  async runImpostorTurn(io, playerId) {
    const r = this.impostorRound;
    const player = this.players.get(playerId);
    // Chi è caduto da poco viene aspettato (il tempo del turno resta il tetto); chi è assente da
    // oltre la tolleranza, o è uscito dalla partita, salta il turno.
    if (!this.isPlaying(player)) return false;

    r.currentPlayerId = playerId;
    const before = r.submissions.length;
    this.broadcastImpostorBoard(io, { timeLimitMs: T(this, 'word'), startTs: Date.now() });

    const ready = await waitForInputs(this, '_impostorWatcher', () => r.submissions.length > before || !this.isPlaying(player), T(this, 'word'));

    if (r.submissions.length > before) return true;
    if (ready) return false; // è uscito prima di parlare
    // Tempo scaduto senza consegna: si annota il passo e si va avanti, per non piantare la
    // partita su chi ha messo via il telefono.
    r.submissions.push({ playerId, giro: r.giro, word: '—' });
    this.hostSays(io, 'impostorSilent', { name: player.nickname });
    return true;
  },

  // ---- Voto e spareggio ----------------------------------------------------

  async runImpostorVote(io) {
    const r = this.impostorRound;
    r.phase = 'vote';
    r.votes = new Map();

    const votePayload = {
      candidates: r.players.map((id) => ({ id, nickname: this.nicknameOf(id) })),
      timeLimitMs: T(this, 'vote'),
      startTs: Date.now(),
    };
    io.to(this.code).emit('impostor:vote', votePayload);
    this.rememberStep('impostor:vote', votePayload, T(this, 'vote'));
    this.progressChanged();
    this.hostSays(io, 'impostorVote');

    const allVoted = () => r.players.every((id) => r.votes.has(id) || !this.isPlaying(this.players.get(id)));
    await waitForInputs(this, '_impostorWatcher', allVoted, T(this, 'vote'));

    const tally = imp.tallyVotes(r.votes);
    io.to(this.code).emit('impostor:voteResult', {
      votes: [...r.votes.entries()].map(([voterId, targetId]) => ({
        voterId,
        voterName: this.nicknameOf(voterId),
        targetId,
        targetName: this.nicknameOf(targetId),
      })),
      counts: [...tally.counts.entries()].map(([id, n]) => ({ id, nickname: this.nicknameOf(id), votes: n })),
      tied: tally.tied.map((id) => ({ id, nickname: this.nicknameOf(id) })),
    });
    await this.clock.wait(T(this, 'reveal'));

    if (tally.accusedId) return tally.accusedId;
    if (tally.noVotes) return null; // non ha votato nessuno: nessuna accusa
    return this.runImpostorTieBreak(io, tally.tied);
  },

  // Sasso, carta, forbice tra i pari merito. Chi tira il simbolo vincente si salva; chi resta
  // solo alla fine è l'accusato.
  async runImpostorTieBreak(io, tied) {
    const r = this.impostorRound;
    r.phase = 'rps';
    let stillIn = [...tied];

    for (let giro = 0; giro < imp.RPS_MAX_ROUNDS + 1; giro++) {
      r.tiedPlayers = stillIn;
      r.throws = new Map();

      const rpsPayload = {
        giro: giro + 1,
        players: stillIn.map((id) => ({ id, nickname: this.nicknameOf(id) })),
        symbols: imp.RPS_SYMBOLS,
        timeLimitMs: T(this, 'rps'),
        startTs: Date.now(),
      };
      io.to(this.code).emit('impostor:rps', rpsPayload);
      this.rememberStep('impostor:rps', rpsPayload, T(this, 'rps'));

      await waitForInputs(this, '_impostorWatcher', () => stillIn.every((id) => r.throws.has(id) || !this.isPlaying(this.players.get(id))), T(this, 'rps'));

      // Chi non ha tirato in tempo tira a caso: meglio di una sconfitta a tavolino.
      const throws = imp.fillMissingThrows(stillIn, r.throws);
      const outcome = imp.resolveRpsRound(throws);

      io.to(this.code).emit('impostor:rpsResult', {
        throws: [...throws.entries()].map(([id, symbol]) => ({ id, nickname: this.nicknameOf(id), symbol })),
        decided: outcome.decided,
        winningSymbol: outcome.winningSymbol || null,
        safeIds: outcome.safeIds,
        stillIn: outcome.stillIn,
      });
      await this.clock.wait(T(this, 'reveal'));

      if (outcome.decided && outcome.stillIn.length) stillIn = outcome.stillIn;

      const step = imp.nextTieBreakStep(stillIn, giro);
      if (step.accusedId) {
        if (step.byLot) this.hostSays(io, 'impostorTieByLot');
        return step.accusedId;
      }
    }
    return stillIn[0] || null;
  },

  // ---- Esito della manche ---------------------------------------------------

  async resolveImpostorManche(io, accusedId) {
    const r = this.impostorRound;
    const caught = accusedId === r.impostorId;
    let guessCorrect = false;

    // L'impostore scoperto ha un'ultima carta: se ha capito la parola, ribalta la manche.
    if (caught) {
      r.phase = 'guess';
      r.guess = null;
      io.to(this.code).emit('impostor:guessWait', {
        impostorId: r.impostorId,
        nickname: this.nicknameOf(r.impostorId),
        timeLimitMs: T(this, 'guess'),
        startTs: Date.now(),
      });
      io.to(r.impostorId).emit('impostor:guessPrompt', { timeLimitMs: T(this, 'guess'), startTs: Date.now() });
      this.rememberStep('impostor:guessWait', {
        impostorId: r.impostorId,
        nickname: this.nicknameOf(r.impostorId),
        timeLimitMs: T(this, 'guess'),
      }, T(this, 'guess'));

      await waitForInputs(this, '_impostorWatcher', () => r.guess !== null || !this.isPlaying(this.players.get(r.impostorId)), T(this, 'guess'));
      guessCorrect = Boolean(r.guess) && imp.sameWord(r.guess, r.word);
    }

    const { points, outcome } = imp.scoreRound({
      impostorId: r.impostorId,
      accusedId,
      votes: r.votes,
      guessCorrect,
    });
    for (const [id, n] of points.entries()) {
      const p = this.players.get(id);
      if (p) p.score += n;
    }

    r.phase = 'result';
    const resultPayload = {
      manche: r.manche,
      totalManches: r.totalManches,
      word: r.word,
      clue: r.clue,
      theme: r.theme,
      impostorId: r.impostorId,
      impostorName: this.nicknameOf(r.impostorId),
      accusedId,
      accusedName: accusedId ? this.nicknameOf(accusedId) : null,
      outcome,
      guess: r.guess || null,
      guessCorrect,
      points: [...points.entries()].map(([id, n]) => ({ id, nickname: this.nicknameOf(id), points: n })),
      last: r.manche >= r.totalManches,
      scoreboard: this.scoreboard(),
    };
    io.to(this.code).emit('impostor:mancheResult', resultPayload);
    this.rememberStep('impostor:mancheResult', resultPayload);
    this.openReady(io);
    this.progressChanged();
    this.markSeen(io, [r.wordKey]); // prima di qui sarebbe stato un aiuto all'impostore

    const line = outcome === 'impostorGuessed' ? 'impostorGuessed'
      : outcome === 'impostorCaught' ? 'impostorCaught' : 'impostorEscaped';
    const said = this.hostLine(line, { name: this.nicknameOf(r.impostorId), word: r.word });
    // All'ultima manche i coriandoli li fa la schermata finale, che arriva subito dopo.
    if (said) io.to(this.code).emit('host:say', { ...said, party: said.party && r.manche < r.totalManches });
    // L'ha fatta franca: ringrazi chi ha votato la persona sbagliata.
    const fooled = outcome === 'impostorEscaped' && this.nextVictim([...r.votes].filter(([id, target]) => id !== r.impostorId && target !== r.impostorId).map(([id]) => id));
    if (fooled) this.clock.after(T(this, 'reveal') / 2, () => this.hostSays(io, 'impostorFooled', { name: fooled.nickname }));
    await this.clock.wait(T(this, 'reveal'));
  },

  // Tra una manche e l'altra manca il numero, ma solo perché qualcuno è uscito a guardare la
  // partita da fuori: prima di chiudere tutto gli si dà il tempo di rientrare.
  async waitForImpostorReturn(io) {
    const outside = this.playerList.filter((p) => p.connected && p.leftMatch);
    if (this.impostorPlayers().length + outside.length < imp.MIN_PLAYERS) return;
    const names = outside.map((p) => p.nickname).join(', ');
    this.hostTells(io, 'impostorWaiting', { names }, `Per la prossima manche bisogna essere in ${imp.MIN_PLAYERS}. ${names}, rientra o qui si chiude!`);
    this.setStage({ kind: 'impostor', waitingFor: imp.MIN_PLAYERS });
    await waitForInputs(this, '_impostorWatcher', () => this.impostorPlayers().length >= imp.MIN_PLAYERS, T(this, 'comeback'));
  },

  // ---- La modalità intera ---------------------------------------------------

  async runImpostorMode(io) {
    this.state = 'impostor';
    this.activeCompetitorIds = null;
    this.clearResume();

    const players = this.impostorPlayers();
    // Sotto i cinque il voto è un lancio di dado, e la modalità non regge.
    if (players.length < imp.MIN_PLAYERS) {
      io.to(this.code).emit('impostor:tooFew', { needed: imp.MIN_PLAYERS, current: players.length });
      await this.finish(io, players, { nobodyWins: true });
      return;
    }

    // "Una a testa" (impostazione 0) significa tante manche quanti sono i giocatori: così tutti
    // fanno l'impostore lo stesso numero di volte, che qui conta più di ogni altra cosa.
    const total = this.impostorManches > 0 ? this.impostorManches : players.length;

    for (let manche = 1; manche <= total; manche++) {
      if (this.impostorPlayers().length < imp.MIN_PLAYERS) await this.waitForImpostorReturn(io);
      if (this.impostorPlayers().length < imp.MIN_PLAYERS) break;
      this.setStage({ kind: 'impostor', manche, total });
      await this.runImpostorManche(io, manche, total);

      // Anche dopo l'ultima: se si passasse subito alla classifica, il presentatore starebbe ancora
      // dicendo chi ha preso il punto di QUESTA manche davanti ai punti di tutta la partita.
      await this.waitForReady(io, T(this, 'result'));
    }

    // Anche chi in questo momento segue da fuori: i punti fatti restano suoi.
    const order = this.playerList
      .filter((p) => !p.gone)
      .sort((a, b) => b.score - a.score)
      .map((p) => p.id);
    // A pari punti si è pari: stessa posizione e stessi punti serata. Chi chiude a zero non ne
    // prende: con due primi e gli altri a secco sarebbero tutti "terzi a pari merito".
    const score = (id) => this.players.get(id).score;
    // Ogni punto fatto vale 100 punti serata, oltre a quelli del piazzamento.
    await this.finish(io, order, { tieKey: score, earned: (id) => score(id) > 0, nobodyWins: !order.length || score(order[0]) === 0, bonus: (id) => score(id) * SESSION_PER_POINT });
  },
};

module.exports = { ImpostorPhase, TIMINGS, waitForInputs };
