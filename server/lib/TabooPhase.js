// La modalità Tabù. Si gioca a voce, in due squadre: a turno uno legge la carta sul suo telefono e
// la fa indovinare ai compagni senza dire le parole vietate; gli avversari vedono la stessa carta e
// premono "Tabù!" se le dice. Funzioni innestate sul prototipo di GameRoom: `this` è la stanza.
//
// REGOLA DI SICUREZZA: la carta in gioco non passa MAI per un evento di stanza. Va mandata una per
// una a chi spiega e agli avversari; ai compagni, che devono indovinarla, e a chi segue da fuori
// non arriva. Tutto il resto (`taboo:state`) si può mandare a chiunque.

const { keyFor } = require('./SessionMemory');
const { normalize } = require('./ImpostorGame');
const { waitForInputs } = require('./ImpostorPhase');
const { cards: CARDS } = require('../data/taboowords.json');

const MIN_TEAM = 2; // uno spiega, almeno uno indovina
const PASSES = 3; // a turno
const SECONDS = [45, 60, 90];
const TURNS = [0, 3, 5, 8]; // turni per squadra; 0 = ognuno spiega una volta

const TEAMS = {
  arancioni: { name: 'Arancioni', the: 'gli Arancioni', to: 'agli Arancioni' },
  blu: { name: 'Blu', the: 'i Blu', to: 'ai Blu' },
};
const OTHER = { arancioni: 'blu', blu: 'arancioni' };

// Una stanza può sovrascriverli con `room.tabooTimings`: serve ai test.
const TIMINGS = {
  ready: 45000, // per premere "Comincia"; poi si parte lo stesso
  comeback: 60000, // per rientrare, se non si è più in abbastanza
  recap: 7000, // le parole dell'ultimo turno, prima della classifica
  guard: 600, // appena cambiata la carta, un secondo tocco è quasi sempre un doppio tocco
};
const T = (room, key) => (room.tabooTimings && Number.isFinite(room.tabooTimings[key]) ? room.tabooTimings[key] : TIMINGS[key]);

const cardKey = (card) => keyFor('t', normalize(card.word));
const oneOf = (list, value) => (list.includes(Number(value)) ? Number(value) : null);

const TabooPhase = {
  applyTabooSettings(settings) {
    // TABOO_SECONDS serve solo alla prova nel browser, per non aspettare un minuto a turno.
    this.tabooSeconds = Number(process.env.TABOO_SECONDS) || oneOf(SECONDS, settings.tabooSeconds) || 60;
    this.tabooTurns = oneOf(TURNS, settings.tabooTurns) || 0;
  },

  // ---- Squadre ----------------------------------------------------------------
  // Ogni giocatore ne ha una da quando si siede, a qualunque gioco si giochi: così in sala d'attesa
  // sono già fatte, e chi arriva finisce in quella con meno gente.
  smallerTeam() {
    const size = (team) => this.playerList.filter((p) => !p.gone && p.team === team).length;
    return size('blu') < size('arancioni') ? 'blu' : 'arancioni';
  },

  teamPlayers(team) {
    return this.playerList.filter((p) => p.team === team && this.isPlaying(p));
  },

  switchTeam(id) {
    const player = this.players.get(id);
    if (this.state !== 'lobby' || !player) return false;
    player.team = OTHER[player.team];
    return true;
  },

  shuffleTeams() {
    if (this.state !== 'lobby') return false;
    const seats = this.playerList.filter((p) => !p.gone).sort(() => Math.random() - 0.5);
    seats.forEach((p, i) => { p.team = i % 2 ? 'blu' : 'arancioni'; });
    return true;
  },

  tabooTeamsReady() {
    return Object.keys(TEAMS).every((team) => this.teamPlayers(team).length >= MIN_TEAM);
  },

  // Una squadra è rimasta con uno solo, ma in tutto si è ancora in quattro: passa di là chi ha
  // spiegato di più, che il suo l'ha già fatto.
  balanceTeams(io) {
    for (const team of Object.keys(TEAMS)) {
      while (this.teamPlayers(team).length < MIN_TEAM && this.teamPlayers(OTHER[team]).length > MIN_TEAM) {
        const mover = this.teamPlayers(OTHER[team]).sort((a, b) => this.tabooTurnsOf(b.id) - this.tabooTurnsOf(a.id))[0];
        mover.team = team;
        this.hostTells(io, 'tabooMove', { name: mover.nickname, team: TEAMS[team].to }, `${mover.nickname} passa ${TEAMS[team].to}, così si può giocare.`);
      }
    }
  },

  tabooTurnsOf(id) {
    return (this.taboo && this.taboo.explained.get(id)?.turns) || 0;
  },

  // Tocca a chi della squadra ha spiegato meno volte; a pari volte, a chi si è seduto prima.
  nextExplainer(team) {
    return this.teamPlayers(team).sort((a, b) => this.tabooTurnsOf(a.id) - this.tabooTurnsOf(b.id))[0] || null;
  },

  // ---- Quello che si vede ---------------------------------------------------------
  tabooState() {
    const t = this.taboo;
    if (!t) return null;
    return {
      phase: t.phase, // 'ready' | 'play' | 'recap'
      turn: t.turn,
      total: t.total,
      team: t.team,
      seconds: this.tabooSeconds,
      explainer: t.explainerId && { id: t.explainerId, nickname: this.nicknameOf(t.explainerId) },
      passes: t.passes,
      teams: Object.keys(TEAMS).map((key) => ({
        key,
        ...TEAMS[key],
        score: t.scores[key],
        players: this.playerList.filter((p) => !p.gone && p.team === key).map((p) => ({ id: p.id, nickname: p.nickname, playing: this.isPlaying(p) })),
      })),
      last: t.last, // com'è andato il turno prima: qui le parole si possono dire
    };
  },

  tabooCardFor(id) {
    const t = this.taboo;
    const player = this.players.get(id);
    if (!t || t.phase !== 'play' || !t.card || !player) return null;
    const explaining = id === t.explainerId;
    if (player.team === t.team && !explaining) return null; // deve indovinarla
    return { index: t.index, word: t.card.word, taboo: t.card.taboo, explaining };
  },

  emitTabooCard(io, id) {
    const card = this.tabooCardFor(id);
    if (card) io.to(id).emit('taboo:card', card);
  },

  broadcastTaboo(io, duration = null) {
    const payload = { ...this.tabooState(), timeLimitMs: duration };
    io.to(this.code).emit('taboo:state', payload);
    this.rememberStep('taboo:state', payload, duration);
    this.progressChanged();
  },

  dealTabooCard(io) {
    const t = this.taboo;
    t.card = this.memory.pick(CARDS, { key: cardKey });
    t.index += 1;
    t.shownAt = Date.now();
    this.memory.mark(cardKey(t.card)); // ai telefoni lo si dice a fine turno: un codice è un indizio
    t.keys.push(cardKey(t.card));
    for (const p of this.playerList) if (p.connected && !p.leftMatch && !p.gone) this.emitTabooCard(io, p.id);
  },

  // ---- Mosse ------------------------------------------------------------------------
  startTabooTurn(id, cb) {
    const t = this.taboo;
    if (!t || t.phase !== 'ready' || t.explainerId !== id) return cb && cb({ error: 'Non tocca a te' });
    t.go = true;
    cb && cb({ ok: true });
    if (this._tabooWatcher) this._tabooWatcher();
  },

  // `index` è la carta che il telefono aveva davanti: se nel frattempo è già cambiata (due avversari
  // che premono insieme) la mossa non vale per quella nuova.
  tabooMove(io, id, { type, index }, cb) {
    const t = this.taboo;
    const player = this.players.get(id);
    if (!t || t.phase !== 'play' || !player) return cb && cb({ error: 'Il turno è finito' });
    const explaining = id === t.explainerId;
    if (type === 'tabu' ? player.team === t.team : !explaining) return cb && cb({ error: 'Non tocca a te' });
    if (!['giusta', 'passo', 'tabu'].includes(type)) return cb && cb({ error: 'Mossa non valida' });
    if (index !== t.index || Date.now() - t.shownAt < T(this, 'guard')) return cb && cb({ ok: false });
    if (type === 'passo' && t.passes <= 0) return cb && cb({ error: 'Hai finito i passo' });

    if (type === 'giusta') { t.scores[t.team] += 1; t.explained.get(t.explainerId).words += 1; }
    if (type === 'tabu') t.scores[t.team] -= 1;
    if (type === 'passo') t.passes -= 1;
    t.done.push({ word: t.card.word, result: type });
    cb && cb({ ok: true });
    io.to(this.code).emit('taboo:event', { type, word: t.card.word, by: player.nickname, team: t.team, score: t.scores[t.team], passes: t.passes });
    this.progressChanged();
    this.dealTabooCard(io);
  },

  // ---- Svolgimento ----------------------------------------------------------------------
  async runTabooTurn(io, team, turn, total) {
    const t = this.taboo;
    Object.assign(t, { team, turn, total, phase: 'ready', go: false, passes: PASSES, card: null, done: [], keys: [] });
    this.setStage({ kind: 'taboo', turn, total });

    // Se chi doveva spiegare esce prima di cominciare, tocca a un compagno.
    while (!t.go) {
      const explainer = this.nextExplainer(team);
      if (!explainer) return;
      t.explainerId = explainer.id;
      this.broadcastTaboo(io);
      const ready = await waitForInputs(this, '_tabooWatcher', () => t.go || !this.isPlaying(explainer), T(this, 'ready'));
      if (!ready) t.go = true;
    }

    const explainer = this.players.get(t.explainerId);
    const count = t.explained.get(explainer.id) || { turns: 0, words: 0 };
    count.turns += 1;
    t.explained.set(explainer.id, count);
    t.phase = 'play';
    t.last = null;
    this.broadcastTaboo(io, this.tabooSeconds * 1000);
    this.dealTabooCard(io);
    await waitForInputs(this, '_tabooWatcher', () => !this.isPlaying(explainer), this.tabooSeconds * 1000);

    t.phase = 'recap';
    if (t.card) t.done.push({ word: t.card.word, result: 'tempo' });
    t.card = null;
    this.markSeen(io, t.keys);
    const right = t.done.filter((d) => d.result === 'giusta').length;
    const buzzed = t.done.filter((d) => d.result === 'tabu').length;
    t.last = { team, nickname: explainer.nickname, words: t.done, gained: right - buzzed };
    // Prima si dice ai telefoni che il turno è finito: finché è in corso tengono muto il presentatore.
    this.broadcastTaboo(io);
    // Un commento a ogni turno: chi ha appena spiegato non la passa liscia.
    let line = 'tabooGreat';
    if (buzzed >= 2) line = 'tabooPenalty';
    else if (right === 0) line = 'tabooZero';
    else if (right <= 2) line = 'tabooFew';
    else if (right <= 5) line = 'tabooOk';
    this.hostSays(io, line, { name: explainer.nickname });
  },

  async runTabooMode(io) {
    this.state = 'taboo';
    this.activeCompetitorIds = null;
    this.clearResume();
    this.taboo = { phase: 'ready', scores: { arancioni: 0, blu: 0 }, explained: new Map(), index: 0, last: null, passes: PASSES };
    this.balanceTeams(io);

    const perTeam = this.tabooTurns || Math.max(...Object.keys(TEAMS).map((team) => this.teamPlayers(team).length));
    const first = Math.random() < 0.5 ? 'arancioni' : 'blu';
    this.hostSays(io, 'tabooStart');

    for (let n = 0; n < perTeam * 2; n++) {
      if (!(await this.tabooCanGoOn(io))) break;
      await this.runTabooTurn(io, n % 2 ? OTHER[first] : first, n + 1, perTeam * 2);
    }
    if (this.taboo.last) {
      await this.clock.wait(T(this, 'recap'));
    }
    await this.finishTaboo(io);
  },

  // Due per squadra. Se manca qualcuno che può tornare lo si aspetta un po'.
  async tabooCanGoOn(io) {
    this.balanceTeams(io);
    if (this.tabooTeamsReady()) return true;
    if (!this.playerList.some((p) => !p.gone && !this.isPlaying(p))) return false;
    this.hostTells(io, 'tabooWaiting', {}, 'Per il prossimo turno servono due giocatori per squadra. Chi è fuori rientri, o qui si chiude!');
    this.setStage({ kind: 'taboo', waiting: true });
    await waitForInputs(this, '_tabooWatcher', () => { this.balanceTeams(io); return this.tabooTeamsReady(); }, T(this, 'comeback'));
    return this.tabooTeamsReady();
  },

  // Chi è nella squadra che ha vinto è primo, gli altri secondi; a pari punti sono tutti primi. Una
  // squadra che chiude a zero o sotto non prende punti serata.
  async finishTaboo(io) {
    const { scores, explained } = this.taboo;
    this.taboo = null;
    const words = (id) => explained.get(id)?.words || 0;
    for (const p of this.playerList) p.score = scores[p.team];
    const order = this.playerList
      .filter((p) => !p.gone)
      .sort((a, b) => b.score - a.score || words(b.id) - words(a.id))
      .map((p) => p.id);

    const tie = scores.arancioni === scores.blu;
    const best = scores.blu > scores.arancioni ? 'blu' : 'arancioni';
    const top = order.filter((id) => words(id) > 0 && words(id) === Math.max(...order.map(words))).map((id) => this.nicknameOf(id));
    const n = top.length && Math.max(...order.map(words));
    const nobodyWins = scores[best] <= 0;
    const result = `${scores[best]} a ${scores[OTHER[best]]}.`;
    let closing;
    if (!nobodyWins) closing = tie ? this.hostLine('finalTie', { names: 'Arancioni e Blu' }) : this.hostLine('tabooWinner', { team: TEAMS[best].the });
    await this.finish(io, order, {
      rank: (id) => (tie || this.players.get(id).team === best ? 1 : 2),
      earned: (id) => this.players.get(id).score > 0,
      nobodyWins,
      closing,
      title: nobodyWins ? null : (tie ? 'Pareggio tra le squadre' : `Vincono ${TEAMS[best].the}`),
      note: top.length === 1 ? `${result} Chi ha spiegato meglio: ${top[0]}, ${n === 1 ? 'una parola indovinata' : `${n} parole indovinate`}.` : result,
    });
  },
};

module.exports = { TabooPhase, TEAMS, CARDS, cardKey };
