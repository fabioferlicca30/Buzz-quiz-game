// Niente si ripete nella stessa serata: né tra una partita e l'altra, né creando una stanza
// nuova, né nelle griglie. E il mazzo stesso non deve contenere la stessa domanda due volte.
const fs = require('fs');
const path = require('path');
const { SessionMemory, SESSION_MS } = require('../server/lib/SessionMemory');
const questionBank = require('../server/lib/QuestionBank');
const brainfightingBank = require('../server/lib/BrainfightingBank');
const gridGame = require('../server/lib/GridGame');
const imp = require('../server/lib/ImpostorGame');
const { GameRoom } = require('../server/lib/GameRoom');

let failed = 0;
const check = (cond, msg) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) failed++;
};
const LEVELS = ['facile', 'medio', 'difficile', 'superdifficile', 'impossibile'];
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9^+\-×÷/²³]+/g, ' ').trim();

// ---- 1. Il mazzo ----------------------------------------------------------
for (const [nome, list] of [['domande', questionBank.getAll()], ['problemi', brainfightingBank.getAll()]]) {
  const male = list.filter((q) => !(q.id && q.category && LEVELS.includes(q.difficulty) && q.text && Array.isArray(q.answers)
    && q.answers.length === 4 && q.answers.every((a) => typeof a === 'string' && a.trim())
    && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3));
  check(male.length === 0, `${list.length} ${nome}: tutte con categoria, livello e quattro risposte`);
  check(new Set(list.map((q) => q.id)).size === list.length, `${nome}: nessun codice doppio`);
  const testi = new Map();
  const doppi = list.filter((q) => { const k = norm(q.text); const gia = testi.has(k); testi.set(k, q.id); return gia; });
  check(doppi.length === 0, `${nome}: nessun testo ripetuto${doppi.length ? ' — ' + doppi.map((q) => q.id).join(', ') : ''}`);
  const uguali = list.filter((q) => new Set(q.answers.map((a) => a.trim().toLowerCase())).size !== 4);
  check(uguali.length === 0, `${nome}: le quattro risposte sono sempre diverse${uguali.length ? ' — ' + uguali.map((q) => q.id).join(', ') : ''}`);
  const pos = [0, 1, 2, 3].map((i) => list.filter((q) => q.correctIndex === i).length / list.length);
  check(pos.every((p) => p > 0.2 && p < 0.3), `${nome}: la risposta giusta sta in tutte le posizioni allo stesso modo`);
}
{
  const errore = (() => {
    const q = questionBank.getAll()[0];
    try { questionBank.addQuestion({ ...q, text: q.text.toUpperCase() + ' ' }); return null; } catch (err) { return err.message; }
  })();
  check(/già nel mazzo/.test(errore || ''), 'chi aggiunge una domanda già presente viene avvisato');
}

{
  // Una domanda non deve contenere la propria risposta ("Quale azienda produce la Nintendo
  // Switch?"), né farla riconoscere perché è l'unica con una precisazione tra parentesi.
  const parole = (t) => ` ${t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const list = questionBank.getAll();
  const dette = list.filter((q) => { const g = parole(q.answers[q.correctIndex]); return g.trim().length > 2 && parole(q.text).includes(g); });
  check(dette.length === 0, `nessuna domanda contiene la propria risposta${dette.length ? ' — ' + dette.map((q) => q.id).join(', ') : ''}`);
  const parentesi = list.filter((q) => q.answers[q.correctIndex].includes('(') && q.answers.filter((x) => x.includes('(')).length === 1);
  check(parentesi.length === 0, `nessuna risposta giusta si riconosce dalla parentesi${parentesi.length ? ' — ' + parentesi.map((q) => q.id).join(', ') : ''}`);
}

// ---- 2. Domande: mai due volte finché ce n'è una nuova ---------------------
{
  const memory = new SessionMemory();
  const pool = questionBank.poolFor(['Storia']);
  const uscite = [];
  for (let i = 0; i < pool.length; i++) {
    const q = questionBank.pickQuestion({ difficulty: 'impossibile', category: ['Storia'], memory });
    memory.mark(q.id);
    uscite.push(q);
  }
  check(new Set(uscite.map((q) => q.id)).size === pool.length, `una sola disciplina: escono tutte le ${pool.length} domande prima di ripeterne una`);
  const ordine = uscite.map((q) => LEVELS.indexOf(q.difficulty));
  check(ordine.every((l, i) => i === 0 || l <= ordine[i - 1]), 'finito un livello si passa a quello più vicino, non a uno a caso');

  const prima = uscite.slice(0, Math.ceil(pool.length / 2)).map((q) => q.id);
  const secondoGiro = [];
  for (let i = 0; i < 30; i++) {
    const q = questionBank.pickQuestion({ difficulty: 'misto', category: ['Storia'], memory });
    memory.mark(q.id);
    secondoGiro.push(q.id);
  }
  check(new Set(secondoGiro).size === 30 && prima.includes(secondoGiro[0]), 'a mazzo finito si riparte da quelle uscite da più tempo');
}
{
  // Una serata lunghissima: 40 partite da 30 domande, tutte le discipline, livello che sale.
  const memory = new SessionMemory();
  const viste = new Set();
  let ripetute = 0;
  const pool = questionBank.poolFor([]).length;
  let n = 0;
  for (; n < Math.min(40 * 30, pool); n++) {
    const q = questionBank.pickQuestion({ difficulty: n % 30 < 10 ? 'misto' : LEVELS[Math.min(4, (n % 30) - 10)], category: [], memory });
    if (viste.has(q.id)) ripetute++;
    viste.add(q.id);
    memory.mark(q.id);
  }
  check(ripetute === 0, `${n} domande di fila (40 partite) senza una ripetizione`);
}

// ---- 3. Le serate precedenti -----------------------------------------------
{
  const pool = questionBank.poolFor(['Arte']).filter((q) => q.difficulty === 'medio');
  const memory = new SessionMemory();
  const ieri = Date.now() - SESSION_MS - 60000;
  pool.slice(1).forEach((q) => memory.mark(q.id, ieri));
  check(questionBank.pickQuestion({ difficulty: 'medio', category: ['Arte'], memory }).id === pool[0].id, 'si preferisce la domanda mai uscita nemmeno le altre sere');
  memory.mark(pool[0].id);
  const poi = questionBank.pickQuestion({ difficulty: 'medio', category: ['Arte'], memory });
  check(poi.difficulty === 'medio' && poi.id !== pool[0].id, 'poi tornano quelle delle altre sere, senza cambiare livello');
}

// ---- 4. Problemi, griglie, parole -------------------------------------------
{
  const memory = new SessionMemory();
  const pool = brainfightingBank.getAll().filter((p) => p.category === 'Fisica');
  const viste = new Set();
  for (let i = 0; i < pool.length; i++) {
    const p = brainfightingBank.pickQuestion({ difficulty: 'impossibile', category: ['Fisica'], memory });
    viste.add(p.id);
    memory.mark(p.id);
  }
  check(viste.size === pool.length, `Brainfighting: tutti i ${pool.length} problemi di Fisica prima di ripeterne uno`);
}
for (const [cat, quante] of [['Calcio', 25], ['Formula 1', 60], ['Cinema e TV', 12], ['Geografia', 15]]) {
  const memory = new SessionMemory();
  const viste = new Set();
  let ripetute = 0;
  let valide = true;
  for (let i = 0; i < quante; i++) {
    const grid = gridGame.generateGrid(cat, memory);
    if (!grid || !gridGame.hasPerfectMatching(grid.cells)) { valide = false; break; }
    gridGame.keysOf(grid).forEach((k) => { if (viste.has(k)) ripetute++; viste.add(k); memory.mark(k); });
  }
  check(valide && ripetute === 0, `griglie di ${cat}: ${quante} di fila senza mai riproporre una casella (${ripetute} ripetute)`);
}
{
  const memory = new SessionMemory();
  let ok = true;
  for (let i = 0; i < 80; i++) {
    const grid = gridGame.generateGrid('Serie TV', memory);
    if (!grid || !gridGame.hasPerfectMatching(grid.cells)) ok = false;
    else gridGame.keysOf(grid).forEach((k) => memory.mark(k));
  }
  check(ok, 'finite le caselle nuove le griglie continuano comunque a uscire, e completabili');
}

// ---- 5. Una stanza nuova non ricomincia da capo ------------------------------
{
  // Il telefono fa quello che fa public/app.js: annota i codici e li porta nella stanza dopo.
  const telefono = {};
  const io = { to: () => ({ emit: (name, p) => { if (name === 'session:seen') p.keys.forEach((k) => { telefono[k] = Date.now(); }); } }) };
  const perIlServer = () => Object.fromEntries(Object.entries(telefono).map(([k, ts]) => [k, Math.round((Date.now() - ts) / 60000)]));
  const viste = new Set();
  let ripetute = 0;
  for (let stanza = 0; stanza < 6; stanza++) {
    const room = new GameRoom('ST' + stanza, 'a', { mode: 'rush', categories: ['Formula 1'], difficulty: 'misto' });
    room.learnFrom(perIlServer());
    for (let i = 0; i < 20; i++) {
      const q = questionBank.pickQuestion({ difficulty: 'misto', category: room.categories, memory: room.memory });
      if (viste.has(q.id)) ripetute++;
      viste.add(q.id);
      room.markSeen(io, [q.id]);
    }
  }
  check(ripetute === 0 && viste.size === 120, 'sei stanze di seguito, 120 domande di Formula 1, nessuna ripetuta');

  const a = new GameRoom('A', 'a', { mode: 'rush' });
  a.learnFrom({ q0001: 5 });
  a.learnFrom({ q0002: 5 });
  check(a.memory.inSession('q0001') && a.memory.inSession('q0002'), 'contano i ricordi di tutti quelli che entrano, non solo di chi crea');
}

// ---- 6. Quello che arriva da un telefono non è fidato --------------------------
{
  const memory = new SessionMemory();
  check(memory.merge(null) === 0 && memory.merge('ciao') === 0 && memory.merge([1, 2]) === 0, 'un ricordo senza forma viene ignorato');
  memory.merge({ q0001: -5, q0002: 'x', q0003: Infinity, '<script>': 1, ['q' + 'a'.repeat(90)]: 1, __proto__: 1 });
  check(memory.seen.size === 0, 'e così i codici strani e i tempi impossibili');
  const enorme = {};
  for (let i = 0; i < 20000; i++) enorme['q' + i] = 1;
  memory.merge(enorme);
  check(memory.seen.size <= 8000, 'un elenco sterminato viene tagliato');

  const furbo = new SessionMemory();
  const tutte = {};
  questionBank.getAll().forEach((q) => { tutte[q.id] = 3; });
  furbo.merge(tutte);
  check(Boolean(questionBank.pickQuestion({ difficulty: 'facile', category: ['Arte'], memory: furbo })), 'chi dice di aver visto tutto non blocca la partita');
}

// ---- 7. L'Impostore: il codice della parola parte solo a parola svelata ---------
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'ImpostorPhase.js'), 'utf8');
  check(src.indexOf('this.markSeen(io, [r.wordKey])') > src.indexOf("emit('impostor:mancheResult'"), "ai telefoni la parola dell'Impostore si comunica solo dopo averla svelata");
  check(new Set(imp.words.pairs.map((p) => imp.words.keyOf(p))).size === new Set(imp.words.pairs.map((p) => imp.normalize ? imp.normalize(p.word) : p.word.toLowerCase())).size, 'ogni parola ha un codice suo');
}

console.log(failed ? `\n${failed} FALLITI` : '\nTutto a posto');
process.exit(failed ? 1 : 0);
