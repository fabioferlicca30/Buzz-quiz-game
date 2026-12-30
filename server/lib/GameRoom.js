const crypto = require('crypto');
const questionBank = require('./QuestionBank');
const brainfightingBank = require('./BrainfightingBank');
const gridGame = require('./GridGame');
const { ImpostorPhase } = require('./ImpostorPhase');
const { TabooPhase, TEAMS } = require('./TabooPhase');
const { TelepatiaPhase } = require('./TelepatiaPhase');
const { DuelPhase } = require('./DuelPhase');
const { MatchPause, RECONNECT_GRACE_MS } = require('./MatchPause');
const { MatchClock } = require('./MatchClock');
const { ROUNDS_PER_MATCH: DEFAULT_GIRI } = require('./ImpostorGame');
const { SessionMemory } = require('./SessionMemory');
const { HostScript } = require('./Host');

const PHASE1_QUESTIONS = 10;
const IMPOSTOR_SECONDS = [45, 60, 100]; // Impostore rapida: tempo per scrivere, tutti insieme
const ANSWER_SECONDS = [10, 20, 30]; // tempo per rispondere, a scelta di chi crea la stanza
const HOST_BEAT_GAP_MS = 2600; // pausa tra la prima e la seconda battuta del presentatore
const FINAL_LAST_MS = 3500; // dopo il vincitore, la battuta sull'ultimo
const SLOW_READY_MS = 9000; // dopo quanto il presentatore se la prende con chi non preme "Pronto"
const READY_PRE_DELAY_MS = 1500; // piccola pausa fissa prima che appaia il pulsante "Pronto"
const READY_TIMEOUT_MS = 20000; // rete di sicurezza: si va avanti comunque dopo questo tempo
// Tolleranza sulle disconnessioni: chi cade (refresh, browser chiuso per rispondere a un
// messaggio, rete che va e viene) resta in partita per questo tempo come se ci fosse. Il gioco
// continua ad aspettarlo e a considerarlo in gara, così quando rientra ritrova il suo posto
// invece di scoprire che la partita è andata avanti senza di lui.
// In sala d'attesa il posto resta più a lungo: chi passa a un'altra scheda, o blocca il telefono
// mentre aspetta gli altri, deve ritrovarlo. Oltre questo tempo sparisce dall'elenco.
const LOBBY_SEAT_MS = Number(process.env.LOBBY_SEAT_MS) || 5 * 60000;
const BIG_PAUSE_MS = 6000;
const DIFFICULTY_ORDER = ['facile', 'medio', 'difficile', 'superdifficile', 'impossibile'];
// Punti di una domanda del torneo. Rush: 3 al più veloce, poi si scala di 3/N, con N giocatori in gara
// (in 8: 3, 2.63, 2.25 ... 0.38). Classica: 2 a chi la sa. Chi sbaglia perde 1, chi passa niente.
const RUSH_TOP = 3;
const CLASSIC_POINTS = 2;
const WRONG_POINTS = -1;
// Quanti punti serata vale un punto del torneo: 3 x N in Rush (il massimo, in 8, è 720), 10 in Classica.
const sessionPerPoint = (mode, n) => (mode === 'rush' ? RUSH_TOP * n : 10);
const round2 = (x) => Math.round(x * 100) / 100;
const SESSION_POINTS = [1000, 500, 250]; // 1°, 2°, 3° posto di ogni partita; dal 4° in poi: 0 punti sessione

// ---- Fase "brainfighting" (calcoli a mente col pulsante buzz) --------------
const BRAINFIGHT_TRIGGER_ROUNDS = 10; // dopo 10 round di eliminazione normale con 2+ superstiti, si passa qui
const BRAINFIGHT_WINNING_SCORE = 3; // default se la stanza non sceglie niente
const BRAINFIGHT_WINNING_SCORE_MIN = 1;
const BRAINFIGHT_WINNING_SCORE_MAX = 10;

function clampManches(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return 0; // 0 = una manche a testa
  return Math.min(15, n);
}

// Giri di parole prima di ogni voto: 1, 2 o 3.
function clampGiri(value) {
  const n = Math.round(Number(value));
  if (value === null || value === undefined || !Number.isFinite(n)) return DEFAULT_GIRI;
  return Math.min(3, Math.max(1, n));
}

function clampWinningScore(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return BRAINFIGHT_WINNING_SCORE;
  return Math.min(BRAINFIGHT_WINNING_SCORE_MAX, Math.max(BRAINFIGHT_WINNING_SCORE_MIN, n));
}
const BRAINFIGHT_MAX_WRONG_PER_PROBLEM = 3; // oltre questo numero di tentativi falliti, si cambia problema
const BUZZ_TIME_MS = 120000; // 2 minuti per prenotarsi
const BRAINFIGHT_ANSWER_LOCK_MS = 5000; // solo 5 secondi per rispondere dopo il buzz: bisogna prenotarsi già sapendo la risposta
// Categorie i cui problemi richiedono calcoli: qui il client mostra una calcolatrice sotto al buzz.
const CALC_CATEGORIES = new Set(['Matematica', 'Fisica', 'Ingegneria del Veicolo', 'Automobili e Motori', 'Formula 1', 'Scienza e Natura']);
const GRID_TIME_MS = 180000; // 3 minuti per completare una griglia 2x2
const DIFFICULTIES = ['misto', 'facile', 'medio', 'difficile', 'superdifficile', 'impossibile'];
const GRID_CHANCE = 0.5; // probabilità di proporre una griglia invece di un problema a buzz, se la categoria la supporta

// Il gettone è il segreto che dimostra "questo posto è mio": lo conosce solo la scheda che ci è
// seduta. L'id invece è pubblico, compare negli eventi e non dà nessun diritto.
// Due nomi sono lo stesso nome se cambiano solo maiuscole e spazi attorno: il telefono la prima
// lettera la fa maiuscola quando gli pare.
const nameKey = (nickname) => String(nickname || '').trim().slice(0, 16).trim().toLowerCase();
const newToken = () => crypto.randomBytes(12).toString('hex');

function roundDifficulty(baseDifficulty, roundIndex) {
  const baseIdx = baseDifficulty === 'misto' ? 0 : DIFFICULTY_ORDER.indexOf(baseDifficulty);
  const idx = Math.min(DIFFICULTY_ORDER.length - 1, Math.max(0, baseIdx) + roundIndex);
  return DIFFICULTY_ORDER[idx];
}

class GameRoom {
  constructor(code, hostId, settings) {
    this.code = code;
    this.visibility = settings.visibility === 'public' ? 'public' : 'private';
    this.applySettings(settings);
    this.impostorTimesAsImpostor = new Map();
    this.impostorRound = null;
    this._impostorWatcher = null;
    this.taboo = null; // partita di Tabù in corso (vedi TabooPhase)
    this._tabooWatcher = null;
    this.telepatia = null; // partita di Telepatia in corso (vedi TelepatiaPhase)
    this._telepatiaWatcher = null;
    this.duel = null; // duello in corso (vedi DuelPhase)
    this._duelWatcher = null;
    this.duelKing = null; // chi ha vinto l'ultimo duello, e quanti ne ha fatti ciascuno
    this.duelTimes = new Map();
    // Chi può avviare la partita in questo momento. Di norma è chi ha creato la stanza; se manca
    // lo sostituisce il primo presente, ma al ritorno il ruolo torna suo (vedi refreshHost).
    this.hostId = hostId;
    this.ownerToken = null;
    // L'id di un giocatore è FISSO per tutta la stanza e non cambia con la connessione. Prima
    // era l'id del socket: a ogni rientro andava sostituito in ogni elenco del gioco, e bastava
    // dimenticarne uno (era successo con l'Impostore) perché chi ricaricava restasse tagliato
    // fuori dalla partita. Il server fa entrare ogni socket in un canale col nome del giocatore,
    // quindi `io.to(id)` raggiunge sempre la sua connessione attuale.
    this.players = new Map(); // id -> player
    // Chiunque si sia mai seduto qui (nome normalizzato -> come l'aveva scritto la prima volta). Con
    // lo stesso nome si può sempre rientrare, anche a partita in corso (vedi comeBack).
    this.names = new Map();
    // Chiamate dal server quando cambia qualcosa da ridisegnare: elenco dei presenti (onChange)
    // e andamento della partita per chi la segue da fuori (onProgress).
    this.onChange = null;
    this.onProgress = null;
    this.stage = null;
    this.state = 'lobby'; // lobby | phase1 | elimination | impostor | taboo | telepatia | duel | finished
    // Tutte le attese della partita passano da qui, così la si può fermare (vedi MatchPause).
    this.clock = new MatchClock();
    this.script = new HostScript(); // cosa ha già detto il presentatore in questa stanza
    this.roasted = new Map(); // quante volte ha preso di mira ciascuno, in questa partita
    this.wrongInARow = new Map();
    this.phase1Bonus = new Map(); // punti serata raccolti nel torneo (id -> punti), dati a fine partita
    this.io = null; // quello della partita in corso
    this.paused = null; // { kind: 'tutti' | 'soli', since } quando la partita è ferma
    this.goOnWithout = new Set(); // chi è fuori e chi è rimasto ha deciso di non aspettare
    this.comingBack = new Set(); // chi torna tra i sopravvissuti al prossimo round
    // Tutto ciò che è già uscito nella serata: domande, problemi, caselle, parole. Comprende
    // quello che i giocatori hanno visto in ALTRE stanze (vedi SessionMemory e learnFrom) e non
    // viene mai azzerato tra una partita e l'altra.
    this.memory = new SessionMemory();
    this.currentQuestion = null;
    this.acceptingAnswers = false;
    this.currentAnswers = new Map(); // id -> {answerIndex, elapsedMs, passed}
    this.questionStartTs = 0;
    this.phase1Index = 0;
    this.previousLeaderId = null;
    this.createdAt = Date.now();

    // Una "sessione di gioco" può contenere più partite giocate di fila dallo stesso gruppo:
    // il punteggio di sessione si accumula partita dopo partita (chiave: nickname del giocatore).
    this.matchNumber = 1;
    this.sessionScores = new Map(); // nickname -> punteggio cumulativo di sessione

    // Statistiche cumulative della sessione, per il riepilogo finale (nickname -> dati).
    // Servono a produrre i "premi" di fine serata: più veloce, più preciso, e così via.
    this.sessionStats = new Map();

    // Tracciamento risposte-tutti-date (per chiudere la domanda in anticipo) e pulsante "Pronto".
    this._answerWatcher = null;
    this.readyPlayers = new Set();
    this._readyWatcher = null;

    // Fase "brainfighting": stato del pulsante buzz.
    this.acceptingBuzz = false;
    this.buzzedPlayerId = null;
    this._buzzWatcher = null;
    this._bfAnswerWatcher = null;
    this.bfPassed = new Set(); // chi ha detto "Non la so" al problema in corso

    // Sfida a griglia (Calcio, F1, Cinema/Serie TV, Geografia): niente buzz, vince chi
    // completa per primo tutte e 4 le caselle.
    this.currentGrid = null;
    this.gridProgress = new Map(); // id -> { filled: Map(cellIndex -> nome), done: bool }
    this._gridWatcher = null;

    // ---- Riconnessione ----------------------------------------------------
    // Chi è "in gara" adesso: null = tutti i collegati che non hanno abbandonato.
    // Chi resta fuori è uno spettatore e non deve premere "Pronto".
    this.activeCompetitorIds = null;
    // Riferimento VIVO all'elenco di chi è ancora atteso sulla domanda in corso: chi torna in
    // gara mentre il tempo scorre viene aggiunto qui, e può ancora rispondere.
    this.currentEligibleIds = null;
    // Partecipanti e punteggi della sfida finale.
    this.bfParticipantIds = null;
    this.bfScores = null;
    // Ultimi eventi "di schermata" inviati alla stanza: servono a ricostruire quello che il
    // giocatore aveva davanti, senza riprodurre a mano ogni fase. Il "contesto" è l'evento che
    // apre una fase (es. inizio brainfighting), lo "step" è il momento preciso (domanda, pausa,
    // griglia, attesa del buzz).
    this.resumeContext = null;
    this.resumeStep = []; // lista: es. domanda + esito, per ricostruire la pausa per intero
  }

  // A cosa si gioca e come: scelto da chi crea la stanza, e di nuovo ogni volta che si cambia gioco.
  applySettings(settings) {
    this.mode = ['classic', 'brainfight', 'impostor', 'taboo', 'telepatia', 'duel'].includes(settings.mode) ? settings.mode : 'rush';
    // Livello e discipline arrivano dal telefono di chi crea la stanza e finiscono sugli schermi
    // degli altri (sala d'attesa, elenco pubblico): si accettano solo valori che esistono davvero.
    this.difficulty = DIFFICULTIES.includes(settings.difficulty) ? settings.difficulty : 'misto';
    const known = new Set([...questionBank.getCategories(), ...brainfightingBank.getCategories(), ...gridGame.supportedCategories()]);
    this.categories = Array.isArray(settings.categories)
      ? [...new Set(settings.categories.filter((c) => known.has(c)))]
      : []; // [] = "tutte"
    this.hostMode = settings.hostMode === 'unfiltered' ? 'unfiltered' : 'family'; // presentatore: 'family' o 'unfiltered' (non family friendly)
    // Tempo per rispondere alle domande a scelta multipla (torneo ed eliminazione).
    this.answerSeconds = ANSWER_SECONDS.includes(Number(settings.answerSeconds)) ? Number(settings.answerSeconds) : ANSWER_SECONDS[0];
    // Punti necessari per vincere il brainfighting: lo sceglie chi crea la stanza, perché è
    // ciò che decide quanto dura la sfida finale. Fuori dall'intervallo si ricade sul default.
    this.winningScore = clampWinningScore(settings.winningScore);
    // Modalità impostore: quante manche prima di chiudere. 0 = una a testa, così tutti fanno
    // l'impostore lo stesso numero di volte.
    this.impostorManches = clampManches(settings.impostorManches);
    this.impostorGiri = clampGiri(settings.impostorGiri); // quante parole a testa prima di votare
    // 'turni': una parola alla volta. 'rapida': scrivono tutti insieme, col tempo scelto qui sotto.
    this.impostorPace = settings.impostorPace === 'rapida' ? 'rapida' : 'turni';
    this.impostorSeconds = IMPOSTOR_SECONDS.includes(Number(settings.impostorSeconds)) ? Number(settings.impostorSeconds) : 100;
    this.applyTabooSettings(settings);
    this.applyTelepatiaSettings(settings);
    this.applyDuelSettings(settings);
  }

  // Un giocatore entra e porta con sé ciò che ha già visto nella serata, magari in un'altra
  // stanza: da qui in poi non si ripete nemmeno quello.
  learnFrom(seen) {
    return this.memory.merge(seen);
  }

  // Segna qualcosa come uscito e lo dice ai telefoni, che lo ricorderanno nella prossima stanza.
  // Si mandano solo codici: né testi né risposte.
  markSeen(io, keys) {
    keys.forEach((k) => this.memory.mark(k));
    io.to(this.code).emit('session:seen', { keys });
  }

  addPlayer(id, nickname, { socketId = id, token = null } = {}) {
    // Chi c'era già ritrova il nome scritto com'era: è la chiave dei suoi punti di serata.
    const key = nameKey(nickname);
    if (!this.names.has(key)) this.names.set(key, nickname.slice(0, 16));
    const player = {
      id,
      socketId, // la connessione attuale: cambia a ogni rientro
      token: token || newToken(),
      nickname: this.names.get(key),
      team: this.smallerTeam(), // conta solo nel Tabù
      score: 0,
      connected: true,
      qualified: false,
      eliminated: false,
      eliminationRound: null,
      leftMatch: false, // è uscito dalla partita in corso: la segue da fuori e può rientrare
    };
    this.players.set(id, player);
    if (!this.ownerToken && (id === this.hostId || this.players.size === 1)) this.ownerToken = player.token;
    this.refreshHost();
    return player;
  }

  // Riaggancia chi aveva perso la connessione: il posto è lo stesso, con punti, risposte date e
  // turno, cambia solo il filo. Si riconosce dal gettone; in mancanza (telefono cambiato,
  // memoria del browser cancellata) dal nome, ma solo se quel posto è libero.
  //
  // `isLive(socketId)` dice se una connessione è ancora aperta davvero: chi chiude il browser di
  // colpo per un po' risulta ancora collegato. Con il gettone non serve nemmeno aspettare: chi
  // ce l'ha è la stessa scheda, e il vecchio filo va staccato. Fa eccezione `onlyIfFree`, usato
  // da una scheda NUOVA che trova la memoria condivisa del browser: non deve scalzare quella
  // che sta già giocando.
  //
  // Con `revive` vale anche il posto di chi era uscito dalla stanza di sua volontà: serve a chi
  // torna apposta scrivendo il suo nome, mai ai rientri automatici.
  //
  // Restituisce { player, replaced } (replaced = connessione da chiudere) oppure null.
  reconnectPlayer(socketId, { token = null, nickname = '', isLive = null, onlyIfFree = false, revive = false } = {}) {
    const taken = (p) => p.connected && p.socketId !== socketId && !(typeof isLive === 'function' && !isLive(p.socketId));
    const seats = this.playerList.filter((p) => !p.gone || revive);
    let seat = token ? seats.find((p) => p.token === token) : null;
    if (seat && onlyIfFree && taken(seat)) return null;
    if (!seat) {
      const wanted = nameKey(nickname);
      if (!wanted) return null;
      const free = seats.filter((p) => nameKey(p.nickname) === wanted && !taken(p));
      seat = free.find((p) => !p.connected) || free[0];
    }
    if (!seat) return null;

    const replaced = seat.connected && seat.socketId !== socketId ? seat.socketId : null;
    seat.socketId = socketId;
    seat.connected = true;
    seat.disconnectedAt = null;
    if (seat.gone) { seat.gone = false; seat.leftMatch = false; seat.leftAt = null; }
    this.clearTimers(seat);
    this.settleIn(seat);
    return { player: seat, replaced };
  }

  // Chi è appena arrivato, o tornato, prende parte a quello che sta succedendo.
  settleIn(player) {
    this.goOnWithout.delete(player.id);
    // Erano usciti tutti mentre lui non c'era: li raggiunge fuori, dove si decide cosa fare.
    if (this.paused && this.paused.kind === 'tutti') player.leftMatch = true;
    this.refreshHost();
    if (!player.leftMatch) this.joinOpenQuestion(player.id);
    this.reviewPause({ skip: player.id }); // il suo schermo lo disegna il server subito dopo
  }

  seatNamed(nickname) {
    const key = nameKey(nickname);
    const seats = this.playerList.filter((p) => nameKey(p.nickname) === key);
    return seats.find((p) => p.connected) || seats.find((p) => !p.gone) || seats[0] || null;
  }

  // Chi si presenta con questo nome era già qui, e il suo posto adesso è vuoto?
  canComeBack(nickname) {
    const seat = this.seatNamed(nickname);
    return this.names.has(nameKey(nickname)) && !(seat && seat.connected);
  }

  // Era nella stanza, se n'è andato, e nel frattempo gli altri hanno cominciato un'altra partita:
  // un posto non ce l'ha più, ma il suo nome sì. Nel torneo, nell'Impostore e nel Tabù gioca da adesso, con
  // zero punti; dove la gara è già ristretta (eliminazione, sfida finale) guarda fino alla prossima.
  comeBack(id, nickname, { socketId }) {
    const player = this.addPlayer(id, nickname, { socketId });
    if (this.state === 'elimination') player.eliminated = true;
    this.settleIn(player);
    return player;
  }

  clearTimers(player) {
    clearTimeout(player._graceTimer);
    clearTimeout(player._seatTimer);
    player._graceTimer = null;
    player._seatTimer = null;
  }

  removePlayer(id) {
    const player = this.players.get(id);
    if (!player) return;
    this.clearTimers(player);
    this.players.delete(id);
    this.refreshHost();
  }

  // Uscita voluta dalla stanza. A differenza di una caduta non c'è niente da aspettare: il posto
  // si libera subito e, se era di chi ha creato la stanza, il ruolo passa di mano per davvero.
  leaveSession(id) {
    const player = this.players.get(id);
    if (!player) return;
    if (player.token === this.ownerToken) {
      const heir = this.playerList.find((p) => p !== player && p.connected) || this.playerList.find((p) => p !== player);
      this.ownerToken = heir ? heir.token : null;
    }
    if (this.state === 'lobby') {
      this.removePlayer(id);
      return;
    }
    // A partita iniziata resta in classifica, ma nessuno lo aspetta più.
    this.clearTimers(player);
    player.connected = false;
    player.disconnectedAt = null;
    player.leftMatch = true;
    player.gone = true;
    this.refreshHost();
    this.reviewPause();
    this.wakeWaiters();
    this.progressChanged();
  }

  // Chi può avviare: chi ha creato la stanza, finché è presente. Se manca da più della
  // tolleranza lo sostituisce il primo collegato, così gli altri non restano bloccati; quando
  // torna, il ruolo torna suo.
  refreshHost() {
    const seats = this.playerList.filter((p) => !p.gone);
    const owner = seats.find((p) => p.token === this.ownerToken);
    let host = owner && this.isPresent(owner) ? owner : null;
    if (!host) {
      const current = seats.find((p) => p.id === this.hostId && p.connected);
      host = current || seats.find((p) => p.connected) || owner || seats[0] || null;
    }
    this.hostId = host ? host.id : null;
  }

  get answerMs() {
    return this.answerSeconds * 1000;
  }

  get hostName() {
    return this.players.get(this.hostId)?.nickname || null;
  }

  changed() {
    this.refreshHost();
    if (this.onChange) this.onChange();
  }

  get playerList() {
    return [...this.players.values()];
  }

  get connectedCount() {
    return this.playerList.filter((p) => p.connected).length;
  }

  publicSummary() {
    return {
      code: this.code,
      visibility: this.visibility,
      mode: this.mode,
      difficulty: this.difficulty,
      categories: this.categories,
      hostMode: this.hostMode,
      winningScore: this.winningScore,
      answerSeconds: this.answerSeconds,
      impostorManches: this.impostorManches,
      impostorGiri: this.impostorGiri,
      impostorPace: this.impostorPace,
      impostorSeconds: this.impostorSeconds,
      tabooSeconds: this.tabooSeconds,
      tabooTurns: this.tabooTurns,
      telepatiaSeconds: this.telepatiaSeconds,
      telepatiaManches: this.telepatiaManches,
      duelLife: this.duelLife,
      state: this.state,
      paused: this.paused ? this.paused.kind : null,
      matchNumber: this.matchNumber,
      sessionBoard: this.sessionBoardSoFar(),
      players: this.playerList.filter((p) => !p.gone).map((p) => ({
        id: p.id,
        nickname: p.nickname,
        team: p.team,
        connected: p.connected,
        asleep: Boolean(p.asleep) && !p.connected && this.isPresent(p), // scheda in secondo piano
        isHost: p.id === this.hostId, // può avviare adesso
        isOwner: p.token === this.ownerToken, // ha creato la stanza
      })),
    };
  }

  scoreboard() {
    return this.playerList
      .slice()
      .sort((a, b) => b.score - a.score)
      .map((p) => ({
        id: p.id,
        nickname: p.nickname,
        score: p.score,
        connected: p.connected,
        eliminated: p.eliminated,
        leftMatch: p.leftMatch,
        sessionScore: this.sessionScores.get(p.nickname) || 0,
      }));
  }

  sessionScoreboard() {
    // Assicura che ogni giocatore attualmente in stanza compaia nella classifica di sessione, anche a 0.
    for (const p of this.playerList) {
      if (!this.sessionScores.has(p.nickname)) this.sessionScores.set(p.nickname, 0);
    }
    return [...this.sessionScores.entries()]
      .map(([nickname, sessionScore]) => ({ nickname, sessionScore }))
      .sort((a, b) => b.sessionScore - a.sessionScore);
  }

  // La stessa classifica per la sala d'attesa: vuota finché nessuno ha preso punti, e senza chi è
  // passato di lì senza giocare.
  sessionBoardSoFar() {
    if (![...this.sessionScores.values()].some((n) => n > 0)) return [];
    const seated = this.playerList.filter((p) => !p.gone).map((p) => p.nickname);
    const scored = [...this.sessionScores.keys()].filter((name) => this.sessionScores.get(name) > 0);
    return [...new Set([...scored, ...seated])]
      .map((nickname) => ({ nickname, sessionScore: this.sessionScores.get(nickname) || 0 }))
      .sort((a, b) => b.sessionScore - a.sessionScore);
  }

  // Riepilogo statistico della serata: i "premi" da leggere a fine sessione.
  // Restituisce solo le voci che hanno davvero un vincitore (niente premi a vuoto).
  sessionAwards() {
    const all = [...this.sessionStats.values()].filter((s) => s.answered > 0 || s.timedOut > 0);
    if (all.length === 0) return [];

    const awards = [];
    const pushBest = (title, list, pick, format) => {
      const eligible = list.filter(pick.filter);
      if (eligible.length === 0) return;
      const best = eligible.sort(pick.sort)[0];
      awards.push({ title, nickname: best.nickname, detail: format(best) });
    };

    pushBest(
      'Dito più veloce',
      all,
      { filter: (s) => s.correct > 0 && s.fastestMs !== null, sort: (a, b) => a.fastestMs - b.fastestMs },
      (s) => `Risposta esatta più rapida: ${(s.fastestMs / 1000).toFixed(2)}s`
    );

    pushBest(
      'Cecchino',
      all,
      { filter: (s) => s.answered >= 3, sort: (a, b) => (b.correct / b.answered) - (a.correct / a.answered) },
      (s) => `${s.correct} giuste su ${s.answered} (${Math.round((s.correct / s.answered) * 100)}%)`
    );

    pushBest(
      'Mano pesante',
      all,
      { filter: (s) => s.wrong > 0, sort: (a, b) => b.wrong - a.wrong },
      (s) => (s.wrong === 1 ? '1 risposta sbagliata' : `${s.wrong} risposte sbagliate`)
    );

    pushBest(
      'Mister punti',
      all,
      { filter: (s) => s.pointsGained > 0, sort: (a, b) => b.pointsGained - a.pointsGained },
      (s) => (s.pointsGained === 1 ? '1 punto raccolto in totale' : `${String(s.pointsGained).replace('.', ',')} punti raccolti in totale`)
    );

    pushBest(
      'Il pensatore',
      all,
      { filter: (s) => s.answered >= 3, sort: (a, b) => (b.totalMs / b.answered) - (a.totalMs / a.answered) },
      (s) => `Tempo medio di risposta: ${(s.totalMs / s.answered / 1000).toFixed(2)}s`
    );

    pushBest(
      'Colto in flagrante',
      all,
      { filter: (s) => s.timedOut > 0, sort: (a, b) => b.timedOut - a.timedOut },
      (s) => (s.timedOut === 1 ? 'Una volta senza rispondere in tempo' : `${s.timedOut} volte senza rispondere in tempo`)
    );

    return awards;
  }

  // "Non la so": chi non vuole rispondere non fa aspettare gli altri. Nel torneo vale zero punti,
  // nell'eliminazione è come non aver risposto. Nella sfida finale si rinuncia al problema.
  pass(id) {
    if (this.acceptingBuzz) {
      if (!this.bfParticipantIds || !this.bfParticipantIds.includes(id) || this.bfPassed.has(id)) return false;
      this.bfPassed.add(id);
      const playing = this.bfParticipantIds.filter((x) => this.isPlaying(this.players.get(x)));
      const status = { passed: playing.filter((x) => this.bfPassed.has(x)).length, total: playing.length };
      if (this._buzzCheck) this._buzzCheck();
      return status;
    }
    if (!this.acceptingAnswers || this.currentAnswers.has(id)) return false;
    if (this.currentEligibleIds && !this.currentEligibleIds.includes(id)) return false;
    this.submitAnswer(id, null);
    return this.currentAnswers.has(id);
  }

  submitAnswer(socketId, answerIndex) {
    if (!this.acceptingAnswers) return;
    if (this.currentAnswers.has(socketId)) return;
    const player = this.players.get(socketId);
    if (!player || !player.connected) return;
    // Durante la fase a eliminazione rispondono solo i giocatori ancora in vita.
    if (this.state === 'elimination' && this.activeCompetitorIds && !this.activeCompetitorIds.has(socketId)) return;
    const elapsedMs = Date.now() - this.questionStartTs;
    this.currentAnswers.set(socketId, { answerIndex, elapsedMs: Math.max(0, elapsedMs), passed: answerIndex === null });
    if (this._answerWatcher) this._answerWatcher();
  }

  // Aspetta che tutti gli id in `eligibleIds` abbiano risposto, oppure che scada `timeoutMs`:
  // la domanda si chiude appena tutti hanno risposto, senza aspettare il tempo residuo.
  // Chi abbandona la partita mentre la domanda è in corso non viene più aspettato.
  waitForAnswers(eligibleIds, timeoutMs) {
    return this.clock.hold(new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this._answerWatcher = null;
        this.clock.cancel(timer);
        resolve();
      };
      this._answerWatcher = () => {
        const stillPending = eligibleIds.filter((id) => {
          return this.isPlaying(this.players.get(id)) && !this.currentAnswers.has(id);
        });
        if (stillPending.length === 0) finish();
      };
      const timer = this.clock.after(timeoutMs, finish, { deadline: true });
      this._answerWatcher();
    }));
  }

  // ---- Gestione del pulsante "Pronto" tra una domanda e l'altra ----------
  resetReadyTracking() {
    this.readyPlayers = new Set();
  }

  // Da chiamare insieme all'esito, quando sui telefoni compare "Pronto": azzerando più tardi, dopo
  // le battute, chi l'aveva premuto subito andava perso e si aspettava lo scadere del tempo.
  openReady(io) {
    this.resetReadyTracking();
    io.to(this.code).emit('game:readyStatus', this.readyStatusPayload());
  }

  // Uno spettatore è un giocatore collegato che in questo momento NON è in gara: ha abbandonato
  // la partita, è stato eliminato, o non partecipa alla fase in corso. Guarda e basta: non deve
  // premere "Pronto" e non deve bloccare chi sta giocando.
  // Presente = collegato, oppure caduto da meno di RECONNECT_GRACE_MS. È la domanda giusta per
  // tutto ciò che decide CHI ASPETTARE e CHI È IN GARA. `connected` invece resta la domanda giusta
  // per le AZIONI: chi preme un tasto è collegato per forza.
  isPresent(player) {
    if (!player) return false;
    if (player.connected) return true;
    return Boolean(player.disconnectedAt) && Date.now() - player.disconnectedAt < RECONNECT_GRACE_MS;
  }

  // Sta giocando: c'è, e non è uscito dalla partita.
  isPlaying(player) {
    return this.isPresent(player) && !player.leftMatch;
  }

  // Un giocatore è caduto: parte la tolleranza. Allo scadere, se non è rientrato, le attese in
  // corso vengono svegliate perché smettano di aspettarlo. In sala d'attesa il posto resta anche
  // dopo, segnato come disconnesso, finché non passa LOBBY_SEAT_MS.
  markDisconnected(player) {
    if (!player) return;
    player.connected = false;
    player.disconnectedAt = Date.now();
    player.asleep = false; // lo dirà, se c'è, un'altra scheda dello stesso browser (vouchFor)
    this.clearTimers(player);
    player._graceTimer = setTimeout(() => {
      player._graceTimer = null;
      if (player.connected) return;
      this.reviewPause();
      this.wakeWaiters();
      this.changed(); // se era chi avvia la partita, ora tocca a qualcun altro
      this.progressChanged();
    }, RECONNECT_GRACE_MS + 50);
    if (this.state === 'lobby') this.holdLobbySeat(player);
  }

  holdLobbySeat(player) {
    clearTimeout(player._seatTimer);
    player._seatTimer = setTimeout(() => {
      if (player.connected || this.state !== 'lobby') return;
      this.removePlayer(player.id);
      this.changed();
    }, LOBBY_SEAT_MS);
  }

  // Caduto, ma da così poco che il posto è ancora suo.
  isRecentlyOut(p) {
    return !p.gone && !p.connected && Boolean(p.disconnectedAt) && Date.now() - p.disconnectedAt < LOBBY_SEAT_MS;
  }

  // Una scheda garantisce per le altre aperte nello stesso browser. Tablet e telefoni addormentano
  // quelle in secondo piano e il server le vede cadere, ma non se n'è andato nessuno: finché ne
  // resta una sveglia, per le sorelle la tolleranza riparte. Serve a chi prova il gioco da solo
  // con più schede; per chi gioca dal proprio telefono non cambia niente.
  vouchFor(tokens) {
    let changed = false;
    for (const p of this.playerList) {
      if (p.connected || p.gone || !tokens.includes(p.token)) continue;
      if (!this.isPresent(p) || !p.asleep) changed = true;
      this.markDisconnected(p);
      p.asleep = true;
    }
    if (changed) { this.changed(); this.progressChanged(); }
  }

  // La partita comincia: chi in sala d'attesa risultava caduto da poco (tipico: la sua scheda è
  // in secondo piano) ha di nuovo tutta la tolleranza per arrivare, invece di essere escluso
  // prima ancora della prima domanda.
  renewGrace() {
    for (const p of this.playerList) {
      if (!this.isRecentlyOut(p)) continue;
      const { asleep } = p;
      this.markDisconnected(p);
      p.asleep = asleep;
    }
  }

  // Sveglia ogni attesa in corso perché ricontrolli chi c'è: serve quando qualcuno rientra o
  // quando scade la sua tolleranza.
  wakeWaiters() {
    if (this.paused) return; // la partita è ferma: si ricontrolla alla ripresa
    if (this._readyWatcher) this._readyWatcher();
    if (this._answerWatcher) this._answerWatcher();
    if (this._impostorWatcher) this._impostorWatcher();
    if (this._tabooWatcher) this._tabooWatcher();
    if (this._telepatiaWatcher) this._telepatiaWatcher();
    if (this._duelWatcher) this._duelWatcher();
    if (this._gridWatcher) this._gridWatcher();
    if (this._buzzCheck) this._buzzCheck();
  }

  isSpectator(player) {
    if (!player || !this.isPresent(player)) return false;
    if (player.leftMatch) return true;
    if (this.activeCompetitorIds && !this.activeCompetitorIds.has(player.id)) return true;
    return false;
  }

  get spectatorIds() {
    return this.playerList.filter((p) => this.isPresent(p) && this.isSpectator(p)).map((p) => p.id);
  }

  // Chi deve cliccare "Pronto": solo chi è ancora in gara. Gli spettatori sono esclusi, così
  // non si trovano davanti un pulsante da premere a ogni domanda per una partita che, per loro,
  // è già finita.
  get requiredReadyIds() {
    return this.playerList.filter((p) => this.isPresent(p) && !this.isSpectator(p)).map((p) => p.id);
  }

  readyStatusPayload() {
    const requiredIds = this.requiredReadyIds;
    return {
      ready: requiredIds.filter((id) => this.readyPlayers.has(id)).length,
      total: requiredIds.length,
      requiredIds, // il client mostra il pulsante solo a chi è in questo elenco
    };
  }

  markReady(socketId) {
    const player = this.players.get(socketId);
    if (!player || !player.connected) return;
    if (this.isSpectator(player)) return; // gli spettatori non partecipano all'attesa
    this.readyPlayers.add(socketId);
    if (this._readyWatcher) this._readyWatcher();
  }

  // ---- Ripristino della schermata dopo un rientro ------------------------
  // Invece di ricostruire a mano ogni fase, teniamo da parte gli eventi che disegnano lo
  // schermo e li rimandiamo, a lui solo, a chi rientra. Il "contesto" apre una fase (inizio
  // brainfighting, stato dell'eliminazione), gli "step" sono il momento preciso in cui siamo.
  rememberContext(name, payload) {
    this.resumeContext = { name, payload, ts: Date.now(), duration: null };
    this.resumeStep = [];
  }

  rememberStep(name, payload, duration = null) {
    this.resumeStep = [{ name, payload, ts: Date.now(), duration }];
  }

  appendStep(name, payload, duration = null) {
    if (!Array.isArray(this.resumeStep)) this.resumeStep = [];
    this.resumeStep.push({ name, payload, ts: Date.now(), duration });
  }

  clearResume() {
    this.resumeContext = null;
    this.resumeStep = [];
  }

  // ---- La partita vista da fuori ------------------------------------------
  // Chi esce dalla partita la segue dalla sua sala: a che punto è, chi è in gara, i punti. Qui
  // non passa niente che aiuti a giocare: né domande, né risposte, né parole dell'Impostore o
  // del Tabù.
  setStage(stage) {
    this.stage = stage;
    this.progressChanged();
  }

  progressChanged() {
    if (this.onProgress) this.onProgress();
  }

  // Se rientrasse adesso, giocherebbe? Altrimenti può solo guardare.
  canStillPlay(player) {
    if (!player || player.eliminated) return false;
    return !this.activeCompetitorIds || this.activeCompetitorIds.has(player.id) || this.comingBack.has(player.id);
  }

  progress() {
    const st = this.stage || {};
    const r = this.impostorRound;
    const n = (k, one, many) => (k === 1 ? one : `${k} ${many}`);
    let phase = 'Si comincia';
    let where = '';
    let note = '';
    if (this.state === 'finished') {
      phase = 'Partita finita';
    } else if (this.mode === 'impostor') {
      phase = 'Impostore';
      if (st.waitingFor) where = `Per la prossima manche servono ${st.waitingFor} giocatori: aspettano te`;
      else if (r) {
        const STEP = { vote: 'si vota', rps: 'spareggio', guess: "l'impostore è stato scoperto", result: 'manche finita' };
        where = `Manche ${r.manche} di ${r.totalManches}, ${STEP[r.phase] || `giro ${r.giro + 1} di ${this.impostorGiri}`}`;
      } else if (st.manche) where = `Manche ${st.manche} di ${st.total}, si sta per cominciare`;
    } else if (this.mode === 'taboo') {
      phase = 'Tabù';
      if (st.waiting) where = 'Servono due giocatori per squadra: aspettano te';
      else if (this.taboo && st.turn) {
        const { arancioni, blu } = this.taboo.scores;
        where = `Turno ${st.turn} di ${st.total}, Arancioni ${arancioni}, Blu ${blu}`;
      }
    } else if (this.mode === 'telepatia') {
      phase = 'Telepatia';
      const t = this.telepatia;
      if (t && t.manche) where = `Manche ${t.manche} di ${t.total}, ${t.phase === 'result' ? 'appena finita' : `tentativo ${t.tryNo}`}`;
    } else if (this.mode === 'duel') {
      phase = 'Duello';
      if (this.duel && st.round) where = `Domanda ${st.round}, ${this.duel.ids.map((id) => `${this.nicknameOf(id)} ha ${this.duel.sides.get(id).life} di vita`).join(', ')}`;
    } else if (st.kind === 'phase1') {
      phase = 'Torneo';
      where = `Domanda ${st.index + 1} di ${st.total}`;
      note = 'Le domande che salti valgono zero punti.';
    } else if (st.kind === 'elimination') {
      phase = 'Eliminazione';
      where = `Round ${st.round}, ${n(st.remaining, 'resta un giocatore', 'ancora in gara')}`;
      note = 'Se comincia un altro round senza di te, sei eliminato.';
    } else if (st.kind === 'final') {
      phase = 'Sfida finale';
      where = `Vince chi arriva a ${this.winningScoreText()}`;
      note = 'Finché sei fuori, i punti li fanno gli altri.';
    }

    const inFinal = st.kind === 'final' && this.bfScores;
    const points = (p) => {
      if (this.taboo) return this.taboo.scores[p.team];
      if (this.duel) return this.duel.sides.get(p.id)?.life || 0;
      return inFinal ? this.bfScores.get(p.id) || 0 : p.score;
    };
    const STATUS = (p) => {
      if (p.gone) return 'andato via';
      if (p.leftMatch) return p.connected || (p.asleep && this.isPresent(p)) ? 'fuori' : 'disconnesso';
      if (!this.canStillPlay(p)) return 'eliminato';
      if (p.connected) return 'in gara';
      return p.asleep && this.isPresent(p) ? 'scheda in pausa' : 'disconnesso';
    };
    const players = this.playerList
      .map((p) => ({
        id: p.id,
        nickname: p.nickname,
        points: points(p),
        status: STATUS(p),
        canPlay: this.canStillPlay(p),
      }))
      .sort((a, b) => Number(b.canPlay) - Number(a.canPlay) || b.points - a.points);
    return {
      matchNumber: this.matchNumber,
      mode: this.mode,
      finished: this.state === 'finished',
      paused: this.paused ? this.paused.kind : null,
      inside: this.insidePlayers().map((p) => p.nickname), // finché c'è qualcuno dentro non si cambia gioco
      phase,
      where,
      note,
      players,
    };
  }

  // Rimanda a un singolo socket ciò che la stanza ha già visto, con i tempi ricalcolati su
  // quanto resta davvero. Se la domanda è ancora aperta il giocatore può rispondere; se è
  // chiusa la vede "congelata", con la sua risposta se aveva fatto in tempo a darla.
  resumeFor(io, id) {
    const player = this.players.get(id);
    const now = this.paused ? this.paused.since : Date.now(); // a partita ferma il tempo non passa
    const send = (saved) => {
      if (!saved) return;
      let payload = { ...saved.payload, resumed: true };
      if (saved.duration) {
        const remaining = Math.max(0, saved.duration - (now - saved.ts));
        const frozen = saved.name === 'game:question' ? !this.acceptingAnswers : remaining <= 0;
        payload.timeLimitMs = frozen ? 0 : remaining;
        payload.startTs = Date.now();
        payload.frozen = frozen;
      }
      if (saved.name === 'game:question') {
        const mine = this.currentAnswers.get(id);
        payload.yourAnswerIndex = mine ? mine.answerIndex : null;
        payload.yourPass = Boolean(mine && mine.passed);
      }
      if (saved.name === 'brainfight:waitBuzz') payload.yourPass = this.bfPassed.has(id);
      if (saved.name === 'impostor:board' && this.impostorRound) payload = { ...payload, ...this.impostorBoard() }; // chi è pronto adesso
      if (saved.name === 'telepatia:state' && this.telepatia) payload = { ...payload, ...this.telepatiaState() }; // chi è pronto adesso
      if (saved.name === 'duel:state' && this.duel) payload = { ...payload, ...this.duelStateFor(id) }; // a ognuno il suo
      if (saved.name === 'taboo:state') payload = { ...payload, ...this.tabooState() }; // punti e passo di adesso
      if (saved.name === 'grid:start') {
        const prog = this.gridProgress.get(id);
        payload.yourFilled = prog ? [...prog.filled.entries()] : [];
        payload.yourGaveUp = Boolean(prog && prog.gaveUp);
      }
      io.to(id).emit(saved.name, payload);
    };

    io.to(id).emit('game:resume', {
      state: this.state,
      matchNumber: this.matchNumber,
      spectator: this.isSpectator(player),
      leftMatch: Boolean(player && player.leftMatch),
    });
    // Modalità impostore: il ruolo e la parola vanno rimandati SOLO a lui, prima del resto.
    // Non passano mai per gli eventi conservati, che sono di stanza.
    if (this.impostorRound && typeof this.emitImpostorRole === 'function') {
      this.emitImpostorRole(io, id);
    }
    send(this.resumeContext);
    // Al voto servono le parole di tutti: chi ha ricaricato la pagina non le avrebbe più davanti.
    if (this.impostorRound && ['vote', 'rps', 'guess'].includes(this.impostorRound.phase)) {
      io.to(id).emit('impostor:board', { ...this.impostorBoard(), resumed: true });
    }
    for (const step of this.resumeStep || []) send(step);
    this.emitTabooCard(io, id); // solo se può vederla
    this.emitTelepatiaDraft(io, id); // la parola che aveva già scritto
    // L'impostore scoperto che ricarica deve ritrovare la casella per l'ultimo tentativo: è un
    // invito mandato solo a lui, quindi non sta tra gli eventi di stanza conservati.
    if (this.impostorRound && this.impostorRound.phase === 'guess' && this.impostorRound.impostorId === id) {
      const saved = (this.resumeStep || [])[0];
      const left = saved && saved.duration ? Math.max(0, saved.duration - (now - saved.ts)) : 0;
      io.to(id).emit('impostor:guessPrompt', { timeLimitMs: left, startTs: Date.now(), resumed: true });
    }
    io.to(id).emit('game:readyStatus', this.readyStatusPayload());
    if (this.paused) io.to(id).emit('match:paused', this.pausePayload());
  }

  // Il giocatore esce dalla partita in corso ma resta nella stanza: la segue da fuori, nessuno lo
  // aspetta, e può rientrare quando vuole (vedi returnToMatch).
  leaveMatch(id) {
    const player = this.players.get(id);
    if (!player) return false;
    player.leftMatch = true;
    player.leftAt = Date.now();
    this.reviewPause(); // se era l'ultimo, o il penultimo, la partita si ferma qui
    this.wakeWaiters();
    this.progressChanged();
    return true;
  }

  // Rientra nella partita da cui era uscito. Se nel frattempo è stato eliminato torna comunque a
  // vederla, da spettatore. Restituisce true se è di nuovo in gara.
  returnToMatch(id) {
    const player = this.players.get(id);
    if (!player) return false;
    player.leftMatch = false;
    player.leftAt = null;
    this.goOnWithout.delete(id);
    this.joinOpenQuestion(id);
    this.reviewPause({ skip: id }); // il suo schermo lo ridisegna il server subito dopo
    this.wakeWaiters();
    this.progressChanged();
    return this.canStillPlay(player);
  }

  // Domanda del torneo ancora aperta: chi arriva adesso può rispondere anche a questa.
  joinOpenQuestion(id) {
    const waiting = this.currentEligibleIds;
    if (this.state !== 'phase1' || !this.acceptingAnswers || !waiting || waiting.includes(id)) return;
    waiting.push(id);
    const open = (this.resumeStep || [])[0];
    if (open && open.name === 'game:question') open.payload = { ...open.payload, eligibleIds: [...waiting] };
  }

  // Chiamato anche alla disconnessione di un giocatore, così non si resta bloccati ad
  // aspettare il "pronto" di qualcuno che se n'è appena andato.
  notifyReadyWatcher() {
    if (this._readyWatcher && !this.paused) this._readyWatcher();
  }

  waitForReady(io, timeoutMs) {
    return this.clock.hold(new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this._readyWatcher = null;
        this.clock.cancel(timer);
        this.clock.cancel(nudge);
        resolve();
      };
      // Tutti pronti tranne uno (o due)? Il presentatore se ne accorge.
      const nudge = this.clock.after(SLOW_READY_MS, () => {
        const late = this.requiredReadyIds.filter((id) => !this.readyPlayers.has(id));
        if (settled || !this.readyPlayers.size || !late.length || late.length > 2) return;
        const victim = this.nextVictim(late);
        if (victim) this.hostSays(io, 'slowReady', { name: victim.nickname });
      });
      this._readyWatcher = () => {
        io.to(this.code).emit('game:readyStatus', this.readyStatusPayload());
        const requiredIds = this.requiredReadyIds;
        if (requiredIds.length > 0 && requiredIds.every((id) => this.readyPlayers.has(id))) finish();
        if (requiredIds.length === 0) finish(); // nessuno resta da aspettare
      };
      const timer = this.clock.after(timeoutMs, finish, { deadline: true });
      this._readyWatcher();
    }));
  }

  // Emette le battute del presentatore una dopo l'altra, con una piccola pausa tra la prima
  // e la seconda (se presente), così restano leggibili entrambe.
  async emitHostMessages(io, messages) {
    const lines = messages.filter(Boolean); // finite le battute nuove, il presentatore tace
    for (let i = 0; i < lines.length; i++) {
      io.to(this.code).emit('host:say', lines[i]);
      if (i < lines.length - 1) await this.clock.wait(HOST_BEAT_GAP_MS);
    }
  }

  hostLine(key, vars = {}, category = null) {
    return this.script.say(key, vars, { category, mode: this.hostMode });
  }

  hostSays(io, key, vars = {}, category = null) {
    const line = this.hostLine(key, vars, category);
    if (line) io.to(this.code).emit('host:say', line);
    return line;
  }

  // Quello che i giocatori devono sapere comunque: finite le battute, resta l'avviso nudo e crudo.
  hostTells(io, key, vars, plain) {
    if (!this.hostSays(io, key, vars)) io.to(this.code).emit('host:say', { text: plain, mood: 'neutral', party: false, filler: false, voice: null });
  }

  // Chi è rimasto indietro nella sfida finale si prende la sua, una volta su due.
  roastTrailing(participantIds, scores, category) {
    const points = (id) => scores.get(id) || 0;
    const least = Math.min(...participantIds.map(points));
    const behind = participantIds.filter((id) => points(id) === least);
    if (participantIds.length < 3 || behind.length > 1 || this.brainfightLeaderIfDecided(participantIds, scores) || Math.random() < 0.5) return null;
    const victim = this.nextVictim(behind);
    return victim && this.hostLine('lastPlaceRoast', { name: victim.nickname }, category);
  }

  // Tra questi, chi è stato preso in giro di meno: ce n'è per tutti, non sempre per lo stesso.
  nextVictim(ids) {
    if (!ids.length) return null;
    const times = (id) => this.roasted.get(id) || 0;
    const least = Math.min(...ids.map(times));
    const pool = ids.filter((id) => times(id) === least);
    const id = pool[Math.floor(Math.random() * pool.length)];
    this.roasted.set(id, times(id) + 1);
    return this.players.get(id) || null;
  }

  // La stoccata a UNO tra chi ha sbagliato (o non ha risposto, o ha detto "Non la so"): la battuta scritta apposta per
  // quella risposta se c'è (question.wrongRoasts), altrimenti una sulla sua serie nera o una
  // qualunque. Restituisce { line, id } per non colpire due volte lo stesso nello stesso momento.
  buildWrongRoast(question, wrongActiveIds, silentIds, exclude = null) {
    const active = wrongActiveIds.filter((id) => id !== exclude);
    const victim = this.nextVictim(active.length ? active : silentIds.filter((id) => id !== exclude));
    if (!victim) return null;
    const vars = { name: victim.nickname };
    const done = (line) => (line ? { line, id: victim.id } : null);
    const entry = this.currentAnswers.get(victim.id);
    if (!active.length) return done(this.hostLine(entry ? 'dontKnow' : 'timeout', vars, question.category));

    vars.answer = question.answers[entry.answerIndex];
    const curated = question.wrongRoasts && question.wrongRoasts[vars.answer];
    const streak = (this.wrongInARow.get(victim.id) || 0) >= 3 && Math.random() < 0.7;
    return done((curated && this.script.custom(curated[this.hostMode], vars))
      || (streak && this.hostLine('wrongStreak', vars))
      || this.hostLine('wrongSpecific', vars, question.category));
  }

  // ---- Ciclo principale di UNA partita -----------------------------------
  async run(io) {
    this.io = io;
    this.dropMatch(); // niente deve restare della partita di prima
    this.script.newMatch();
    this.roasted.clear();
    this.wrongInARow.clear();
    this.phase1Bonus.clear();
    this.state = 'phase1';
    this.renewGrace();
    this.setStage({ kind: 'start' });
    this.hostSays(io, 'welcome', {});
    await this.clock.wait(1200);

    // Da seconda partita in poi, il presentatore prende in giro chi comanda/è ultimo in classifica di sessione.
    if (this.matchNumber > 1) {
      const board = this.sessionScoreboard();
      if (board.length >= 2 && board[0].sessionScore !== board[board.length - 1].sessionScore) {
        const leader = board[0];
        const last = board[board.length - 1];
        if (Math.random() < 0.4) this.hostSays(io, 'sessionLeaderRoast', { name: leader.nickname });
        else this.hostSays(io, 'sessionLastRoast', { name: last.nickname });
        await this.clock.wait(2500);
      }
    }

    // Modalità "impostore": non c'è nessuna domanda a risposta multipla, si gioca a manche.
    if (this.mode === 'impostor') {
      await this.runImpostorMode(io);
      return;
    }

    if (this.mode === 'taboo') {
      await this.runTabooMode(io);
      return;
    }

    if (this.mode === 'telepatia') {
      await this.runTelepatiaMode(io);
      return;
    }

    if (this.mode === 'duel') {
      await this.runDuelMode(io);
      return;
    }

    // Modalità "solo brainfighting": si salta fase 1 e fase a eliminazione, si va dritti ai
    // problemi col pulsante buzz tra tutti i giocatori collegati.
    if (this.mode === 'brainfight') {
      const participants = this.playerList.filter((p) => this.isPlaying(p)).map((p) => p.id);
      if (participants.length < 2) {
        // Con un solo giocatore non ha senso una gara al buzz: vince direttamente.
        await this.finish(io, participants);
        return;
      }
      this.state = 'elimination';
      const result = await this.runBrainfighting(io, participants);
      const others = participants.filter((id) => id !== result.winnerId);
      others.sort((a, b) => (result.scores.get(b) || 0) - (result.scores.get(a) || 0));
      await this.finish(io, [result.winnerId, ...others].filter(Boolean), {
        tieKey: (id) => (id === result.winnerId ? 'vincitore' : result.scores.get(id) || 0),
      });
      return;
    }

    for (let i = 0; i < PHASE1_QUESTIONS; i++) {
      this.phase1Index = i;
      await this.askQuestion(io, {
        index: i,
        total: PHASE1_QUESTIONS,
        difficulty: this.difficulty,
        category: this.categories,
        scoringMode: this.mode,
        phase: 'phase1',
      });
      await this.clock.wait(READY_PRE_DELAY_MS);
      await this.waitForReady(io, READY_TIMEOUT_MS);
    }

    await this.finishPhase1AndStartElimination(io);
  }

  async askQuestion(io, { index, total, difficulty, category, scoringMode, phase, activeIds = null }) {
    const question = questionBank.pickQuestion({ difficulty, category, memory: this.memory });
    if (!question) return null; // davvero nessuna domanda disponibile per questa categoria
    this.markSeen(io, [question.id]);
    this.currentQuestion = question;
    this.currentAnswers = new Map();
    this.acceptingAnswers = true;
    this.questionStartTs = Date.now();
    this.activeCompetitorIds = activeIds ? new Set(activeIds) : null;

    const eligibleIds = activeIds ? [...activeIds] : this.playerList.filter((p) => this.isPlaying(p)).map((p) => p.id);
    this.currentEligibleIds = eligibleIds; // riferimento vivo: la riconnessione lo aggiorna

    this.hostSays(io, 'questionIntro', {}, question.category);
    const questionPayload = {
      phase,
      matchNumber: this.matchNumber,
      index,
      total,
      id: question.id,
      category: question.category,
      difficulty: question.difficulty,
      text: question.text,
      answers: question.answers,
      timeLimitMs: this.answerMs,
      startTs: Date.now(),
      eligibleIds: [...eligibleIds], // lista esplicita, mai null: riflette anche chi ha abbandonato la partita
    };
    io.to(this.code).emit('game:question', questionPayload);
    this.rememberStep('game:question', questionPayload, this.answerMs);
    this.setStage({ kind: 'phase1', index, total });

    await this.waitForAnswers(eligibleIds, this.answerMs);
    this.acceptingAnswers = false;

    const result = this.resolveQuestion(scoringMode, question, activeIds);
    const resultPayload = {
      phase,
      correctIndex: question.correctIndex,
      correctText: question.answers[question.correctIndex],
      results: result.perPlayer,
      scoreboard: this.scoreboard(),
    };
    io.to(this.code).emit('game:questionResult', resultPayload);
    this.appendStep('game:questionResult', resultPayload);
    this.progressChanged();

    this.openReady(io);
    await this.emitHostMessages(io, result.hostMessages);
    return result;
  }

  // Le statistiche della serata, per il riepilogo finale.
  recordAnswer(player, entry, correct, points) {
    if (!player) return;
    const st = this.sessionStats.get(player.nickname) || {
      nickname: player.nickname,
      answered: 0,
      correct: 0,
      wrong: 0,
      timedOut: 0,
      totalMs: 0,
      fastestMs: null,
      pointsGained: 0,
      pointsLost: 0,
    };
    if (entry && entry.passed) {
      // ha passato: non è né una risposta né una distrazione
    } else if (entry && entry.answerIndex !== null) {
      st.answered++;
      st.totalMs += entry.elapsedMs;
      if (st.fastestMs === null || entry.elapsedMs < st.fastestMs) st.fastestMs = entry.elapsedMs;
      if (correct) st.correct++; else st.wrong++;
    } else {
      st.timedOut++;
    }
    if (points > 0) st.pointsGained = round2(st.pointsGained + points);
    if (points < 0) st.pointsLost += -points;
    this.sessionStats.set(player.nickname, st);
  }

  resolveQuestion(scoringMode, question, activeIds) {
    const eligibleIds = activeIds ? [...activeIds] : this.playerList.filter((p) => this.isPlaying(p)).map((p) => p.id);

    // Classifica PRIMA di applicare il punteggio di questa domanda: serve per rilevare un
    // cambio di leader e la "sorpresa" quando l'ultimo in classifica risponde giusto.
    const boardBefore = eligibleIds
      .map((id) => this.players.get(id))
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    const answered = eligibleIds.map((id) => ({ id, entry: this.currentAnswers.get(id) }));
    const correctAnswers = answered
      .filter((a) => a.entry && a.entry.answerIndex === question.correctIndex)
      .sort((a, b) => a.entry.elapsedMs - b.entry.elapsedMs);

    const n = eligibleIds.length;
    const perPlayer = [];
    let fastestCorrectName = null;
    let anyCorrect = correctAnswers.length > 0;
    const wrongActiveIds = [];
    const silentIds = []; // chi non ha risposto, in tempo o per scelta

    for (const id of eligibleIds) {
      const player = this.players.get(id);
      if (!player) continue;
      const entry = this.currentAnswers.get(id);
      let points = 0;
      let sessionPoints = 0;
      let correct = false;
      let answerIndex = entry ? entry.answerIndex : null;

      if (entry && entry.answerIndex === question.correctIndex) {
        correct = true;
        if (scoringMode === 'rush') {
          const rank = correctAnswers.findIndex((c) => c.id === id);
          points = round2((RUSH_TOP * (n - rank)) / n);
          sessionPoints = RUSH_TOP * (n - rank) * RUSH_TOP; // la stessa cosa, senza arrotondare
          if (rank === 0) fastestCorrectName = player.nickname;
        } else {
          points = CLASSIC_POINTS; // modalità classica: stesso valore per tutti, entro il limite di tempo
          sessionPoints = points * sessionPerPoint(scoringMode, n);
        }
      } else if (entry && !entry.passed) {
        points = WRONG_POINTS;
        sessionPoints = points * sessionPerPoint(scoringMode, n);
        wrongActiveIds.push(id);
      } else {
        silentIds.push(id); // zero punti
      }

      player.score = round2(player.score + points);
      this.phase1Bonus.set(id, (this.phase1Bonus.get(id) || 0) + sessionPoints);
      if (!entry || !entry.passed) this.wrongInARow.set(id, correct ? 0 : (this.wrongInARow.get(id) || 0) + 1);
      perPlayer.push({
        id,
        nickname: player.nickname,
        answerIndex,
        correct,
        passed: Boolean(entry && entry.passed),
        points,
        elapsedMs: entry ? entry.elapsedMs : null,
      });

      this.recordAnswer(player, entry, correct, points);
    }

    const say = (key, vars = {}) => this.hostLine(key, vars, question.category);
    const roast = this.buildWrongRoast(question, wrongActiveIds, silentIds);

    // La seconda battuta, oltre alla stoccata: quello che è successo di più notevole.
    const boardAfter = eligibleIds
      .map((id) => this.players.get(id))
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);
    const newLeader = boardAfter[0];
    const last = boardAfter[boardAfter.length - 1];
    const lastBefore = boardBefore[boardBefore.length - 1];
    const overtaken = newLeader && this.previousLeaderId && newLeader.id !== this.previousLeaderId;
    if (newLeader) this.previousLeaderId = newLeader.id;

    let side = null;
    const allPassed = eligibleIds.length > 0 && eligibleIds.every((id) => this.currentAnswers.get(id)?.passed);
    if (!anyCorrect) side = say(allPassed ? 'everyoneDontKnow' : 'everyoneWrong');
    else if (overtaken) side = say('leaderChange', { name: newLeader.nickname });
    if (!side && eligibleIds.length >= 3) {
      // Chi era ultimo prima della domanda e l'ha presa, oppure chi è ultimo adesso.
      const revived = lastBefore && boardBefore[0].id !== lastBefore.id && correctAnswers.some((c) => c.id === lastBefore.id);
      const sunk = last && newLeader.id !== last.id && last.score < newLeader.score && !(roast && roast.id === last.id) && !correctAnswers.some((c) => c.id === last.id);
      if (revived && Math.random() < 0.5) side = say('lastPlaceSurprise', { name: lastBefore.nickname });
      else if (sunk && Math.random() < 0.6) side = say('lastPlaceRoast', { name: last.nickname });
    }
    if (!side && correctAnswers.length === eligibleIds.length) side = say('everyoneRight');
    if (!side && wrongActiveIds.length + silentIds.length > 1 && Math.random() < 0.5) {
      const second = this.buildWrongRoast(question, wrongActiveIds, silentIds, roast && roast.id);
      side = second && second.line;
    }
    if (!side && anyCorrect) {
      if (scoringMode === 'rush' && fastestCorrectName) side = say('correctFast', { name: fastestCorrectName });
      else {
        const slowest = this.players.get(correctAnswers[correctAnswers.length - 1].id);
        side = say('correctSlow', { name: slowest ? slowest.nickname : 'qualcuno' });
      }
    }

    // Quello sboccato colpisce subito, quello educato prima fa i complimenti.
    const messages = (this.hostMode === 'unfiltered' ? [roast && roast.line, side] : [side, roast && roast.line]).filter(Boolean);
    return { perPlayer, hostMessages: messages };
  }

  async finishPhase1AndStartElimination(io) {
    // Chi ha appena ricaricato la pagina non perde la qualificazione: conta chi è presente.
    // Chi in questo momento è fuori dalla partita invece non occupa un posto tra i qualificati:
    // verrebbe eliminato al primo round, togliendolo a chi sta giocando.
    // Chi manca del tutto sta in fondo, ma in classifica c'è: può sempre tornare.
    const everyone = this.scoreboard().filter((p) => !this.players.get(p.id).gone);
    const playing = everyone.filter((p) => this.isPlaying(this.players.get(p.id)));
    const standings = [...playing, ...everyone.filter((p) => !playing.includes(p))];
    const n = playing.length;
    let qualifiersCount = Math.min(n, Math.max(2, Math.ceil(n / 2)));
    // Chi è a pari punti con l'ultimo che passa, passa anche lui: altrimenti a decidere sarebbe
    // l'ordine di ingresso nella stanza.
    while (qualifiersCount < n && playing[qualifiersCount].score === playing[qualifiersCount - 1].score) qualifiersCount += 1;
    const qualifiers = standings.slice(0, qualifiersCount);
    const nonQualified = standings.slice(qualifiersCount);

    for (const p of this.playerList) {
      p.qualified = qualifiers.some((q) => q.id === p.id);
      if (!p.qualified) p.eliminated = true;
    }
    this.progressChanged();

    const phase1Payload = {
      standings: standings.map((p) => ({ ...p, bonus: this.torneoBonus(p.id) })),
      qualifiers: qualifiers.map((q) => q.id),
    };
    io.to(this.code).emit('phase1:end', phase1Payload);
    this.rememberStep('phase1:end', phase1Payload);
    this.hostSays(io, 'phase1End', {});
    await this.clock.wait(BIG_PAUSE_MS);

    const nonQualifiedIds = nonQualified.map((p) => p.id);

    if (qualifiers.length < 2) {
      // Non ci sono abbastanza giocatori collegati per una fase a eliminazione: dichiariamo vincitore diretto.
      const finalOrder = [...qualifiers.map((q) => q.id), ...nonQualifiedIds];
      await this.finish(io, finalOrder, { tieKey: (id) => (id === finalOrder[0] ? 'primo' : `${this.players.get(id)?.score}`), bonus: (id) => this.torneoBonus(id) });
      return;
    }

    this.state = 'elimination';
    this.hostSays(io, 'tournamentStart', {});
    const startPayload = { qualifiers: qualifiers.map((q) => ({ id: q.id, nickname: q.nickname, out: false })) };
    io.to(this.code).emit('elimination:start', startPayload);
    this.rememberContext('elimination:start', startPayload);
    await this.clock.wait(2000);

    const eliminationOrder = await this.runElimination(io, qualifiers.map((q) => q.id));
    const finalOrder = [...eliminationOrder, ...nonQualifiedIds];
    await this.finish(io, finalOrder, { tieKey: (id) => this.quizTieKey(id, finalOrder[0]), bonus: (id) => this.torneoBonus(id) });
  }

  // Fase a eliminazione "ad oltranza": stessa domanda per tutti i sopravvissuti, chi sbaglia è
  // eliminato. Se sbagliano tutti, nessuno viene eliminato e si continua. Dura finché non resta
  // un solo giocatore che non ha mai sbagliato in questa fase.
  async runElimination(io, qualifierIdsOrdered) {
    let active = qualifierIdsOrdered.slice();
    const eliminatedRounds = []; // array di array di id, un elemento per round in cui è avvenuta un'eliminazione
    let roundIndex = 0;
    let goToBrainfighting = false;
    const SAFETY_MAX_ROUNDS = 500; // rete di sicurezza anti-loop reale, non un limite di gioco

    while (active.length > 1 && roundIndex < SAFETY_MAX_ROUNDS) {
      // Chi ha abbandonato la partita o si è disconnesso prima di questo round viene trattato
      // come eliminato ora: non deve bloccare il gioco né restare "attivo" senza poter rispondere.
      const droppedOut = active.filter((id) => {
        return !this.isPlaying(this.players.get(id));
      });
      if (droppedOut.length) {
        droppedOut.map((id) => this.players.get(id)).filter(Boolean).forEach((p) => {
          p.eliminated = true;
          p.eliminationRound = roundIndex;
          p.outByLeaving = p.leftMatch;
        });
        active = active.filter((id) => !droppedOut.includes(id));
        eliminatedRounds.push(droppedOut);
      }
      if (active.length <= 1) break; // resta un solo giocatore (o zero) dopo aver tolto chi è uscito

      // Dopo un certo numero di round, se restano ancora 2+ superstiti, si passa al brainfighting
      // (calcoli a mente col pulsante buzz) invece di continuare all'infinito con le stesse domande.
      if (roundIndex >= BRAINFIGHT_TRIGGER_ROUNDS) {
        goToBrainfighting = true;
        break;
      }

      const difficulty = roundDifficulty(this.difficulty, roundIndex);
      const question = questionBank.pickQuestion({ difficulty, category: this.categories, memory: this.memory });
      if (!question) break;
      this.markSeen(io, [question.id]);

      this.currentQuestion = question;
      this.currentAnswers = new Map();
      this.acceptingAnswers = true;
      this.questionStartTs = Date.now();
      this.activeCompetitorIds = new Set(active);
      this.currentEligibleIds = active; // riferimento vivo: la riconnessione lo aggiorna

      this.hostSays(io, 'eliminationRoundIntro', {}, question.category);
      const elimQuestionPayload = {
        phase: 'elimination',
        index: roundIndex,
        total: null,
        id: question.id,
        category: question.category,
        difficulty: question.difficulty,
        text: question.text,
        answers: question.answers,
        timeLimitMs: this.answerMs,
        startTs: Date.now(),
        eligibleIds: [...active],
        remainingCount: active.length,
      };
      io.to(this.code).emit('game:question', elimQuestionPayload);
      this.rememberStep('game:question', elimQuestionPayload, this.answerMs);
      this.setStage({ kind: 'elimination', round: roundIndex + 1, remaining: active.length });

      await this.waitForAnswers(active, this.answerMs);
      this.acceptingAnswers = false;

      const correctIds = [];
      const wrongIds = [];
      for (const id of active) {
        const entry = this.currentAnswers.get(id);
        if (entry && entry.answerIndex === question.correctIndex) correctIds.push(id);
        else wrongIds.push(id);
      }

      io.to(this.code).emit('game:questionResult', {
        phase: 'elimination',
        correctIndex: question.correctIndex,
        correctText: question.answers[question.correctIndex],
        results: active.map((id) => {
          const p = this.players.get(id);
          const entry = this.currentAnswers.get(id);
          return {
            id,
            nickname: p ? p.nickname : '???',
            answerIndex: entry ? entry.answerIndex : null,
            correct: entry ? entry.answerIndex === question.correctIndex : false,
            elapsedMs: entry ? entry.elapsedMs : null,
          };
        }),
      });

      const elimMessages = [];
      let eliminatedNow = [];
      if (wrongIds.length === 0) {
        // Tutti giusti: nessuna eliminazione, si continua con lo stesso gruppo e domande più difficili.
        elimMessages.push(this.hostLine('eliminationAllRightContinue', {}, question.category));
      } else if (wrongIds.length === active.length) {
        // Tutti sbagliano: per regola nessuno viene eliminato, si va avanti comunque.
        elimMessages.push(this.hostLine('eliminationAllWrongContinue', {}, question.category));
      } else {
        for (const id of wrongIds) {
          const p = this.players.get(id);
          if (p) {
            p.eliminated = true;
            p.eliminationRound = roundIndex;
            p.outByLeaving = p.leftMatch && !this.currentAnswers.has(id);
          }
        }
        eliminatedRounds.push(wrongIds);
        eliminatedNow = wrongIds;
        const names = wrongIds.map((id) => this.players.get(id)?.nickname || '???');
        elimMessages.push(names.length === 1
          ? this.hostLine('eliminationOneOut', { name: names[0] }, question.category)
          : this.hostLine('eliminationSomeOut', { names: names.join(', ') }, question.category));

        // Battuta specifica su UNO degli eliminati e la sua risposta sbagliata.
        const answeredNow = (id) => this.currentAnswers.has(id) && !this.currentAnswers.get(id).passed;
        const roast = this.buildWrongRoast(question, wrongIds.filter(answeredNow), wrongIds.filter((id) => !answeredNow(id)));
        if (roast) elimMessages.push(roast.line);

        active = correctIds;
      }

      const elimStatusPayload = {
        round: roundIndex + 1,
        difficulty,
        active: active.map((id) => ({ id, nickname: this.players.get(id)?.nickname || '???' })),
        eliminatedNow: eliminatedNow.map((id) => ({ id, nickname: this.players.get(id)?.nickname || '???' })),
      };
      io.to(this.code).emit('elimination:status', elimStatusPayload);
      this.markOut(eliminatedNow, true);
      this.appendStep('elimination:status', elimStatusPayload);

      // Chi è appena stato eliminato diventa spettatore anche ai fini del "Pronto": da qui in
      // poi guarda e basta, e la pausa non aspetta più il suo clic.
      this.activeCompetitorIds = new Set(active);
      this.setStage({ kind: 'elimination', round: roundIndex + 1, remaining: active.length });

      this.resetReadyTracking();
      io.to(this.code).emit('game:readyStatus', this.readyStatusPayload());
      await this.emitHostMessages(io, elimMessages);

      roundIndex++;
      await this.clock.wait(READY_PRE_DELAY_MS);
      await this.waitForReady(io, READY_TIMEOUT_MS);

      // Usciti tutti per una pausa: chi era uscito per primo, e per questo risultava eliminato,
      // torna tra i sopravvissuti (vedi takeBackEarlyLeavers).
      if (this.comingBack.size) {
        const back = [...this.comingBack].filter((id) => !active.includes(id));
        this.comingBack.clear();
        eliminatedRounds.forEach((group, i) => { eliminatedRounds[i] = group.filter((id) => !back.includes(id)); });
        active = [...active, ...back];
        this.activeCompetitorIds = new Set(active);
        this.markOut(back, false);
        io.to(this.code).emit('elimination:status', { back: back.map((id) => ({ id })) });
        const names = back.map((id) => this.players.get(id)?.nickname || '???').join(', ');
        if (back.length) this.hostSays(io, 'backInRace', { names });
      }
    }

    let winnerId = active[0] || null;
    let brainfightScores = null;

    if (goToBrainfighting && active.length > 1) {
      const result = await this.runBrainfighting(io, active);
      winnerId = result.winnerId;
      brainfightScores = result.scores;
    }

    // Ordine finale: vincitore, poi (se si è passati al brainfighting) gli altri partecipanti
    // ordinati per punti fatti lì, poi gli eliminati dal round più recente al più vecchio
    // (pareggio nello stesso round spezzato in base al punteggio di Fase 1).
    const finalOrder = [];
    if (winnerId) finalOrder.push(winnerId);
    if (goToBrainfighting && active.length > 1) {
      const runnersUp = active.filter((id) => id !== winnerId);
      runnersUp.sort((a, b) => {
        const sa = brainfightScores ? brainfightScores.get(a) || 0 : 0;
        const sb = brainfightScores ? brainfightScores.get(b) || 0 : 0;
        if (sb !== sa) return sb - sa;
        return (this.players.get(b)?.score || 0) - (this.players.get(a)?.score || 0);
      });
      finalOrder.push(...runnersUp);
    }
    for (let i = eliminatedRounds.length - 1; i >= 0; i--) {
      const group = eliminatedRounds[i].slice().sort((a, b) => {
        const pa = this.players.get(a)?.score || 0;
        const pb = this.players.get(b)?.score || 0;
        return pb - pa;
      });
      finalOrder.push(...group);
    }
    // In casi limite (rete di sicurezza) potrebbe restare più di un giocatore attivo senza essere
    // passati dal brainfighting: li mettiamo comunque in cima, ordinati per punteggio.
    if (!goToBrainfighting && active.length > 1) {
      finalOrder.length = 0;
      finalOrder.push(...active.sort((a, b) => (this.players.get(b)?.score || 0) - (this.players.get(a)?.score || 0)));
      for (let i = eliminatedRounds.length - 1; i >= 0; i--) finalOrder.push(...eliminatedRounds[i]);
    }

    if (winnerId && !goToBrainfighting) {
      const champion = this.players.get(winnerId);
      this.hostSays(io, 'eliminationChampion', { name: champion ? champion.nickname : 'il vincitore' });
      await this.clock.wait(2500);
    }

    return finalOrder;
  }

  // Tiene aggiornato l'elenco dei sopravvissuti che riceve chi rientra.
  markOut(ids, out) {
    const ctx = this.resumeContext;
    if (!ctx || ctx.name !== 'elimination:start') return;
    ctx.payload = { qualifiers: ctx.payload.qualifiers.map((q) => (ids.includes(q.id) ? { ...q, out } : q)) };
  }

  // Aspetta che uno dei giocatori idonei prema il pulsante "buzz", oppure che scada `timeoutMs`.
  waitForBuzz(eligibleIds, timeoutMs) {
    return this.clock.hold(new Promise((resolve) => {
      let settled = false;
      const finish = (winnerId) => {
        if (settled) return;
        settled = true;
        this._buzzWatcher = null;
        this._buzzCheck = null;
        this.clock.cancel(timer);
        resolve(winnerId || null);
      };
      this._buzzWatcher = (id) => {
        if (eligibleIds.includes(id) && !this.bfPassed.has(id)) finish(id);
      };
      // Usciti, o arresi, tutti quelli che potevano prenotarsi: inutile aspettare due minuti.
      this._buzzCheck = () => {
        if (!eligibleIds.some((id) => this.isPlaying(this.players.get(id)) && !this.bfPassed.has(id))) finish(null);
      };
      const timer = this.clock.after(timeoutMs, () => finish(null), { deadline: true });
    }));
  }

  // Chiamato quando un giocatore preme il pulsante "buzz". Vince chi arriva primo: le
  // pressioni successive, o quelle di chi non è idoneo in questo momento, vengono ignorate.
  buzz(socketId) {
    if (this.acceptingBuzz && this._buzzWatcher) this._buzzWatcher(socketId);
  }

  // Aspetta che il giocatore che si è prenotato scelga una risposta, oppure che scada `timeoutMs`.
  waitForBrainfightAnswer(buzzerId, timeoutMs) {
    return this.clock.hold(new Promise((resolve) => {
      let settled = false;
      const finish = (answerIndex) => {
        if (settled) return;
        settled = true;
        this._bfAnswerWatcher = null;
        this.clock.cancel(timer);
        resolve(answerIndex === undefined || answerIndex === null ? null : answerIndex);
      };
      this._bfAnswerWatcher = (socketId, answerIndex) => {
        if (socketId === buzzerId) finish(answerIndex);
      };
      const timer = this.clock.after(timeoutMs, () => finish(null), { deadline: true });
    }));
  }

  // Chiamato quando il giocatore prenotato sceglie una delle opzioni mostrate.
  submitBrainfightAnswer(socketId, answerIndex) {
    if (this.buzzedPlayerId === socketId && this._bfAnswerWatcher) this._bfAnswerWatcher(socketId, answerIndex);
  }

  // Gestisce UN problema di brainfighting: prenotazione, rivelazione delle opzioni, esito.
  // Se chi si prenota sbaglia, non può più riprovarci su questo stesso problema (ma potrà sul
  // prossimo) e la sua opzione sparisce per chi si prenota dopo di lui. Se sbagliano in 3, o non
  // resta più nessuno idoneo a riprovarci, si passa a un problema nuovo senza assegnare punti.
  async runBrainfightProblem(io, question, participantIds, scores) {
    let remainingAnswers = [...question.answers];
    const correctText = question.answers[question.correctIndex];
    const failedThisProblem = new Set();
    this.bfPassed = new Set();
    let wrongCount = 0;

    const scoreList = () =>
      participantIds.map((id) => ({ id, nickname: this.players.get(id)?.nickname || '???', score: scores.get(id) || 0 }));

    // Nessuno l'ha presa: si scopre la risposta, e sui telefoni torna il pulsante "Pronto".
    const reveal = () => {
      const payload = { correctText, scores: scoreList() };
      io.to(this.code).emit('brainfight:skipped', payload);
      this.appendStep('brainfight:skipped', payload);
      this.openReady(io);
    };

    while (true) {
      const eligibleToBuzz = participantIds.filter((id) => {
        return this.isPlaying(this.players.get(id)) && !failedThisProblem.has(id) && !this.bfPassed.has(id);
      });

      if (eligibleToBuzz.length === 0 || wrongCount >= BRAINFIGHT_MAX_WRONG_PER_PROBLEM) {
        reveal();
        await this.emitHostMessages(io, [this.hostLine('brainfightAllWrongThisProblem', {}, question.category)]);
        await this.clock.wait(1500);
        return { winnerId: null };
      }

      this.acceptingBuzz = true;
      this.buzzedPlayerId = null;
      const waitBuzzPayload = {
        category: question.category,
        difficulty: question.difficulty,
        text: question.text,
        optionsRemaining: remainingAnswers.length,
        eligibleIds: eligibleToBuzz,
        passedIds: [...this.bfPassed],
        timeLimitMs: BUZZ_TIME_MS,
        startTs: Date.now(),
        scores: scoreList(),
        needsCalculator: CALC_CATEGORIES.has(question.category),
      };
      io.to(this.code).emit('brainfight:waitBuzz', waitBuzzPayload);
      this.rememberStep('brainfight:waitBuzz', waitBuzzPayload, BUZZ_TIME_MS);

      const buzzerId = await this.waitForBuzz(eligibleToBuzz, BUZZ_TIME_MS);
      this.acceptingBuzz = false;

      if (!buzzerId) {
        reveal();
        const allPassed = eligibleToBuzz.every((id) => this.bfPassed.has(id) || !this.isPlaying(this.players.get(id)));
        await this.emitHostMessages(io, [this.hostLine(allPassed ? 'everyoneDontKnow' : 'brainfightNobodyBuzzed', {}, question.category)]);
        await this.clock.wait(1500);
        return { winnerId: null };
      }

      this.buzzedPlayerId = buzzerId;
      const buzzerNickname = this.players.get(buzzerId)?.nickname || '???';
      const buzzedPayload = {
        playerId: buzzerId,
        nickname: buzzerNickname,
        answers: remainingAnswers,
        text: question.text,
        answerTimeMs: BRAINFIGHT_ANSWER_LOCK_MS,
      };
      io.to(this.code).emit('brainfight:buzzed', buzzedPayload);
      this.appendStep('brainfight:buzzed', buzzedPayload, BRAINFIGHT_ANSWER_LOCK_MS);

      const answerIndex = await this.waitForBrainfightAnswer(buzzerId, BRAINFIGHT_ANSWER_LOCK_MS);
      const pickedText = answerIndex !== null ? remainingAnswers[answerIndex] : null;
      const isCorrect = pickedText === correctText;

      if (isCorrect) {
        const newScore = (scores.get(buzzerId) || 0) + 1;
        scores.set(buzzerId, newScore);
        const rightPayload = { playerId: buzzerId, nickname: buzzerNickname, correct: true, correctText, pickedText, scores: scoreList() };
        io.to(this.code).emit('brainfight:result', rightPayload);
        this.appendStep('brainfight:result', rightPayload);
        this.openReady(io);
        await this.emitHostMessages(io, [
          this.hostLine('brainfightCorrect', { name: buzzerNickname }, question.category),
          this.roastTrailing(participantIds, scores, question.category),
        ]);
        // Chi ha raggiunto il traguardo lo decide runBrainfighting guardando i punti di tutti.
        return { winnerId: null };
      }

      wrongCount++;
      failedThisProblem.add(buzzerId);
      if (pickedText) remainingAnswers = remainingAnswers.filter((a) => a !== pickedText);
      const wrongPayload = { playerId: buzzerId, nickname: buzzerNickname, correct: false, pickedText, optionsRemaining: remainingAnswers.length, scores: scoreList() };
      io.to(this.code).emit('brainfight:result', wrongPayload);
      this.appendStep('brainfight:result', wrongPayload);

      let wrongMessage;
      const curated = pickedText && question.wrongRoasts && question.wrongRoasts[pickedText];
      if (curated) wrongMessage = this.script.custom(curated[this.hostMode], { name: buzzerNickname, answer: pickedText });
      if (wrongMessage) {
        // c'era quella scritta apposta per questa risposta
      } else if (pickedText) {
        wrongMessage = this.hostLine('wrongSpecific', { name: buzzerNickname, answer: pickedText }, question.category);
      } else {
        wrongMessage = this.hostLine('brainfightWrong', { name: buzzerNickname }, question.category);
      }
      await this.emitHostMessages(io, [wrongMessage]);
      // il ciclo continua: si torna al buzz per gli altri idonei, con un'opzione in meno
    }
  }

  // Gestisce UNA sfida a griglia 2x2: nessun buzz, tutti giocano insieme e vince il punto
  // chi completa per primo tutte e 4 le caselle con risposte valide.
  // Il traguardo come lo dice il presentatore: "1 punto", "5 punti".
  winningScoreText() {
    return `${this.winningScore} ${this.winningScore === 1 ? 'punto' : 'punti'}`;
  }

  // Chi ha vinto il brainfighting con questi punti, oppure null se si continua a giocare.
  brainfightLeaderIfDecided(participantIds, scores) {
    let best = -1;
    let leaders = [];
    for (const id of participantIds) {
      const s = scores.get(id) || 0;
      if (s > best) { best = s; leaders = [id]; } else if (s === best) { leaders.push(id); }
    }
    return best >= this.winningScore && leaders.length === 1 ? leaders[0] : null;
  }

  async runGridChallenge(io, grid, participantIds, scores) {
    this.currentGrid = grid;
    this.gridProgress = new Map(participantIds.map((id) => [id, { filled: new Map(), done: false, gaveUp: false }]));

    const scoreList = () =>
      participantIds.map((id) => ({ id, nickname: this.players.get(id)?.nickname || '???', score: scores.get(id) || 0 }));

    const gridStartPayload = {
      category: grid.category,
      rows: grid.rows.map((r) => r.label),
      cols: grid.cols.map((c) => c.label),
      // Elenco completo dei nomi noti per l'autocomplete: NON rivela quali siano le soluzioni.
      suggestions: gridGame.allSubjectNames(grid.datasetKey),
      timeLimitMs: GRID_TIME_MS,
      startTs: Date.now(),
      scores: scoreList(),
    };
    io.to(this.code).emit('grid:start', gridStartPayload);
    this.rememberStep('grid:start', gridStartPayload, GRID_TIME_MS);

    // La griglia finisce quando qualcuno la completa, quando si sono arresi tutti, o allo
    // scadere del tempo. Non serve che tutti finiscano: chi ha esaurito le idee si arrende e
    // non fa aspettare gli altri fino allo scadere.
    await this.clock.hold(new Promise((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        this._gridWatcher = null;
        this.clock.cancel(timer);
        resolve();
      };
      this._gridWatcher = () => {
        const progs = participantIds.map((id) => this.gridProgress.get(id)).filter(Boolean);
        if (progs.some((p) => p.filled.size === 4)) return settle();
        // Chi è uscito dalla partita non fa aspettare gli altri.
        const still = participantIds.filter((id) => this.isPlaying(this.players.get(id)));
        if (still.every((id) => !this.gridProgress.get(id) || this.gridProgress.get(id).gaveUp)) return settle();
      };
      const timer = this.clock.after(GRID_TIME_MS, settle, { deadline: true });
    }));

    // Il punto va a chi ha completato più caselle. A parità lo prendono tutti: nessuno ha fatto
    // meglio degli altri, quindi non ha senso sceglierne uno a caso. Con la griglia in bianco
    // per tutti, invece, il punto non lo prende nessuno.
    const filledCount = (id) => this.gridProgress.get(id)?.filled.size || 0;
    const best = participantIds.reduce((max, id) => Math.max(max, filledCount(id)), 0);
    const winnerIds = best > 0 ? participantIds.filter((id) => filledCount(id) === best) : [];
    winnerIds.forEach((id) => scores.set(id, (scores.get(id) || 0) + 1));

    // Allo scadere del tempo le caselle rimaste vuote mostrano una risposta che sarebbe stata
    // valida: è la parte più interessante della griglia, e senza non si impara niente.
    const solutions = grid.cells.map((cell) => {
      const names = gridGame.solutionsFor(grid.datasetKey, cell.row, cell.col) || [];
      // Qualche esempio, non l'elenco completo: con i club di calcio sarebbero centinaia.
      return names.sort(() => Math.random() - 0.5).slice(0, 3);
    });

    this.currentGrid = null;

    const gridEndPayload = {
      winnerIds,
      winners: winnerIds.map((id) => ({ id, nickname: this.players.get(id)?.nickname || '???' })),
      best,
      solutions,
      results: participantIds.map((id) => ({
        id,
        nickname: this.players.get(id)?.nickname || '???',
        filled: filledCount(id),
        gaveUp: Boolean(this.gridProgress.get(id)?.gaveUp),
      })),
      scores: scoreList(),
    };
    io.to(this.code).emit('grid:end', gridEndPayload);
    this.appendStep('grid:end', gridEndPayload);
    this.openReady(io);

    if (winnerIds.length === 0) {
      await this.emitHostMessages(io, [this.hostLine('gridNobodyFinished', {}, grid.category)]);
    } else {
      const names = winnerIds.map((id) => this.players.get(id)?.nickname || '???').join(' e ');
      // Se questa griglia decide la partita niente coriandoli qui: li fa la schermata finale.
      const decisive = Boolean(this.brainfightLeaderIfDecided(participantIds, scores));
      const line = this.hostLine('gridWinner', { name: names }, grid.category);
      await this.emitHostMessages(io, [line && { ...line, party: line.party && !decisive }, this.roastTrailing(participantIds, scores, grid.category)]);
    }
    await this.clock.wait(1500);
    return { winnerIds };
  }

  // Libera una casella già riempita, per spostarne il nome altrove. Senza questa possibilità una
  // scelta corretta poteva rendere la griglia incompletabile: il generatore garantisce che una
  // soluzione con quattro nomi diversi ESISTA, non che ogni scelta giusta porti a completarla.
  // Liberare non costa punti, solo il tempo per riempirla di nuovo.
  clearGridCell(socketId, cellIndex, cb) {
    if (!this.currentGrid) return cb && cb({ error: 'Nessuna griglia in corso' });
    const prog = this.gridProgress.get(socketId);
    if (!prog || prog.done) return cb && cb({ error: 'Non stai partecipando a questa griglia' });
    if (prog.gaveUp) return cb && cb({ error: 'Ti sei arreso su questa griglia' });
    if (!prog.filled.has(cellIndex)) return cb && cb({ error: 'Casella già vuota' });

    const removed = prog.filled.get(cellIndex);
    prog.filled.delete(cellIndex);
    cb && cb({ ok: true, cellIndex, removed, filled: prog.filled.size });
  }

  // Un giocatore getta la spugna sulla griglia in corso: tiene le caselle già completate, ma
  // smette di poterne aggiungere. Se si arrendono tutti, la griglia si chiude subito.
  giveUpGrid(socketId, cb) {
    if (!this.currentGrid) return cb && cb({ error: 'Nessuna griglia in corso' });
    const prog = this.gridProgress.get(socketId);
    if (!prog) return cb && cb({ error: 'Non stai partecipando a questa griglia' });
    if (prog.gaveUp) return cb && cb({ ok: true, alreadyGaveUp: true });

    prog.gaveUp = true;
    prog.done = true;
    cb && cb({ ok: true, filled: prog.filled.size });
    if (this._gridWatcher) this._gridWatcher(socketId);
    return { nickname: this.players.get(socketId)?.nickname || '???' };
  }

  gridGiveUpStatus() {
    const ids = [...this.gridProgress.keys()];
    return {
      gaveUp: ids.filter((id) => this.gridProgress.get(id).gaveUp).length,
      total: ids.length,
    };
  }

  // Chiamato quando un giocatore prova a riempire una casella della griglia.
  // Restituisce l'esito al singolo giocatore tramite callback.
  submitGridAnswer(socketId, cellIndex, answer, cb) {
    if (!this.currentGrid) return cb && cb({ error: 'Nessuna griglia in corso' });
    const prog = this.gridProgress.get(socketId);
    if (!prog || prog.done) return cb && cb({ error: 'Non stai partecipando a questa griglia' });
    if (prog.gaveUp) return cb && cb({ error: 'Ti sei arreso su questa griglia' });
    if (typeof cellIndex !== 'number' || cellIndex < 0 || cellIndex > 3) return cb && cb({ error: 'Casella non valida' });
    if (prog.filled.has(cellIndex)) return cb && cb({ error: 'Casella già completata' });

    const cell = this.currentGrid.cells[cellIndex];
    const canonical = gridGame.checkAnswer(this.currentGrid.datasetKey, cell.row, cell.col, answer);

    if (!canonical) {
      // Si può riprovare all'infinito sulla stessa casella: nessuna penalità.
      return cb && cb({ ok: false, cellIndex });
    }

    // Non si può usare lo stesso nome due volte nella stessa griglia. Si dice DOVE è già usato:
    // una scelta giusta in una casella può essere l'unica possibile per un'altra (es. Spagna,
    // valida per "confina con Francia × più grande della Svizzera" ma unica per "confina con
    // Francia × confina con Andorra"), e chi ci casca deve poterla spostare.
    const usedIn = [...prog.filled.entries()].find(([, name]) => name === canonical);
    if (usedIn) {
      return cb && cb({ ok: false, cellIndex, reason: 'duplicato', canonical, usedIn: usedIn[0] });
    }

    prog.filled.set(cellIndex, canonical);
    cb && cb({ ok: true, cellIndex, canonical, filled: prog.filled.size });
    if (this._gridWatcher) this._gridWatcher(socketId);
  }

  async runBrainfighting(io, participantIds) {
    const scores = new Map(participantIds.map((id) => [id, 0]));
    // Riferimenti vivi per la riconnessione: chi rientra deve ritrovare il suo posto e i suoi
    // punti di questa fase, non ripartire da zero con un socket nuovo.
    this.bfParticipantIds = participantIds;
    this.bfScores = scores;
    // Chi non partecipa al brainfighting è spettatore: niente "Pronto" da premere.
    this.activeCompetitorIds = new Set(participantIds);

    const bfStartPayload = {
      participants: participantIds.map((id) => ({ id, nickname: this.players.get(id)?.nickname || '???' })),
      winningScore: this.winningScore,
    };
    io.to(this.code).emit('brainfight:start', bfStartPayload);
    this.rememberContext('brainfight:start', bfStartPayload);
    this.setStage({ kind: 'final' });
    this.hostSays(io, 'brainfightingStart', { punti: this.winningScoreText() });
    await this.clock.wait(BIG_PAUSE_MS);

    let problemIndex = 0;
    let winnerId = null;
    const SAFETY_MAX_PROBLEMS = 300; // rete di sicurezza anti-loop reale, non un limite di gioco

    // La fase finisce quando UN SOLO giocatore è in testa e ha raggiunto il traguardo. Se due
    // arrivano a pari punti (possibile ora che una griglia può premiare più giocatori insieme)
    // si continua a oltranza finché uno non stacca l'altro: non si sorteggia un campione.
    const leaderIfDecided = () => this.brainfightLeaderIfDecided(participantIds, scores);

    while (!winnerId && problemIndex < SAFETY_MAX_PROBLEMS) {
      const connectedParticipants = participantIds.filter((id) => {
        return this.isPlaying(this.players.get(id));
      });
      if (connectedParticipants.length === 0) break;
      if (connectedParticipants.length === 1) {
        winnerId = connectedParticipants[0];
        break;
      }

      const difficulty = roundDifficulty(this.difficulty, problemIndex);

      // Se la stanza ha scelto categorie che supportano la sfida a griglia (Calcio, F1,
      // Cinema/Serie TV, Geografia), a volte si propone quella invece del problema a buzzer.
      const gridCats = (this.categories.length ? this.categories : gridGame.supportedCategories())
        .filter((c) => gridGame.supportsCategory(c));

      // Le categorie scelte hanno problemi a buzzer nel mazzo brainfighting?
      // Se NON ne hanno (es. una partita di solo Calcio, che ha solo la griglia), la griglia
      // diventa obbligatoria: senza questo, il gioco ripiegherebbe su problemi di tutt'altra
      // categoria (Fisica, Matematica...), tradendo la scelta fatta dai giocatori.
      const bfCats = brainfightingBank.getCategories();
      const hasBuzzProblems = this.categories.length === 0
        ? true
        : this.categories.some((c) => bfCats.includes(c));

      let result = null;
      if (gridCats.length > 0 && (!hasBuzzProblems || Math.random() < GRID_CHANCE)) {
        const cat = gridCats[Math.floor(Math.random() * gridCats.length)];
        const grid = gridGame.generateGrid(cat, this.memory);
        if (grid) {
          this.markSeen(io, gridGame.keysOf(grid));
          result = await this.runGridChallenge(io, grid, connectedParticipants, scores);
        }
      }

      if (!result) {
        // Se le categorie scelte non hanno problemi loro, BrainfightingBank ricade sulle altre.
        const question = brainfightingBank.pickQuestion({ difficulty, category: this.categories, memory: this.memory });
        if (!question) break;
        this.markSeen(io, [question.id]);
        result = await this.runBrainfightProblem(io, question, connectedParticipants, scores);
      }

      // Vince chi arriva per primo al traguardo, non chi vince il terzo problema: la decisione
      // sta qui, sui punti, e non dentro le singole sfide.
      winnerId = leaderIfDecided();
      this.progressChanged();
      if (!winnerId) {
        problemIndex++;
        io.to(this.code).emit('game:readyStatus', this.readyStatusPayload());
        await this.clock.wait(READY_PRE_DELAY_MS);
        await this.waitForReady(io, READY_TIMEOUT_MS);
      }
    }

    if (!winnerId) {
      // Rete di sicurezza: se nessuno ha raggiunto il punteggio (es. disconnessioni di massa),
      // vince comunque chi ha il punteggio più alto fatto in questa fase.
      const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
      winnerId = sorted[0] ? sorted[0][0] : participantIds[0] || null;
    }

    if (winnerId) {
      const champion = this.players.get(winnerId);
      this.hostSays(io, 'brainfightWinner', { name: champion ? champion.nickname : 'il vincitore', punti: this.winningScoreText() });
      await this.clock.wait(2500);
    }

    return { winnerId, scores };
  }

  // I punti serata guadagnati nel torneo: restano anche a chi viene eliminato. Sotto zero non si va.
  torneoBonus(id) {
    return Math.max(0, this.phase1Bonus.get(id) || 0);
  }

  // Quando due giocatori di una partita a quiz hanno fatto esattamente lo stesso: stesso round di
  // uscita, stessi punti nella sfida finale e nel torneo. Chi vince è sempre uno solo.
  quizTieKey(id, winnerId) {
    if (id === winnerId) return 'vincitore';
    const p = this.players.get(id);
    if (!p) return id;
    const inFinal = this.bfScores && this.bfScores.has(id) ? this.bfScores.get(id) : '-';
    return [p.qualified, p.eliminationRound, inFinal, p.score].join('|');
  }

  // Chiude la partita. `tieKey(id)` dice chi è a pari merito: vicini di classifica con la stessa
  // chiave condividono posizione e punti serata, e dopo due primi viene il terzo. Senza, a
  // parità contava l'ordine di ingresso nella stanza: vinceva chi era entrato prima.
  // `earned(id)`: se si è meritato i punti serata, a prescindere dal posto. `nobodyWins`: partita
  // chiusa senza che nessuno abbia fatto punti, non si premia nessuno. `bonus(id)`: punti serata in
  // più, oltre a quelli del piazzamento.
  // Nei giochi a squadre: `rank(id)` dà il posto direttamente (la squadra seconda è seconda, per
  // quanti siano i primi), `title`, `note` e `closing` parlano della squadra e non dei nomi.
  async finish(io, finalOrder, { tieKey = (id) => id, rank = null, earned = () => true, nobodyWins = false, bonus = () => 0, title = null, note = '', closing: teamClosing = null } = {}) {
    this.state = 'finished';
    const placements = [];
    finalOrder.forEach((id, i) => {
      if (rank) placements[i] = rank(id);
      else placements[i] = i > 0 && tieKey(id) === tieKey(finalOrder[i - 1]) ? placements[i - 1] : i + 1;
    });
    const pointsAt = (i) => (nobodyWins || !earned(finalOrder[i]) ? 0 : SESSION_POINTS[placements[i] - 1] || 0);
    const champions = nobodyWins ? [] : finalOrder.filter((id, i) => placements[i] === 1 && this.players.has(id));
    const championNames = champions.map((id) => this.players.get(id).nickname);

    // Assegna il punteggio cumulativo di sessione in base al piazzamento in QUESTA partita.
    finalOrder.forEach((id, idx) => {
      const player = this.players.get(id);
      if (!player) return;
      const awarded = pointsAt(idx) + bonus(id);
      const prev = this.sessionScores.get(player.nickname) || 0;
      this.sessionScores.set(player.nickname, prev + awarded);
    });

    const sessionBoard = this.sessionScoreboard();

    let closing = teamClosing;
    if (!closing && championNames.length === 1) closing = this.hostLine('finalWinner', { name: championNames[0] });
    else if (!closing && championNames.length > 1) closing = this.hostLine('finalTie', { names: `${championNames.slice(0, -1).join(', ')} e ${championNames[championNames.length - 1]}` });
    else if (!closing) closing = this.hostLine('nobodyWins');
    if (closing) io.to(this.code).emit('host:say', closing);
    // E un pensiero per chi è arrivato ultimo.
    const last = finalOrder.map((id) => this.players.get(id)).filter((p) => p && !p.gone).pop();
    if (last && !rank && champions.length === 1 && last.id !== champions[0] && finalOrder.length >= 3) {
      this.clock.after(FINAL_LAST_MS, () => this.hostSays(io, 'finalLast', { name: last.nickname }));
    }

    const finalPayload = {
      matchNumber: this.matchNumber,
      title,
      note,
      championIds: champions,
      championNames,
      standings: finalOrder.map((id, idx) => {
        const p = this.players.get(id);
        return {
          id,
          nickname: p ? p.nickname : '???',
          team: rank && p ? TEAMS[p.team].name : null,
          score: p ? p.score : 0,
          placement: nobodyWins ? null : placements[idx],
          sessionPointsAwarded: pointsAt(idx) + bonus(id),
          sessionBonus: bonus(id),
        };
      }),
      sessionBoard,
      sessionAwards: this.sessionAwards(),
    };
    io.to(this.code).emit('game:final', finalPayload);
    // A partita finita non c'è più nessuno "in gara": tutti tornano giocatori in attesa della
    // prossima, e chi rientra adesso deve ritrovare la classifica finale.
    this.activeCompetitorIds = null;
    this.rememberContext('game:final', finalPayload);
    this.progressChanged(); // chi era fuori viene riportato alla classifica finale
  }

  // Avvia una nuova partita nella stessa stanza, mantenendo la classifica di sessione accumulata.
  // NOTA: this.memory NON viene azzerata qui apposta: niente deve ripetersi nella stessa serata.
  startNextMatch(io) {
    if (this.state !== 'finished') return false;
    this.matchNumber += 1;
    this.resetPlayers();
    this.state = 'lobby';
    this.run(io).catch((err) => {
      console.error('Errore durante la partita', this.code, err);
      io.to(this.code).emit('error', { message: 'Si è verificato un errore nella partita.' });
    });
    return true;
  }

  // Si riparte alla pari. Chi se n'era andato sparisce, ma i suoi punti di serata restano.
  resetPlayers() {
    this.phase1Index = 0;
    this.previousLeaderId = null;
    for (const p of this.playerList) {
      if (p.gone) { this.players.delete(p.id); continue; }
      p.score = 0;
      p.eliminated = false;
      p.qualified = false;
      p.eliminationRound = null;
      p.outByLeaving = false;
      p.leftMatch = false;
      p.leftAt = null;
    }
  }
}

// Impostore, Tabù, Telepatia e Duello vivono ognuna nel suo file (…Phase.js), la pausa e il cambio di gioco in MatchPause.js,
// ma sono metodi di stanza a tutti gli effetti: qui vengono innestati sul prototipo.
Object.assign(GameRoom.prototype, ImpostorPhase, TabooPhase, TelepatiaPhase, DuelPhase, MatchPause);

module.exports = { GameRoom, roundDifficulty, nameKey };
