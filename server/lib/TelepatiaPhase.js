// La modalità Telepatia. Escono due parole a caso; chi è in coppia scrive, di nascosto e nello
// stesso momento, la parola che secondo lui le unisce. Se le due parole scritte sono diverse
// diventano loro le parole da unire, e si riprova; appena sono uguali la manche è vinta, e vale
// tanto di più quanti meno tentativi ci sono voluti.
//
// In due si gioca insieme. In quattro o più ci sono più coppie, che partono dalle stesse due parole
// e cambiano a ogni manche: i punti sono di ciascuno. In numero dispari c'è un terzetto, dove
// bastano due parole uguali, ma il punto lo prende solo chi le ha scritte.
//
// Funzioni innestate sul prototipo di GameRoom: `this` è la stanza.
//
// REGOLA DI SICUREZZA: finché si scrive, le parole non passano mai per un evento di stanza. La sua,
// chi ricarica la pagina, la riceve da solo (`telepatia:draft`).

const { keyFor } = require('./SessionMemory');
const { normalize, validateSubmission } = require('./ImpostorGame');
const { waitForInputs } = require('./ImpostorPhase');
const { themes: THEMES } = require('../data/telepatiawords.json');

const WORDS = Object.entries(THEMES).flatMap(([theme, list]) => list.map((word) => ({ word, theme })));
const MAX_TRIES = 8;
const SECONDS = [20, 30, 45];
const MANCHES = [3, 5, 8];
const SESSION_PER_POINT = 20; // punti serata per ogni punto fatto

// Una stanza può sovrascriverli con `room.telepatiaTimings`: serve ai test.
const TIMINGS = {
  intro: 2600,
  reveal: 3400, // le parole appena scoperte, prima di riprovare
  result: 45000, // l'esito della manche resta finché non sono pronti tutti
  comeback: 60000, // per rientrare, se da soli non si può andare avanti
};
const T = (room, key) => (room.telepatiaTimings && Number.isFinite(room.telepatiaTimings[key]) ? room.telepatiaTimings[key] : TIMINGS[key]);

const wordKey = (w) => keyFor('te', normalize(w.word || w));
const oneOf = (list, value, fallback) => (list.includes(Number(value)) ? Number(value) : fallback);
const pointsFor = (tryNo) => MAX_TRIES + 1 - tryNo;

// Coppie che sembrano singolare e plurale e invece non c'entrano niente.
const FALSE_PLURALS = new Set(['pesca pesce', 'sala sale', 'fama fame', 'pena pene', 'sola sole', 'botta botte', 'corta corte', 'monta monte', 'menta mente', 'parta parte', 'conta conte', 'tesa tese', 'aria arie']);

// E i plurali che non seguono nessuna regola.
const ODD_PLURALS = new Set(['uova uovo', 'dita dito', 'braccia braccio', 'ossa osso', 'labbra labbro', 'ciglia ciglio', 'lenzuola lenzuolo', 'ginocchia ginocchio', 'uomini uomo', 'urla urlo', 'mura muro', 'risa riso']);

// "Gatto" e "Gatti" sono la stessa parola, "porta" e "porto" no.
function sameIdea(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [p, q] = [x, y].sort();
  if (FALSE_PLURALS.has(`${p} ${q}`)) return false;
  if (ODD_PLURALS.has(`${p} ${q}`)) return true;
  const forms = (w) => {
    if (/[cg]o$/.test(w)) return [w.slice(0, -1) + 'hi', w.slice(0, -1) + 'i'];
    if (/[cg]a$/.test(w)) return [w.slice(0, -1) + 'he'];
    if (/[cg]ia$/.test(w)) return [w.slice(0, -2) + 'e', w.slice(0, -1) + 'e'];
    if (/io$/.test(w)) return [w.slice(0, -1)];
    if (/o$/.test(w)) return [w.slice(0, -1) + 'i'];
    if (/a$/.test(w)) return [w.slice(0, -1) + 'e', ...(/(ist|pirat|problem|poet)a$/.test(w) ? [w.slice(0, -1) + 'i'] : [])];
    if (/e$/.test(w)) return [w.slice(0, -1) + 'i'];
    return [];
  };
  return x.length >= 3 && y.length >= 3 && (forms(x).includes(y) || forms(y).includes(x));
}

// Le coppie di una manche: tra tanti rimescolamenti a caso, quello che fa giocare insieme chi lo ha
// fatto di meno. In numero dispari l'ultimo gruppo è di tre, e il terzetto non tocca sempre agli stessi.
function makeGroups(ids, together, trios) {
  const pair = (a, b) => [a, b].sort().join('|');
  let best = null;
  for (let n = 0; n < 300; n++) {
    const mixed = [...ids];
    for (let i = mixed.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
    }
    const groups = [];
    while (mixed.length >= 2) groups.push(mixed.splice(0, mixed.length === 3 ? 3 : 2));
    let cost = 0;
    for (const g of groups) {
      for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) cost += (together.get(pair(g[i], g[j])) || 0) ** 2;
      if (g.length === 3) cost += 100 * g.reduce((s, id) => s + (trios.get(id) || 0), 0);
    }
    if (!best || cost < best.cost) best = { cost, groups };
    if (!cost) break;
  }
  if (!best) return [];
  for (const g of best.groups) {
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) together.set(pair(g[i], g[j]), (together.get(pair(g[i], g[j])) || 0) + 1);
    if (g.length === 3) g.forEach((id) => trios.set(id, (trios.get(id) || 0) + 1));
  }
  return best.groups;
}

// Chi ha scritto la stessa parola di qualcun altro: [{ id, word }], vuoto se nessuno.
function matching(entries) {
  let best = [];
  for (const e of entries) {
    const same = entries.filter((x) => x.word && e.word && sameIdea(x.word, e.word));
    if (same.length > best.length) best = same;
  }
  return best.length >= 2 ? best : [];
}

const listNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : names[0] || '');

const TelepatiaPhase = {
  applyTelepatiaSettings(settings) {
    // TELEPATIA_SECONDS serve solo alla prova nel browser.
    this.telepatiaSeconds = Number(process.env.TELEPATIA_SECONDS) || oneOf(SECONDS, settings.telepatiaSeconds, 30);
    this.telepatiaManches = oneOf(MANCHES, settings.telepatiaManches, 5);
  },

  telepatiaPlayers() {
    return this.playerList.filter((p) => this.isPlaying(p)).map((p) => p.id);
  },

  // Quelli di un gruppo che ci sono davvero.
  groupHere(group) {
    return group.members.filter((id) => this.isPlaying(this.players.get(id)));
  },

  // I gruppi che stanno ancora cercando, e in cui qualcuno ha con chi trovarsi.
  liveGroups() {
    return this.telepatia.groups.filter((g) => !g.solvedAt && this.groupHere(g).length >= 2);
  },

  // ---- Quello che si vede ------------------------------------------------------
  telepatiaState() {
    const t = this.telepatia;
    if (!t) return null;
    return {
      phase: t.phase, // 'intro' | 'write' | 'reveal' | 'result'
      manche: t.manche,
      total: t.total,
      tryNo: t.tryNo,
      maxTries: MAX_TRIES,
      worth: pointsFor(Math.max(1, t.tryNo)),
      start: t.start,
      groups: t.groups.map((g) => ({
        members: g.members.map((id) => ({ id, nickname: this.nicknameOf(id), playing: this.isPlaying(this.players.get(id)) })),
        words: g.words,
        tries: g.tries,
        solvedAt: g.solvedAt,
        winners: g.winners,
        word: g.word,
        points: g.solvedAt ? pointsFor(g.solvedAt) : 0,
      })),
      ...this.telepatiaStatus(),
      scoreboard: this.scoreboard(),
    };
  },

  // Chi è pronto e chi si aspetta. Mai le parole.
  telepatiaStatus() {
    const t = this.telepatia;
    if (!t || !t.drafts) return { readyIds: [], waitingIds: [] };
    const ready = (id) => Boolean(t.drafts.get(id)?.ready);
    const writers = this.liveGroups().flatMap((g) => this.groupHere(g));
    return { readyIds: writers.filter(ready), waitingIds: writers.filter((id) => !ready(id)) };
  },

  broadcastTelepatia(io, duration = null) {
    const payload = { ...this.telepatiaState(), timeLimitMs: duration };
    io.to(this.code).emit('telepatia:state', payload);
    this.rememberStep('telepatia:state', payload, duration);
    this.progressChanged();
  },

  emitTelepatiaDraft(io, id) {
    const draft = this.telepatia && this.telepatia.drafts && this.telepatia.drafts.get(id);
    if (draft) io.to(id).emit('telepatia:draft', draft);
  },

  // ---- Mosse ----------------------------------------------------------------------
  submitTelepatiaWord(id, word, cb) {
    const t = this.telepatia;
    if (!t || !t.drafts) return cb && cb({ error: 'Le parole sono già state scoperte' });
    const group = this.liveGroups().find((g) => g.members.includes(id));
    if (!group) return cb && cb({ error: 'Adesso non tocca a te' });
    const check = validateSubmission(word, { secretWord: null });
    if (check.error) return cb && cb({ error: check.error });
    // Una parola già sugli schermi non vale: sarebbe troppo facile ritrovarsi su quella.
    if (t.used.some((w) => sameIdea(w, check.word))) return cb && cb({ error: 'Questa è già uscita: trovane un\'altra' });
    if (t.found.some((w) => sameIdea(w, check.word))) return cb && cb({ error: 'Con questa avete già vinto una manche: trovane un\'altra' });
    t.drafts.set(id, { word: check.word, ready: true });
    cb && cb({ ok: true, word: check.word });
    if (this._telepatiaWatcher) this._telepatiaWatcher();
  },

  // Ci ripensa: non è più pronto, ma se scade il tempo vale quella che aveva scritto.
  editTelepatiaWord(id, cb) {
    const draft = this.telepatia && this.telepatia.drafts && this.telepatia.drafts.get(id);
    if (!draft) return cb && cb({ error: 'Le parole sono già state scoperte' });
    draft.ready = false;
    cb && cb({ ok: true, word: draft.word });
    if (this._telepatiaWatcher) this._telepatiaWatcher();
  },

  // ---- Svolgimento --------------------------------------------------------------------
  // Due parole mai uscite nella serata, e di argomenti diversi: unirle dev'essere un salto.
  pickTelepatiaWords(io) {
    const first = this.memory.pick(WORDS, { key: wordKey });
    this.markSeen(io, [wordKey(first)]);
    const second = this.memory.pick(WORDS.filter((w) => w.theme !== first.theme), { key: wordKey });
    this.markSeen(io, [wordKey(second)]);
    return [first.word, second.word];
  },

  async runTelepatiaManche(io, manche, total) {
    const t = this.telepatia;
    const start = this.pickTelepatiaWords(io);
    Object.assign(t, {
      manche,
      total,
      start,
      tryNo: 1,
      phase: 'write',
      drafts: null,
      used: [...start],
      groups: makeGroups(this.telepatiaPlayers(), t.together, t.trios).map((members) => ({ members, words: start, tries: [], solvedAt: null, winners: [], word: null })),
    });
    this.setStage({ kind: 'telepatia', manche, total });

    for (let tryNo = 1; tryNo <= MAX_TRIES; tryNo++) {
      if (!(await this.telepatiaCanTry(io))) break;
      t.tryNo = tryNo;
      await this.runTelepatiaTry(io);
      if (t.groups.every((g) => g.solvedAt)) break;
    }

    t.phase = 'result';
    for (const g of t.groups) {
      t.played += 1;
      if (g.solvedAt) { t.solved += 1; t.tries += g.solvedAt; }
      for (const id of g.winners) {
        const p = this.players.get(id);
        if (p) p.score += pointsFor(g.solvedAt);
      }
      if (g.solvedAt && (!t.best || g.solvedAt < t.best.tries)) t.best = { tries: g.solvedAt, names: listNames(g.winners.map((id) => this.nicknameOf(id))) };
    }
    this.broadcastTelepatia(io);
    this.openReady(io);
    if (t.groups.length && !t.groups.some((g) => g.solvedAt)) this.hostSays(io, 'telepatiaFail');
  },

  async runTelepatiaTry(io) {
    const t = this.telepatia;
    const live = this.liveGroups();
    t.phase = 'write';
    t.drafts = new Map();
    const time = T(this, 'write') || this.telepatiaSeconds * 1000;
    this.broadcastTelepatia(io, time);
    let shown = JSON.stringify(this.telepatiaStatus());
    await waitForInputs(this, '_telepatiaWatcher', () => {
      const status = this.telepatiaStatus();
      const now = JSON.stringify(status);
      if (now !== shown) io.to(this.code).emit('telepatia:status', status);
      shown = now;
      return !status.waitingIds.length;
    }, time);

    const { drafts } = t;
    t.drafts = null;
    const silent = [];
    const missed = [];
    const solved = [];
    for (const g of live) {
      const entries = g.members.map((id) => ({ id, word: drafts.get(id)?.word || null }));
      g.tries.push(entries);
      t.used.push(...entries.map((e) => e.word).filter(Boolean));
      const same = matching(entries);
      if (same.length) {
        Object.assign(g, { solvedAt: t.tryNo, winners: same.map((e) => e.id), word: same[0].word });
        t.found.push(g.word);
        solved.push(g);
        continue;
      }
      // Da unire, adesso, sono le parole nuove. Se qualcuno non ha scritto ne resta una vecchia.
      const written = entries.filter((e) => e.word);
      const news = written.map((e) => e.word);
      if (entries.length === 2) g.words = entries.map((e, i) => e.word || g.words[i]); // al posto di chi taceva resta la sua di prima
      else g.words = news.length >= 2 ? news : [...news, ...g.words].slice(0, 2);
      silent.push(...entries.filter((e) => !e.word && this.isPlaying(this.players.get(e.id))).map((e) => e.id));
      missed.push(...written);
    }
    t.phase = 'reveal';
    this.broadcastTelepatia(io);
    this.commentTelepatia(io, { solved, silent, missed });
    await this.clock.wait(T(this, 'reveal'));
  },

  // Una battuta sola a tentativo, sulla cosa più notevole: qualcuno si è trovato, qualcuno dormiva,
  // oppure cosa c'entrava quella parola.
  commentTelepatia(io, { solved, silent, missed }) {
    const t = this.telepatia;
    if (solved.length) {
      const key = t.tryNo <= 2 ? 'telepatiaInstant' : t.tryNo <= 5 ? 'telepatiaFound' : 'telepatiaLate';
      return this.hostSays(io, key, { names: listNames(solved[0].winners.map((id) => this.nicknameOf(id))) });
    }
    if (silent.length) {
      const victim = this.nextVictim(silent);
      if (victim && this.hostSays(io, 'telepatiaSilent', { name: victim.nickname })) return null;
    }
    if (t.tryNo >= MAX_TRIES || !missed.length || Math.random() < 0.2) return null;
    const victim = this.nextVictim(missed.map((e) => e.id));
    return victim && this.hostSays(io, 'telepatiaMiss', { name: victim.nickname, word: missed.find((e) => e.id === victim.id).word });
  },

  // Qualcuno ha ancora con chi trovarsi? Se manca solo chi può tornare, lo si aspetta un po'.
  async telepatiaCanTry(io) {
    if (this.liveGroups().length) return true;
    const t = this.telepatia;
    const lonely = () => t.groups.some((g) => !g.solvedAt && g.members.some((id) => { const p = this.players.get(id); return p && !p.gone && !this.isPlaying(p) && !this.goOnWithout.has(id); }));
    if (!lonely()) return false;
    this.hostTells(io, 'telepatiaWaiting', {}, 'Da soli non c\'è nessuno con cui trovarsi. Chi è fuori rientri, o qui si chiude!');
    await waitForInputs(this, '_telepatiaWatcher', () => this.liveGroups().length > 0 || !lonely(), T(this, 'comeback'));
    return this.liveGroups().length > 0;
  },

  async runTelepatiaMode(io) {
    this.state = 'telepatia';
    this.activeCompetitorIds = null;
    this.clearResume();
    this.telepatia = {
      phase: 'intro', manche: 0, total: this.telepatiaManches, tryNo: 0, start: [], groups: [], drafts: null, used: [],
      found: [], // le parole con cui si è già vinta una manche: non valgono due volte
      together: new Map(), trios: new Map(), // chi ha già giocato con chi, e chi in terzetto
      played: 0, solved: 0, tries: 0, best: null,
    };
    const many = this.telepatiaPlayers().length > 2;
    this.hostSays(io, 'telepatiaStart');
    await this.clock.wait(T(this, 'intro'));

    for (let manche = 1; manche <= this.telepatiaManches; manche++) {
      if (this.telepatiaPlayers().length < 2) break;
      await this.runTelepatiaManche(io, manche, this.telepatiaManches);
      await this.waitForReady(io, T(this, 'result'));
    }
    await this.finishTelepatia(io, many);
  },

  // In due il risultato è di entrambi: invece di un vincitore c'è un verdetto sull'intesa.
  async finishTelepatia(io, many) {
    const t = this.telepatia;
    this.telepatia = null;
    const score = (id) => this.players.get(id)?.score || 0;
    const order = this.playerList.filter((p) => !p.gone).sort((a, b) => b.score - a.score).map((p) => p.id);
    const average = t.solved ? (t.tries / t.solved).toFixed(1).replace(/\.0$/, '').replace('.', ',') : null;
    const opts = {
      tieKey: score,
      earned: (id) => score(id) > 0,
      nobodyWins: !order.length || score(order[0]) === 0,
      bonus: (id) => score(id) * SESSION_PER_POINT,
    };
    if (many) {
      opts.note = t.best ? `Intesa migliore: ${t.best.names}, ${t.best.tries === 1 ? 'al primo tentativo' : `in ${t.best.tries} tentativi`}.` : '';
    } else {
      // Quanto vi siete avvicinati al massimo possibile, che è trovarsi sempre al terzo tentativo.
      const harmony = t.played ? Math.min(100, Math.round((100 * Math.max(0, ...order.map(score))) / (t.played * pointsFor(3)))) : 0;
      const verdict = harmony >= 80 ? 'Telepatia pura' : harmony >= 55 ? 'Bella intesa' : harmony >= 30 ? 'Intesa così così' : 'Due perfetti sconosciuti';
      opts.title = `${verdict}: ${harmony}%`;
      opts.note = t.solved
        ? `Vi siete trovati ${t.solved === 1 ? 'una volta' : `${t.solved} volte`} su ${t.played}, in media in ${average} ${average === '1' ? 'tentativo' : 'tentativi'}.`
        : 'Non vi siete trovati nemmeno una volta.';
      opts.closing = this.hostLine(harmony >= 55 ? 'telepatiaGood' : 'telepatiaBad');
    }
    await this.finish(io, order, opts);
  },
};

module.exports = { TelepatiaPhase, WORDS, MAX_TRIES, pointsFor, sameIdea, makeGroups, matching, wordKey };
