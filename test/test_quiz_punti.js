// Test dei punti delle modalità quiz: Rush a scalare, punti serata raccolti nella fase iniziale, e il
// pulsante "Non la so". `io` finto, nessun server.
const { GameRoom } = require('../server/lib/GameRoom');

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(5); } return fn(); };
const NOMI = ['ada', 'bruno', 'clara', 'dino', 'elsa', 'fabio', 'gino', 'ivo'];
const fakeIo = () => {
  const sent = [];
  const io = { sent, to: () => ({ emit: (name, payload) => sent.push({ name, payload }) }), last: (n) => sent.filter((e) => e.name === n).pop()?.payload };
  return io;
};
const stanza = (settings, n = 8) => {
  const r = new GameRoom('TEST', 'ada', { hostMode: 'unfiltered', ...settings });
  NOMI.slice(0, n).forEach((x) => r.addPlayer(x, x));
  return r;
};
const Q = { id: 'x', category: 'Calcio', text: '?', answers: ['a', 'b', 'c', 'd'], correctIndex: 0 };
// risposte: [indice o null per "Non la so", o undefined per chi non risponde], nell'ordine in cui arrivano
const domanda = (r, risposte, mode = r.mode) => {
  r.currentAnswers = new Map();
  risposte.forEach((a, i) => { if (a !== undefined) r.currentAnswers.set(NOMI[i], { answerIndex: a, elapsedMs: 100 * (i + 1), passed: a === null }); });
  return r.resolveQuestion(mode, Q, null);
};
const punti = (res) => res.perPlayer.map((p) => p.points).join(' ');

(async () => {
  // ---- 1. Rush --------------------------------------------------------------
  {
    const r = stanza({ mode: 'rush' });
    check(punti(domanda(r, Array(8).fill(0))) === '3 2.63 2.25 1.88 1.5 1.13 0.75 0.38', 'in 8, tutte giuste: 3 al più veloce, poi si scala di 3/8');
    check(NOMI.map((n) => r.torneoBonus(n)).join() === '72,63,54,45,36,27,18,9', 'e in punti serata: 72 al primo, poi 9 in meno a posto');
    for (let i = 0; i < 9; i++) domanda(r, Array(8).fill(0));
    check(r.players.get('ada').score === 30 && r.torneoBonus('ada') === 720, 'sempre primo e sempre giusto: 30 punti, 720 punti serata');
    check(r.players.get('ivo').score === 3.8 && r.torneoBonus('ivo') === 90, 'sempre ultimo ma giusto: 90');
    const q = stanza({ mode: 'rush' }, 4);
    check(punti(domanda(q, [0, 0, 1, 0])) === '3 2.25 -1 1.5', 'in 4 si scala di 3/4, e chi sbaglia non occupa un posto');
    check(q.torneoBonus('ada') === 36 && q.torneoBonus('bruno') === 27 && q.torneoBonus('clara') === 0, 'un punto vale 12 punti serata, e sotto zero non si va');
    domanda(q, [1, 1, 0, 1]);
    check(q.torneoBonus('clara') === 24 && q.torneoBonus('ada') === 24, 'ma lo sbaglio si sconta dai punti raccolti');
    const pari = stanza({ mode: 'rush' }, 7);
    for (let i = 0; i < 10; i++) domanda(pari, [0, 0, 0, 0, 0, 0, 0]);
    check(pari.playerList.every((p) => Math.abs(p.score * 100 - Math.round(p.score * 100)) < 1e-6), 'i decimali non si sporcano, così i pari restano pari');
  }

  // ---- 2. Classica --------------------------------------------------------------
  {
    const r = stanza({ mode: 'classic' });
    for (let i = 0; i < 10; i++) domanda(r, [0, 0, 1, null, undefined, 0, 0, 0]);
    check(r.players.get('ada').score === 20 && r.torneoBonus('ada') === 200, 'dieci giuste: 20 punti, 200 punti serata');
    check(r.players.get('clara').score === -10 && r.torneoBonus('clara') === 0, 'dieci sbagliate: zero punti serata, non meno');
    check(r.players.get('dino').score === 0 && r.players.get('elsa').score === 0, 'chi passa e chi non risponde: zero');
  }

  // ---- 3. "Non la so" ----------------------------------------------------------------
  {
    const r = stanza({ mode: 'rush' }, 3);
    const io = fakeIo();
    const p = r.askQuestion(io, { index: 0, total: 10, difficulty: 'misto', category: [], scoringMode: 'rush', phase: 'phase1' });
    await until(() => r.acceptingAnswers);
    const t0 = Date.now();
    check(r.pass('ada') && !r.pass('ada'), 'si passa una volta sola');
    r.submitAnswer('ada', r.currentQuestion.correctIndex);
    r.submitAnswer('bruno', r.currentQuestion.correctIndex);
    check(!r.pass('bruno'), 'e non dopo aver risposto');
    r.pass('clara');
    await until(() => io.last('game:questionResult'));
    const esito = io.last('game:questionResult').results;
    check(Date.now() - t0 < 500, 'se hanno risposto o passato tutti, la domanda si chiude subito');
    check(esito.map((x) => `${x.points}${x.passed ? 'p' : ''}`).join() === '0p,3,0p', 'chi passa prende zero, e il più veloce i suoi 3');
    await p;
    const st = r.sessionStats.get('ada');
    check(st.timedOut === 0 && st.wrong === 0 && st.answered === 0, 'e nelle statistiche non è né uno sbaglio né una distrazione');
    check(io.sent.some((e) => e.name === 'host:say' && e.payload.voice), 'il presentatore ha qualcosa da dire anche su questo');
    r.resumeFor({ to: () => ({ emit: (n, x) => { if (n === 'game:question') r._vista = x; } }) }, 'ada');
    check(r._vista.yourPass === true && r._vista.yourAnswerIndex === null, 'ricaricando la pagina ritrova la sua scelta');
    r.dropMatch();
  }
  {
    const r = stanza({ mode: 'rush' }, 4);
    const io = fakeIo();
    r.state = 'elimination';
    const p = r.runElimination(io, NOMI.slice(0, 4)).catch(() => {});
    await until(() => r.acceptingAnswers);
    r.submitAnswer('ada', r.currentQuestion.correctIndex);
    r.submitAnswer('bruno', r.currentQuestion.correctIndex);
    r.pass('clara'); r.pass('dino');
    const stato = await until(() => io.last('elimination:status'));
    check(stato.eliminatedNow.map((x) => x.id).sort().join() === 'clara,dino', 'nell\'eliminazione chi passa è fuori');
    r.dropMatch();
    const e = stanza({ mode: 'rush' }, 3); const io2 = fakeIo(); e.state = 'elimination';
    e.runElimination(io2, NOMI.slice(0, 3)).catch(() => {});
    await until(() => e.acceptingAnswers);
    NOMI.slice(0, 3).forEach((n) => e.pass(n));
    const s2 = await until(() => io2.last('elimination:status'));
    check(s2.eliminatedNow.length === 0 && s2.active.length === 3, 'se passano tutti non esce nessuno');
    e.dropMatch(); void p;
  }

  // ---- 4. "Non la so" nella sfida finale --------------------------------------------------
  {
    const r = stanza({ mode: 'brainfight' }, 3);
    const io = fakeIo();
    const chi = NOMI.slice(0, 3);
    r.bfParticipantIds = chi; r.state = 'elimination';
    const prob = { category: 'Logica', difficulty: 'medio', text: '?', answers: ['1', '2', '3', '4'], correctIndex: 2 };
    let finito = false;
    r.runBrainfightProblem(io, prob, chi, new Map()).then(() => { finito = true; });
    await until(() => r.acceptingBuzz);
    const st = r.pass('ada');
    check(st.passed === 1 && st.total === 3 && !finito, 'uno passa: gli altri due continuano');
    r.buzz('ada');
    check(r.buzzedPlayerId === null, 'e chi ha passato non può più prenotarsi su quel problema');
    r.buzz('bruno');
    await until(() => r.buzzedPlayerId === 'bruno');
    r.submitBrainfightAnswer('bruno', 0);
    await until(() => io.sent.filter((e) => e.name === 'brainfight:waitBuzz').length === 2, 9000);
    const w = io.last('brainfight:waitBuzz');
    check(w.eligibleIds.join() === 'clara' && w.passedIds.join() === 'ada', 'sbagliata la prima, resta solo chi non ha né sbagliato né passato');
    const t0 = Date.now();
    r.pass('clara');
    await until(() => finito, 9000);
    check(io.last('brainfight:skipped').correctText === '3' && r.resumeStep.some((e) => e.name === 'brainfight:skipped'), 'e si scopre la risposta giusta');
    check(finito && Date.now() - t0 < 5000, 'passato anche l\'ultimo, si va al problema dopo senza aspettare due minuti');
    r.dropMatch();
  }

  // "Pronto" premuto appena compare, mentre il presentatore parla ancora: prima andava perso.
  {
    const r = stanza({ mode: 'brainfight', categories: ['Matematica'] }, 3);
    const io = fakeIo();
    r.state = 'elimination';
    r.runBrainfighting(io, NOMI.slice(0, 3)).catch(() => {});
    await until(() => r.acceptingBuzz, 15000);
    NOMI.slice(0, 3).forEach((n) => r.pass(n));
    await until(() => io.last('brainfight:skipped'));
    const t0 = Date.now();
    NOMI.slice(0, 3).forEach((n) => r.markReady(n));
    await until(() => io.sent.filter((e) => e.name === 'brainfight:waitBuzz').length === 2, 15000);
    check(io.sent.filter((e) => e.name === 'brainfight:waitBuzz').length === 2 && Date.now() - t0 < 9000, `"Pronto" premuto subito vale: problema nuovo dopo ${((Date.now() - t0) / 1000).toFixed(1)} s, non dopo 20`);
    r.dropMatch();
  }

  // ---- 5. Il merito resta anche a chi viene eliminato -----------------------------------------
  {
    const r = stanza({ mode: 'classic' }, 4);
    const io = fakeIo();
    for (let i = 0; i < 10; i++) domanda(r, [0, 0, 1, null]);
    await r.finish(io, ['dino', 'bruno', 'clara', 'ada'], { tieKey: (id) => id, bonus: (id) => r.torneoBonus(id) });
    const f = io.last('game:final').standings;
    check(f.map((s) => `${s.nickname} ${s.sessionPointsAwarded}`).join(', ') === 'dino 1000, bruno 700, clara 250, ada 200', '20 punti e quarto posto: 200 punti serata, che prima erano zero');
    check(r.sessionScores.get('ada') === 200 && f[1].sessionBonus === 200, 'e finiscono nella classifica della serata');
    r.dropMatch();
  }

  console.log(failed ? `\n${failed} FALLITI` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
