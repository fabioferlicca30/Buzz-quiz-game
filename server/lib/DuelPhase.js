// Il Duello. Uno contro uno, con la barra della vita: a ogni domanda rispondono tutti e due, e chi fa
// peggio perde vita. A turno si sceglie l'argomento, cioè quello su cui l'altro è scarso, e si può
// aggiungere un sabotaggio. Ogni tre domande c'è un minigioco, che mette in palio un premio.
//
// Se nella stanza sono in più di due, gli altri guardano: chi vince resta, e lo sfida chi ha
// duellato di meno.
//
// Funzioni innestate sul prototipo di GameRoom: `this` è la stanza.
//
// REGOLA DI SICUREZZA: qui ognuno riceve il SUO stato (`duelStateFor`), mai un evento uguale per tutta
// la stanza: le tre domande in premio le legge solo chi le ha vinte, e la risposta nascosta da un
// sabotaggio non parte proprio.
//
// I TEMPI li misura ogni telefono per conto suo, dal momento in cui la cosa è comparsa sul suo
// schermo: la connessione lenta di uno dei due non deve decidere niente.

const questionBank = require('./QuestionBank');
const { waitForInputs } = require('./ImpostorPhase');

const LIVES = [60, 100, 150];
const HIT = 25; // l'altro la sa e tu no
const SLOW = 10; // la sapete tutti e due, e tu sei più lento
const LATE_ROUND = 9; // da questa domanda in poi i colpi pesano di più
const LATE_HIT = 35;
const LATE_SLOW = 15;
const HEAL = 25;
const GAME_EVERY = Number(process.env.DUEL_EVERY) || 3; // un minigioco ogni tante domande (la variabile serve solo alla prova nel browser)
const MAX_ROUNDS = 40; // rete di sicurezza: poi vince chi ha più vita
const SESSION_PER_DAMAGE = 5; // punti serata per ogni punto di vita tolto all'altro

const SABOTAGES = ['tempo', 'mescola', 'nascondi'];
const PRIZES = ['scelta', 'doppio', 'scudo', 'vita', 'sabotaggio'];

// Una stanza può sovrascriverli con `room.duelTimings`: serve ai test.
const TIMINGS = {
  intro: 2600,
  pick: 15000,
  pick3: 30000, // tre domande vanno anche lette
  ready: 20000,
  ko: 3600,
  brief: 300000, // si comincia quando tutti e due hanno premuto "Capito": questa è solo una rete di sicurezza
  again: 2800,
};
const T = (room, key) => (room.duelTimings && Number.isFinite(room.duelTimings[key]) ? room.duelTimings[key] : TIMINGS[key]);

const random = (n) => Math.floor(Math.random() * n);
function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---- I minigiochi ---------------------------------------------------------------
// Di ognuno: cosa mandare ai telefoni (`setup`), quanto aspettarli (`time`) e chi ha vinto (`judge`,
// che riceve i due risultati e restituisce { win: 0 | 1 | null } oppure { again: motivo }).
const COUNTDOWN_MS = 2400; // il "3, 2, 1" che ogni telefono fa per conto suo
const TOO_FAST_MS = 100; // sotto il decimo di secondo non è un riflesso, è aver tirato a indovinare
const SAME_MS = 20; // gli schermi non sono tutti ugualmente rapidi: sotto questa differenza si rifà
const TARGET_MS = 7000;
const LENGTHS = [4, 6, 8, 10];
const CARDS = 8;
const CARD_PENALTY_MS = 1000;
const MAX_TAKES = 4; // quante volte si può rifare prima di chiuderla lì

const lower = (a, b) => (a === b ? null : a < b ? 0 : 1);
const early = (r) => Boolean(r && (r.early || (r.ms !== null && r.ms < TOO_FAST_MS)));
const timed = (r) => Boolean(r && Number.isFinite(r.ms));
const rightTaps = (r, seq) => { const taps = (r && r.taps) || []; let n = 0; while (n < seq.length && taps[n] === seq[n]) n++; return n; };
const cardErrors = (r, cards) => cards.filter((c, i) => r.taps[i] !== c.ink).length;

const GAMES = {
  riflessi: {
    setup: () => ({ delayMs: 2000 + random(4500) }),
    time: (p) => p.delayMs + 7000,
    over: (results) => results.some(early), // chi parte prima perde subito
    judge([a, b], p, take) {
      if (early(a) !== early(b)) return { win: early(a) ? 1 : 0, why: 'early' };
      if (early(a)) return { again: 'early' };
      if (!timed(a) && !timed(b)) return { win: null };
      if (!timed(a) || !timed(b)) return { win: timed(a) ? 0 : 1 };
      if (Math.abs(a.ms - b.ms) < SAME_MS && take < MAX_TAKES) return { again: 'tie' };
      return { win: lower(a.ms, b.ms) };
    },
  },
  cronometro: {
    setup: () => ({ targetMs: TARGET_MS, hideMs: 2000 }),
    time: () => COUNTDOWN_MS + 20000,
    judge([a, b], p) {
      if (!timed(a) && !timed(b)) return { win: null };
      if (!timed(a) || !timed(b)) return { win: timed(a) ? 0 : 1 };
      // Sullo schermo si vedono i centesimi: a pari centesimi si rifà.
      const off = (r) => Math.abs(Math.round(r.ms / 10) - p.targetMs / 10);
      return off(a) === off(b) ? { again: 'tie' } : { win: lower(off(a), off(b)) };
    },
  },
  sequenza: {
    setup(level) {
      const seq = [];
      while (seq.length < LENGTHS[level]) seq.push(random(4));
      return { seq, stepMs: 620 - level * 70 };
    },
    time: (p) => COUNTDOWN_MS + p.seq.length * (p.stepMs + 1600) + 6000,
    judge([a, b], p, take, level) {
      const [x, y] = [rightTaps(a, p.seq), rightTaps(b, p.seq)];
      if (x !== y) return { win: x > y ? 0 : 1 };
      if (x < p.seq.length) return x || y || timed(a) || timed(b) ? { again: 'tie' } : { win: null };
      return level + 1 < LENGTHS.length ? { again: 'longer' } : { win: lower(a.ms, b.ms) };
    },
  },
  colore: {
    setup() {
      const cards = [];
      while (cards.length < CARDS) {
        const ink = random(4);
        const word = random(4);
        if (word !== ink && (!cards.length || cards[cards.length - 1].ink !== ink)) cards.push({ word, ink });
      }
      return { cards, penaltyMs: CARD_PENALTY_MS };
    },
    time: () => COUNTDOWN_MS + 45000,
    judge([a, b], p) {
      const total = (r) => (timed(r) ? r.ms + CARD_PENALTY_MS * cardErrors(r, p.cards) : Infinity);
      if (!timed(a) && !timed(b)) return { win: null };
      return total(a) === total(b) ? { again: 'tie' } : { win: lower(total(a), total(b)) };
    },
  },
};

// Quello che arriva da un telefono, ridotto a ciò che serve: un numero di millisecondi e dei tocchi.
function cleanResult(raw = {}) {
  const ms = Number(raw.ms);
  return {
    ms: raw.ms !== null && raw.ms !== undefined && Number.isFinite(ms) && ms >= 0 && ms < 120000 ? Math.round(ms) : null,
    early: raw.early === true,
    taps: Array.isArray(raw.taps) ? raw.taps.slice(0, 20).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 4) : [],
  };
}

const DuelPhase = {
  applyDuelSettings(settings) {
    this.duelLife = LIVES.includes(Number(settings.duelLife)) ? Number(settings.duelLife) : 100;
  },

  // In più di due: chi ha vinto l'ultimo resta, e lo sfida chi ha duellato di meno.
  pickDuelists() {
    const here = shuffled(this.playerList.filter((p) => this.isPlaying(p)).map((p) => p.id));
    if (here.length <= 2) return here;
    const times = (id) => this.duelTimes.get(id) || 0;
    const queue = here.filter((id) => id !== this.duelKing).sort((a, b) => times(a) - times(b));
    return here.includes(this.duelKing) ? [this.duelKing, queue[0]] : queue.slice(0, 2);
  },

  duelOther(id) {
    return this.duel.ids.find((x) => x !== id);
  },

  // I due che ci sono davvero. Se ne resta uno solo, e la partita non è in pausa ad aspettare
  // l'altro, il duello è finito lì.
  duelHere() {
    return this.duel.ids.filter((id) => this.isPlaying(this.players.get(id)));
  },

  duelSide(id) {
    return this.duel.sides.get(id);
  },

  // ---- Quello che vede ognuno --------------------------------------------------------
  duelStateFor(id) {
    const d = this.duel;
    if (!d) return null;
    const state = {
      phase: d.phase, // 'pick' | 'question' | 'hit' | 'brief' | 'play' | 'again' | 'prize'
      round: d.round,
      maxLife: this.duelLife,
      late: d.round >= LATE_ROUND,
      sides: d.ids.map((x) => {
        const s = this.duelSide(x);
        return { id: x, nickname: this.nicknameOf(x), life: s.life, shield: s.shield, double: s.double, sabotages: s.sabotages };
      }),
      pickerId: d.pickerId,
    };
    if (d.phase === 'pick') {
      state.pickKind = d.options ? 'questions' : 'topics';
      state.topics = d.topics;
      if (d.options && id === d.pickerId) state.options = d.options.map(({ text, category, difficulty }) => ({ text, category, difficulty }));
    }
    if (d.phase === 'question' || d.phase === 'hit') {
      const q = d.question;
      const blind = d.phase === 'question' && d.sabotage && d.sabotage.type === 'nascondi' && d.sabotage.on === id;
      const mine = this.currentAnswers.get(id);
      state.question = { text: q.text, category: q.category, difficulty: q.difficulty, answers: q.answers.map((a, i) => (blind && i === d.sabotage.hidden ? null : a)) };
      state.sabotage = d.sabotage && { type: d.sabotage.type, on: d.sabotage.on };
      state.fullMs = d.fullMs;
      state.yourAnswer = mine ? mine.answerIndex : null;
      state.yourPass = Boolean(mine && mine.passed);
      state.answeredIds = [...this.currentAnswers.keys()];
    }
    if (d.phase === 'hit') state.outcome = d.outcome;
    if (d.game) {
      const g = d.game;
      state.game = { name: g.name, prize: g.prize, take: g.take, understoodIds: [...g.understood] };
      if (d.phase === 'play') Object.assign(state.game, { setup: g.setup, countdownMs: COUNTDOWN_MS, doneIds: [...g.results.keys()] });
      if (d.phase === 'again' || d.phase === 'prize') Object.assign(state.game, { shown: g.shown, winnerId: g.winnerId || null, why: g.why || null });
    }
    return state;
  },

  broadcastDuel(io, duration = null) {
    for (const p of this.playerList) {
      if (!p.gone && !p.leftMatch) io.to(p.id).emit('duel:state', { ...this.duelStateFor(p.id), timeLimitMs: duration });
    }
    this.rememberStep('duel:state', { timeLimitMs: duration }, duration); // il resto, chi rientra, se lo fa dare adesso
    this.progressChanged();
  },

  // Piccole notizie mentre si aspetta: chi ha già risposto, capito o finito. Mai che cosa.
  duelStatus(io, ids) {
    io.to(this.code).emit('duel:status', { ids: [...ids] });
  },

  // ---- Mosse ------------------------------------------------------------------------------
  duelPick(id, { choice, sabotage } = {}, cb) {
    const d = this.duel;
    if (!d || d.phase !== 'pick' || d.pickerId !== id || d.picked) return cb && cb({ error: 'Adesso non tocca a te scegliere' });
    const list = d.options || d.topics;
    const index = Number(choice);
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return cb && cb({ error: 'Scelta non valida' });
    if (sabotage && !this.duelSide(id).sabotages.includes(sabotage)) return cb && cb({ error: 'Questo sabotaggio lo hai già usato' });
    d.picked = { index, sabotage: sabotage || null };
    cb && cb({ ok: true });
    if (this._duelWatcher) this._duelWatcher();
  },

  // `ms`: quanto ci ha messo secondo il suo telefono. Lo si crede finché è compatibile con quello che
  // vede il server, che in più conta solo il viaggio dei messaggi.
  duelAnswer(id, { answerIndex, ms } = {}, cb) {
    const d = this.duel;
    if (!d || d.phase !== 'question' || !d.ids.includes(id) || this.currentAnswers.has(id)) return cb && cb({ error: 'Tempo scaduto' });
    const passed = answerIndex === null || answerIndex === undefined;
    if (!passed && !(Number.isInteger(answerIndex) && answerIndex >= 0 && answerIndex < d.question.answers.length)) return cb && cb({ error: 'Risposta non valida' });
    const seen = Math.max(0, Date.now() - this.questionStartTs);
    const own = Number(ms);
    const elapsedMs = Number.isFinite(own) && ms !== null ? Math.round(Math.min(seen, Math.max(own, seen - 1500, 0))) : seen;
    this.currentAnswers.set(id, { answerIndex: passed ? null : answerIndex, elapsedMs, passed });
    cb && cb({ ok: true });
    if (this._duelWatcher) this._duelWatcher();
  },

  duelUnderstood(id) {
    const d = this.duel;
    if (!d || d.phase !== 'brief' || !d.ids.includes(id)) return;
    d.game.understood.add(id);
    if (this._duelWatcher) this._duelWatcher();
  },

  duelResult(id, raw = {}) {
    const d = this.duel;
    if (!d || d.phase !== 'play' || !d.ids.includes(id) || Number(raw.take) !== d.game.take || d.game.results.has(id)) return;
    d.game.results.set(id, cleanResult(raw));
    if (this._duelWatcher) this._duelWatcher();
  },

  // Aspetta i due finché `done` non è contento, e intanto dice alla stanza chi ha già fatto.
  duelWait(io, doneIds, isDone, ms) {
    let shown = '';
    return waitForInputs(this, '_duelWatcher', () => {
      const ids = [...doneIds()];
      if (ids.join() !== shown) this.duelStatus(io, ids);
      shown = ids.join();
      return isDone();
    }, ms);
  },

  // ---- Le domande ------------------------------------------------------------------------------
  // Quattro argomenti tra quelli scelti per la partita, partendo da chi è stato proposto di meno.
  duelTopics(n = 4) {
    const { offered } = this.duel;
    const niche = questionBank.getNicheCategories();
    const known = questionBank.getCategories();
    const pool = this.categories.length ? this.categories.filter((c) => known.includes(c)) : known.filter((c) => !niche.includes(c));
    const times = (c) => offered.get(c) || 0;
    const topics = shuffled(pool.length ? pool : known).sort((a, b) => times(a) - times(b)).slice(0, n);
    topics.forEach((c) => offered.set(c, times(c) + 1));
    return shuffled(topics);
  },

  duelQuestion(io, category) {
    const question = questionBank.pickQuestion({ difficulty: this.difficulty, category: [category], memory: this.memory });
    if (question) this.markSeen(io, [question.id]);
    return question;
  },

  // Chi ha vinto "scegli tra tre domande" sceglie lui, anche se toccava all'altro.
  async runDuelPick(io) {
    const d = this.duel;
    const lucky = d.ids.find((id) => this.duelSide(id).choose);
    d.pickerId = lucky || d.nextPicker;
    d.nextPicker = this.duelOther(d.pickerId);
    d.options = null;
    d.topics = [];
    d.picked = null;
    d.sabotage = null;
    if (lucky) {
      this.duelSide(lucky).choose = false;
      const topics = this.duelTopics(3);
      while (topics.length < 3) topics.push(topics[0]);
      d.options = topics.map((c) => this.duelQuestion(io, c)).filter(Boolean); // le ha lette: non tornano più
    } else {
      d.topics = this.duelTopics();
    }
    const list = d.options || d.topics;
    const armed = this.duelSide(d.pickerId).sabotages.length > 0;
    if (list.length > 1 || armed) {
      d.phase = 'pick';
      const time = T(this, d.options ? 'pick3' : 'pick');
      this.broadcastDuel(io, time);
      await this.duelWait(io, () => [], () => Boolean(d.picked) || !this.isPlaying(this.players.get(d.pickerId)), time);
    }
    const pick = d.picked || { index: random(list.length), sabotage: null };
    d.question = d.options ? d.options[pick.index] : this.duelQuestion(io, d.topics[pick.index]);
    if (pick.sabotage) {
      const side = this.duelSide(d.pickerId);
      side.sabotages.splice(side.sabotages.indexOf(pick.sabotage), 1);
      d.sabotage = { type: pick.sabotage, on: this.duelOther(d.pickerId), hidden: random(4) };
    }
  },

  async runDuelQuestion(io) {
    const d = this.duel;
    const q = d.question;
    d.phase = 'question';
    d.fullMs = T(this, 'answer') || this.answerMs;
    this.currentQuestion = q;
    this.currentAnswers = new Map();
    this.questionStartTs = Date.now();
    if (d.sabotage) this.hostSays(io, 'duelSabotage', { name: this.nicknameOf(d.sabotage.on) });
    else this.hostSays(io, 'questionIntro', {}, q.category);
    this.broadcastDuel(io, d.fullMs);

    // Col tempo dimezzato, a metà il suo turno finisce.
    const half = d.sabotage && d.sabotage.type === 'tempo' ? this.clock.after(d.fullMs / 2, () => {
      if (this.currentAnswers.has(d.sabotage.on)) return;
      this.currentAnswers.set(d.sabotage.on, { answerIndex: null, elapsedMs: d.fullMs / 2, passed: false });
      if (this._duelWatcher) this._duelWatcher();
    }, { deadline: true }) : null;
    await this.duelWait(io, () => this.currentAnswers.keys(), () => this.duelHere().every((id) => this.currentAnswers.has(id)), d.fullMs);
    if (half) this.clock.cancel(half);
  },

  // Chi fa peggio perde vita. Se la sapevano tutti e due decide la velocità; se non la sapeva nessuno, niente.
  resolveDuelRound() {
    const d = this.duel;
    const late = d.round >= LATE_ROUND;
    const results = d.ids.map((id) => {
      const a = this.currentAnswers.get(id);
      return { id, answerIndex: a ? a.answerIndex : null, passed: Boolean(a && a.passed), ms: a ? a.elapsedMs : null, correct: Boolean(a) && a.answerIndex === d.question.correctIndex };
    });
    for (const r of results) {
      this.recordAnswer(this.players.get(r.id), this.currentAnswers.get(r.id), r.correct, 0);
      if (!r.passed) this.wrongInARow.set(r.id, r.correct ? 0 : (this.wrongInARow.get(r.id) || 0) + 1);
    }
    const [a, b] = results;
    let hit = null;
    if (a.correct !== b.correct) hit = { on: a.correct ? b.id : a.id, amount: late ? LATE_HIT : HIT, why: 'wrong' };
    else if (a.correct && a.ms !== b.ms) hit = { on: a.ms > b.ms ? a.id : b.id, amount: late ? LATE_SLOW : SLOW, why: 'slow' };
    if (hit) {
      const target = this.duelSide(hit.on);
      const author = this.duelSide(this.duelOther(hit.on));
      if (author.double) { hit.amount *= 2; hit.doubled = true; author.double = false; }
      if (target.shield) { hit.amount = 0; hit.blocked = true; target.shield = false; }
      hit.amount = Math.min(target.life, hit.amount);
      target.life -= hit.amount;
      author.dealt += hit.amount;
      const player = this.players.get(this.duelOther(hit.on));
      if (player) player.score = author.dealt;
      hit.left = target.life;
    }
    d.outcome = { correctIndex: d.question.correctIndex, results, hit, ko: Boolean(hit && !hit.left) };
    return d.outcome;
  },

  // Una battuta sul colpo, e a volte una seconda su chi è messo male.
  commentDuelRound({ results, hit, ko }) {
    const d = this.duel;
    const { category } = d.question;
    if (ko) return [this.hostLine('duelKo', { name: this.nicknameOf(hit.on) })];
    if (!hit) {
      const right = results.some((r) => r.correct);
      return right ? [] : [this.hostLine(results.every((r) => r.passed) ? 'everyoneDontKnow' : 'everyoneWrong', {}, category)];
    }
    const name = this.nicknameOf(hit.on);
    if (hit.blocked) return [this.hostLine('duelShield', { name })];
    const out = [];
    if (hit.why === 'slow') {
      this.roasted.set(hit.on, (this.roasted.get(hit.on) || 0) + 1);
      out.push(this.hostLine('duelSlow', { name }));
    } else {
      const wrong = results.filter((r) => !r.correct && r.answerIndex !== null).map((r) => r.id);
      const roast = this.buildWrongRoast(d.question, wrong, wrong.length ? [] : [hit.on]);
      out.push(roast && roast.line);
    }
    if (hit.left <= this.duelLife * 0.3 && !d.warned.has(hit.on)) {
      d.warned.add(hit.on);
      out.push(this.hostLine('duelLow', { name }));
    }
    return out;
  },

  // ---- I minigiochi -----------------------------------------------------------------------------------
  // Dal mazzo, rimescolato quando finisce: mai lo stesso due volte di fila.
  drawFrom(deckName, all, usable = () => true) {
    const d = this.duel;
    let deck = d[deckName].filter(usable);
    if (!deck.length) {
      d[deckName] = shuffled(all);
      deck = d[deckName].filter(usable);
      if (deck.length > 1 && deck[0] === d[`${deckName}Last`]) deck.push(deck.shift());
    }
    const [card] = deck;
    d[deckName] = d[deckName].filter((x) => x !== card);
    d[`${deckName}Last`] = card;
    return card;
  },

  drawPrize() {
    const sides = [...this.duel.sides.values()];
    return this.drawFrom('prizes', PRIZES, (p) => {
      if (p === 'vita') return sides.some((s) => s.life < this.duelLife);
      if (p === 'scudo') return !sides.some((s) => s.shield);
      if (p === 'doppio') return !sides.some((s) => s.double);
      return true;
    });
  },

  givePrize(id, prize) {
    const side = this.duelSide(id);
    if (prize === 'scelta') side.choose = true;
    if (prize === 'doppio') side.double = true;
    if (prize === 'scudo') side.shield = true;
    if (prize === 'vita') side.life = Math.min(this.duelLife, side.life + HEAL);
    if (prize === 'sabotaggio') {
      const missing = SABOTAGES.filter((s) => !side.sabotages.includes(s));
      side.sabotages.push(missing.length ? missing[random(missing.length)] : SABOTAGES[random(SABOTAGES.length)]);
    }
  },

  async runDuelGame(io) {
    const d = this.duel;
    const name = this.drawFrom('games', Object.keys(GAMES));
    const g = { name, prize: this.drawPrize(), take: 0, level: 0, understood: new Set(), results: new Map(), setup: null, shown: null };
    d.game = g;
    d.phase = 'brief';
    this.broadcastDuel(io);
    this.hostSays(io, 'duelGame');
    await this.duelWait(io, () => g.understood, () => this.duelHere().every((id) => g.understood.has(id)), T(this, 'brief'));

    const rules = GAMES[name];
    let verdict = { win: null };
    while (this.duelHere().length === 2) {
      g.take += 1;
      g.results = new Map();
      g.setup = rules.setup(g.level);
      d.phase = 'play';
      const time = T(this, 'play') || rules.time(g.setup);
      this.broadcastDuel(io);
      const got = () => d.ids.map((id) => g.results.get(id));
      await this.duelWait(io, () => g.results.keys(), () => this.duelHere().every((id) => g.results.has(id)) || Boolean(rules.over && rules.over(got())), time);
      verdict = rules.judge(got(), g.setup, g.take, g.level);
      g.shown = d.ids.map((id) => {
        const r = g.results.get(id) || null;
        const extra = {};
        if (name === 'riflessi') extra.early = early(r);
        if (name === 'sequenza') Object.assign(extra, { right: rightTaps(r, g.setup.seq), of: g.setup.seq.length });
        if (name === 'colore' && timed(r)) extra.errors = cardErrors(r, g.setup.cards);
        return { id, ms: r ? r.ms : null, ...extra };
      });
      if (!verdict.again || (g.take >= MAX_TAKES && verdict.again !== 'longer')) break;
      g.why = verdict.again;
      if (verdict.again === 'longer') g.level += 1;
      d.phase = 'again';
      this.broadcastDuel(io);
      await this.clock.wait(T(this, 'again'));
    }

    if (this.duelHere().length < 2) return;
    const winnerId = verdict.win === 0 || verdict.win === 1 ? d.ids[verdict.win] : null;
    Object.assign(g, { winnerId, why: verdict.why || null });
    if (winnerId) this.givePrize(winnerId, g.prize);
    d.phase = 'prize';
    this.broadcastDuel(io);
    this.openReady(io);
    const loser = winnerId && this.duelOther(winnerId);
    if (!winnerId) this.hostSays(io, 'duelGameNobody');
    else if (g.why === 'early') this.hostSays(io, 'duelEarly', { name: this.nicknameOf(loser) });
    else if (Math.random() < 0.5) this.hostSays(io, 'duelGameLost', { name: this.nicknameOf(loser) });
    else this.hostSays(io, 'duelGameWon', { name: this.nicknameOf(winnerId) });
    await this.waitForReady(io, T(this, 'ready'));
    d.game = null;
  },

  // ---- Svolgimento ---------------------------------------------------------------------------------------
  async runDuelMode(io) {
    this.state = 'duel';
    this.clearResume();
    const ids = this.pickDuelists();
    this.activeCompetitorIds = new Set(ids);
    if (ids.length < 2) { await this.finish(io, ids); return; }
    ids.forEach((id) => this.duelTimes.set(id, (this.duelTimes.get(id) || 0) + 1));
    this.duel = {
      ids,
      sides: new Map(ids.map((id) => [id, { life: this.duelLife, dealt: 0, shield: false, double: false, choose: false, sabotages: [...SABOTAGES] }])),
      phase: 'intro', round: 0, pickerId: null, nextPicker: ids[random(2)],
      offered: new Map(), topics: [], options: null, picked: null, question: null, sabotage: null, outcome: null,
      games: [], prizes: [], game: null, warned: new Set(),
    };
    const d = this.duel;
    this.hostSays(io, 'duelStart');
    await this.clock.wait(T(this, 'intro'));

    while (d.round < MAX_ROUNDS && this.duelHere().length === 2) {
      d.round += 1;
      this.setStage({ kind: 'duel', round: d.round });
      await this.runDuelPick(io);
      if (this.duelHere().length < 2 || !d.question) break;
      await this.runDuelQuestion(io);
      if (this.duelHere().length < 2) break;

      const outcome = this.resolveDuelRound();
      d.phase = 'hit';
      this.broadcastDuel(io);
      if (!outcome.ko) this.openReady(io);
      await this.emitHostMessages(io, this.commentDuelRound(outcome));
      if (outcome.ko) { await this.clock.wait(T(this, 'ko')); break; }
      await this.waitForReady(io, T(this, 'ready'));
      if (d.round % GAME_EVERY === 0 && this.duelHere().length === 2) await this.runDuelGame(io);
    }
    await this.finishDuel(io);
  },

  async finishDuel(io) {
    const d = this.duel;
    const here = this.duelHere();
    const life = (id) => d.sides.get(id).life;
    // Chi se n'è andato per sempre ha perso, qualunque vita avesse.
    const order = [...d.ids].sort((a, b) => Number(here.includes(b)) - Number(here.includes(a)) || life(b) - life(a));
    const [winner, loser] = order;
    const tie = here.length !== 1 && life(winner) === life(loser);
    this.duelKing = tie ? null : winner;
    this.duel = null;
    const questions = d.round === 1 ? 'una domanda' : `${d.round} domande`;
    await this.finish(io, order, {
      tieKey: (id) => (tie ? 'pari' : id),
      bonus: (id) => d.sides.get(id).dealt * SESSION_PER_DAMAGE,
      note: tie
        ? `Pari dopo ${questions}. I punti sono la vita tolta all'altro.`
        : here.length === 1
          ? `${this.nicknameOf(loser)} ha lasciato il duello.`
          : `Ancora in piedi con ${life(winner)} di vita su ${this.duelLife}, dopo ${questions}. I punti sono la vita tolta all'altro.`,
    });
  },
};

module.exports = { DuelPhase, GAMES, SABOTAGES, PRIZES, LENGTHS, cleanResult, HIT, SLOW, LATE_HIT, LATE_SLOW, LATE_ROUND, HEAL };
