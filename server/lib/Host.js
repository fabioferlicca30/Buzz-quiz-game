// Il "presentatore" virtuale: un pupazzetto sfacciato che commenta ogni momento della partita.
//
// Il copione sta in server/data/presentatore.json: per ogni momento, le battute del presentatore
// educato (`family`) e di quello sboccato (`unfiltered`). `categories` ne aggiunge a tema per
// alcune discipline. Come si scrivono è spiegato in HostVoice.js.
//
// REGOLA: nella stessa partita una battuta non torna MAI. Quando per un certo momento sono finite,
// il presentatore tace. Da una partita all'altra si preferiscono quelle mai sentite nella stanza.

const { lines: LINES, categories: CATEGORY_LINES } = require('../data/presentatore.json');
const { clipsFor, inflect, knownName } = require('./HostVoice');

// Umore del pupazzetto (guida espressione della bocca/sopracciglia lato client) per ogni momento.
const MOODS = {
  welcome: 'evil',
  lobbyJoin: 'evil',
  questionIntro: 'neutral',
  correctFast: 'happy',
  correctSlow: 'happy',
  wrongSpecific: 'evil',
  wrongStreak: 'laugh',
  timeout: 'laugh', dontKnow: 'laugh',
  everyoneWrong: 'shock', everyoneDontKnow: 'shock',
  everyoneRight: 'happy',
  leaderChange: 'hype',
  lastPlaceRoast: 'evil',
  lastPlaceSurprise: 'shock',
  phase1End: 'neutral',
  tournamentStart: 'evil',
  eliminationRoundIntro: 'evil',
  eliminationOneOut: 'evil',
  eliminationSomeOut: 'evil',
  eliminationAllWrongContinue: 'laugh',
  eliminationAllRightContinue: 'happy',
  eliminationChampion: 'celebrate',
  finalWinner: 'celebrate',
  finalTie: 'celebrate',
  finalLast: 'laugh',
  nobodyWins: 'laugh',
  matchResumed: 'happy',
  backInRace: 'happy',
  playerLeaves: 'laugh',
  playerReturns: 'evil',
  slowReady: 'evil',
  sessionLeaderRoast: 'hype',
  sessionLastRoast: 'evil',
  brainfightingStart: 'evil',
  brainfightNobodyBuzzed: 'laugh',
  brainfightCorrect: 'happy',
  brainfightWrong: 'evil',
  brainfightAllWrongThisProblem: 'laugh',
  brainfightWinner: 'celebrate',
  gridNobodyFinished: 'laugh',
  gridWinner: 'celebrate',
  tabooStart: 'happy',
  tabooZero: 'laugh',
  tabooFew: 'evil',
  tabooOk: 'happy',
  tabooGreat: 'celebrate',
  tabooPenalty: 'laugh',
  tabooWinner: 'celebrate',
  telepatiaStart: 'evil',
  telepatiaMiss: 'laugh',
  telepatiaInstant: 'celebrate',
  telepatiaFound: 'hype',
  telepatiaLate: 'happy',
  telepatiaFail: 'laugh',
  telepatiaSilent: 'evil',
  telepatiaWaiting: 'neutral',
  telepatiaGood: 'celebrate',
  telepatiaBad: 'laugh',
  duelStart: 'evil',
  duelSabotage: 'laugh',
  duelSlow: 'evil',
  duelShield: 'shock',
  duelLow: 'evil',
  duelKo: 'celebrate',
  duelGame: 'hype',
  duelEarly: 'laugh',
  duelGameWon: 'happy',
  duelGameLost: 'laugh',
  duelGameNobody: 'laugh',
  impostorStart: 'evil',
  impostorVote: 'evil',
  impostorTieByLot: 'laugh',
  impostorCaught: 'celebrate',
  impostorEscaped: 'laugh',
  impostorGuessed: 'evil',
  impostorFooled: 'laugh',
  impostorSilent: 'evil',
};

// Battute che fanno partire i coriandoli DURANTE la partita. Quelle che annunciano il campione
// (brainfightWinner, eliminationChampion, finalWinner) non ci sono apposta: la schermata finale
// arriva subito dopo e la festa la fa lei. Prima partivano tre lanci di fila, e il mucchio del
// primo era già a terra quando cominciavano a cadere i coriandoli del finale.
const PARTY_LINES = new Set(['gridWinner', 'impostorCaught', 'telepatiaInstant']);

// Battute di passaggio, dette mentre la domanda è già sullo schermo: a voce, se il presentatore
// sta ancora finendo quella di prima, si saltano invece di parlare sopra alla domanda.
const FILLERS = new Set(['questionIntro', 'eliminationRoundIntro', 'duelSabotage']);

const randomOf = (list) => list[Math.floor(Math.random() * list.length)];

// Il copione in mano a una stanza: ricorda cosa ha già detto.
class HostScript {
  constructor() {
    this.said = new Map(); // battuta -> quante ne aveva dette prima di questa (l'ordine)
    this.thisMatch = new Set();
  }

  newMatch() {
    this.thisMatch.clear();
  }

  choose(list) {
    const free = (list || []).filter((t) => !this.thisMatch.has(t));
    if (!free.length) return null;
    const fresh = free.filter((t) => !this.said.has(t));
    if (fresh.length) return randomOf(fresh);
    return free.reduce((a, b) => (this.said.get(b) < this.said.get(a) ? b : a)); // la più lontana nel tempo
  }

  // La battuta per un certo momento, o null se non ce ne sono più di nuove.
  say(key, vars = {}, { category = null, mode = 'family' } = {}) {
    const own = LINES[key] && LINES[key][mode];
    const themed = CATEGORY_LINES[category] && CATEGORY_LINES[category][key] && CATEGORY_LINES[category][key][mode];
    let template = themed && Math.random() < 0.5 ? this.choose(themed) : null;
    template = template || this.choose(own) || this.choose(themed);
    return template ? this.deliver(template, vars, key) : null;
  }

  // Una battuta scritta apposta per una domanda (wrongRoasts): stessa regola.
  custom(template, vars = {}, key = 'wrongSpecific') {
    return !template || this.thisMatch.has(template) ? null : this.deliver(template, vars, key);
  }

  deliver(template, vars, key) {
    this.thisMatch.add(template);
    this.said.delete(template);
    this.said.set(template, (this.count = (this.count || 0) + 1));
    const who = vars.name ? knownName(vars.name) : null;
    let text = inflect(template, Boolean(who && who.f)).replace(/[[\]]/g, '');
    for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(v);
    return {
      text: text.replace(/\s+/g, ' ').trim(),
      mood: MOODS[key] || 'neutral',
      party: PARTY_LINES.has(key),
      filler: FILLERS.has(key),
      voice: clipsFor(template, vars), // file da suonare in fila, vedi HostVoice.js
    };
  }
}

module.exports = { HostScript, LINES, CATEGORY_LINES, MOODS };
