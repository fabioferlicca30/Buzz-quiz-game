// Test del Duello: danni, scelte, sabotaggi, premi, minigiochi (chi vince, quando si rifà), segretezza,
// chi esce, punti serata, chi vince resta. `io` finto, nessun server.
const { GameRoom } = require('../server/lib/GameRoom');
const { GAMES, SABOTAGES, PRIZES, LENGTHS, cleanResult, HIT, SLOW, LATE_HIT, LATE_ROUND } = require('../server/lib/DuelPhase');

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(2); } return fn(); };
const NOMI = ['ada', 'bruno', 'clara', 'dino'];
const fakeIo = () => {
  const sent = [];
  return {
    sent,
    to: (dove) => ({ emit: (name, payload) => sent.push({ dove, name, payload: JSON.parse(JSON.stringify(payload ?? null)) }) }),
    last: (id, name = 'duel:state') => sent.filter((e) => e.dove === id && e.name === name).pop()?.payload,
  };
};
const stanza = (n = 2, settings = {}, timings = {}) => {
  const r = new GameRoom('TEST', 'ada', { mode: 'duel', hostMode: 'unfiltered', ...settings });
  NOMI.slice(0, n).forEach((x) => r.addPlayer(x, x));
  r.duelTimings = { intro: 2, pick: 2000, pick3: 2000, answer: 2000, ready: 2000, ko: 5, again: 3, ...timings };
  return r;
};
const parti = (r, io) => { r.io = io; r.runDuelMode(io).catch((e) => check(false, e.stack)); };
const chiama = (r, m, id, data) => { let res; r[m](id, data, (x) => { res = x; }); return res; };
const fase = (r, f) => until(() => r.duel && r.duel.phase === f);
const pronti = (r) => r.duel.ids.forEach((id) => r.markReady(id));
// Porta avanti una domanda: chi la sa, e in quanti millisecondi.
const domanda = async (r, sa, { sabotage = null, ms = {} } = {}) => {
  await fase(r, 'pick');
  const { pickerId, ids } = r.duel;
  chiama(r, 'duelPick', pickerId, { choice: 0, sabotage });
  await fase(r, 'question');
  const giusta = r.duel.question.correctIndex;
  await sleep(1);
  r.questionStartTs -= 1000;
  ids.forEach((id) => chiama(r, 'duelAnswer', id, { answerIndex: sa.includes(id) ? giusta : (giusta + 1) % 4, ms: ms[id] ?? 500 }));
  await fase(r, 'hit');
};

(async () => {
  // ---- 1. Chi vince un minigioco ---------------------------------------------------
  {
    const j = (g, a, b, setup, take = 1, level = 0) => GAMES[g].judge([a && cleanResult(a), b && cleanResult(b)], setup, take, level);
    const R = GAMES.riflessi;
    const p = R.setup();
    check(p.delayMs >= 2000 && p.delayMs <= 6500, 'riflessi: il verde arriva quando gli pare, tra due e sei secondi e mezzo');
    check(j('riflessi', { ms: 231 }, { ms: 287 }, p).win === 0 && j('riflessi', { ms: 300 }, { ms: 260 }, p).win === 1, 'vince il più veloce');
    check(j('riflessi', { ms: 231 }, { ms: 245 }, p).again === 'tie' && j('riflessi', { ms: 231 }, { ms: 245 }, p, 4).win === 0, 'sotto i 20 millesimi si rifà, ma non all\'infinito');
    check(j('riflessi', { early: true }, null, p).win === 1 && R.over([cleanResult({ early: true }), undefined]) && j('riflessi', { ms: 40 }, { ms: 280 }, p).win === 1, 'chi parte prima perde subito, e un riflesso di 40 millesimi è una partenza falsa');
    check(j('riflessi', { ms: 300 }, null, p).win === 0 && j('riflessi', null, null, p).win === null, 'chi non preme perde; se non preme nessuno, nessun premio');
    const c = GAMES.cronometro.setup();
    check(j('cronometro', { ms: 7120 }, { ms: 6950 }, c).win === 1 && j('cronometro', { ms: 7004 }, { ms: 6996 }, c).again === 'tie', 'cronometro: vince chi va più vicino ai 7 secondi, prima o dopo');
    const s = { seq: [0, 1, 2, 3] };
    check(j('sequenza', { taps: [0, 1, 2, 3], ms: 9 }, { taps: [0, 1, 1], ms: 5 }, s).win === 0, 'sequenza: vince chi la ripete');
    check(j('sequenza', { taps: [0, 1, 2, 3], ms: 9 }, { taps: [0, 1, 2, 3], ms: 5 }, s).again === 'longer' && j('sequenza', { taps: [0, 2], ms: 5 }, { taps: [0, 3], ms: 5 }, s).again === 'tie', 'se la fanno tutti e due si allunga, se sbagliano allo stesso punto si rifà');
    check(j('sequenza', { taps: [0, 1, 2, 3], ms: 900 }, { taps: [0, 1, 2, 3], ms: 500 }, s, 4, LENGTHS.length - 1).win === 1, 'alla più lunga decide il tempo');
    let bene = true;
    for (let i = 0; i < 300; i++) { const { cards } = GAMES.colore.setup(); bene = bene && cards.length === 8 && cards.every((x, k) => x.word !== x.ink && (!k || cards[k - 1].ink !== x.ink)); }
    check(bene, 'colore bugiardo: la scritta mente sempre, e lo stesso colore non esce due volte di fila');
    const k = { cards: [{ word: 0, ink: 1 }, { word: 2, ink: 3 }] };
    check(j('colore', { taps: [1, 3], ms: 2500 }, { taps: [0, 3], ms: 1800 }, k).win === 0, 'ogni errore costa un secondo');
    const brutto = cleanResult({ ms: 'x', taps: [1, 9, 'a', null, 2.5, 3], early: 'sì' });
    check(brutto.ms === null && brutto.early === false && brutto.taps.join() === '1,0,3' && cleanResult({ ms: -5 }).ms === null, 'da un telefono si accettano solo numeri sensati');
  }

  // ---- 2. Domande, danni, turni ---------------------------------------------------------
  {
    const r = stanza(2);
    const io = fakeIo();
    parti(r, io);
    await fase(r, 'pick');
    const d = r.duel;
    const primo = d.pickerId; const altro = r.duelOther(primo);
    const s = io.last(primo);
    check(s.topics.length === 4 && new Set(s.topics).size === 4 && s.sides.every((x) => x.life === 100 && x.sabotages.length === 3), 'quattro argomenti, 100 di vita, tre sabotaggi a testa');
    check(chiama(r, 'duelPick', altro, { choice: 0 }).error && chiama(r, 'duelPick', primo, { choice: 7 }).error && chiama(r, 'duelPick', primo, { choice: 0, sabotage: 'bomba' }).error, 'sceglie solo chi è di turno, e solo quello che c\'è');
    chiama(r, 'duelPick', primo, { choice: 2 });
    await fase(r, 'question');
    check(d.question.category === s.topics[2], 'la domanda è dell\'argomento scelto');
    check(!JSON.stringify(io.last(altro)).includes('correctIndex'), 'la risposta giusta non arriva ai telefoni prima del tempo');
    chiama(r, 'duelAnswer', primo, { answerIndex: d.question.correctIndex, ms: 10 });
    check(chiama(r, 'duelAnswer', primo, { answerIndex: 0 }).error && io.last('TEST', 'duel:status').ids.join() === primo, 'si risponde una volta sola, e si vede chi ha già risposto');
    chiama(r, 'duelAnswer', altro, { answerIndex: null });
    await fase(r, 'hit');
    check(r.duelSide(altro).life === 100 - HIT && r.duelSide(primo).life === 100 && r.players.get(primo).score === HIT, `chi non la sa perde ${HIT} di vita`);
    pronti(r);
    await until(() => d.round === 2 && d.phase === 'pick');
    check(d.pickerId === altro, 'poi sceglie l\'altro');
    await domanda(r, d.ids, { ms: { [primo]: 800, [altro]: 600 } });
    check(r.duelSide(primo).life === 100 - SLOW && d.outcome.hit.why === 'slow', `se la sanno tutti e due il più lento perde ${SLOW}, col tempo misurato dal suo telefono`);
    pronti(r);
    await domanda(r, []);
    check(d.outcome.hit === null, 'se non la sa nessuno, niente');
    r.dropMatch();
  }

  // ---- 3. Il tempo dichiarato da un telefono ------------------------------------------------
  {
    const r = stanza(2);
    parti(r, fakeIo());
    await fase(r, 'pick'); chiama(r, 'duelPick', r.duel.pickerId, { choice: 0 }); await fase(r, 'question');
    r.questionStartTs -= 5000;
    chiama(r, 'duelAnswer', 'ada', { answerIndex: 0, ms: 1 });
    check(r.currentAnswers.get('ada').elapsedMs >= 3400, 'un telefono non può dire di averci messo un millesimo dopo cinque secondi');
    r.dropMatch();
  }

  // ---- 4. Sabotaggi -----------------------------------------------------------------------------
  {
    const r = stanza(2, {}, { answer: 200 });
    const io = fakeIo();
    parti(r, io);
    await fase(r, 'pick');
    const d = r.duel; const chi = d.pickerId; const vittima = r.duelOther(chi);
    chiama(r, 'duelPick', chi, { choice: 0, sabotage: 'nascondi' });
    await fase(r, 'question');
    const suo = io.last(vittima); const mio = io.last(chi);
    check(suo.question.answers.filter((a) => a === null).length === 1 && mio.question.answers.every(Boolean), 'risposta nascosta: a chi la subisce quella risposta non arriva proprio');
    check(!r.duelSide(chi).sabotages.includes('nascondi') && r.duelSide(vittima).sabotages.length === 3, 'un sabotaggio si usa una volta');
    d.ids.forEach((id) => chiama(r, 'duelAnswer', id, { answerIndex: null })); await fase(r, 'hit');
    check(io.last(vittima).question.answers.every(Boolean), 'all\'esito si vedono tutte');
    pronti(r);
    await until(() => d.round === 2 && d.phase === 'pick');
    chiama(r, 'duelPick', d.pickerId, { choice: 0, sabotage: 'tempo' });
    await fase(r, 'question');
    const t0 = Date.now(); const lento = d.sabotage.on;
    chiama(r, 'duelAnswer', r.duelOther(lento), { answerIndex: d.question.correctIndex });
    await fase(r, 'hit');
    check(Date.now() - t0 < 170 && d.outcome.results.find((x) => x.id === lento).answerIndex === null, 'metà tempo: a metà la sua occasione finisce');
    r.dropMatch();
  }

  // ---- 5. Un minigioco, dal "Capito" al premio -----------------------------------------------------
  {
    const r = stanza(2);
    const io = fakeIo();
    parti(r, io);
    for (let i = 0; i < 3; i++) { await domanda(r, []); if (i === 2) { r.duel.games = ['riflessi']; r.duel.prizes = ['scelta']; } pronti(r); }
    await fase(r, 'brief');
    const d = r.duel;
    check(io.last('ada').game.name === 'riflessi' && io.last('ada').game.prize === 'scelta' && !io.last('ada').game.setup, 'ogni tre domande un minigioco: prima si leggono le regole e il premio');
    r.duelUnderstood('ada');
    await sleep(60);
    check(d.phase === 'brief' && io.last('TEST', 'duel:status').ids.join() === 'ada', 'finché non hanno capito tutti e due non parte');
    r.duelResult('ada', { take: 1, ms: 200 });
    r.duelUnderstood('bruno');
    await fase(r, 'play');
    check(d.game.results.size === 0 && io.last('ada').game.setup.delayMs === io.last('bruno').game.setup.delayMs, 'poi parte per tutti e due, uguale');
    r.duelResult('ada', { take: 9, ms: 200 });
    r.duelResult('ada', { take: 1, ms: 250 }); r.duelResult('ada', { take: 1, ms: 120 }); r.duelResult('bruno', { take: 1, ms: 260 });
    await until(() => d.game.take === 2 && d.phase === 'play');
    check(io.sent.some((e) => e.name === 'duel:state' && e.payload.phase === 'again' && e.payload.game.shown.find((x) => x.id === 'ada').ms === 250), 'quasi pari: si vedono i tempi e si rifà');
    r.duelResult('bruno', { take: 2, ms: 240 }); r.duelResult('ada', { take: 2, ms: 310 });
    await fase(r, 'prize');
    check(d.game.winnerId === 'bruno' && r.duelSide('bruno').choose, 'chi vince prende il premio');
    pronti(r);
    await until(() => d.round === 4 && d.phase === 'pick');
    const suo = io.last('bruno'); const altrui = io.last('ada');
    check(d.pickerId === 'bruno' && suo.options.length === 3 && !altrui.options && !JSON.stringify(altrui).includes(suo.options[0].text), 'tre domande da leggere, e le legge solo lui');
    check(!JSON.stringify(suo.options).includes('correctIndex') && !JSON.stringify(suo.options).includes('answers'), 'senza le risposte');
    chiama(r, 'duelPick', 'bruno', { choice: 1 });
    await fase(r, 'question');
    check(['ada', 'bruno'].every((id) => io.last(id).question.text === suo.options[1].text), 'quella scelta arriva a tutti e due');
    check(suo.options.every((o) => r.memory.inSession(require('../server/lib/QuestionBank').getAll().find((q) => q.text === o.text).id)), 'e le altre due, ormai lette, non tornano nella serata');
    r.dropMatch();
  }

  // ---- 6. Gli altri premi -------------------------------------------------------------------------------
  {
    const r = stanza(2);
    parti(r, fakeIo());
    await fase(r, 'pick');
    const d = r.duel; const [a, b] = [r.duelSide('ada'), r.duelSide('bruno')];
    r.givePrize('ada', 'doppio');
    await domanda(r, ['ada']);
    check(b.life === 100 - 2 * HIT && !a.double, 'colpo doppio: vale per il primo colpo che va a segno');
    pronti(r); await fase(r, 'pick');
    r.givePrize('bruno', 'scudo');
    await domanda(r, ['ada']);
    check(b.life === 50 && !b.shield && d.outcome.hit.blocked, 'lo scudo para un colpo e poi non c\'è più');
    r.givePrize('bruno', 'vita');
    check(b.life === 75, 'la vita si recupera');
    b.life = 90; r.givePrize('bruno', 'vita');
    check(b.life === 100, 'ma mai oltre quella di partenza');
    a.sabotages = ['tempo']; r.givePrize('ada', 'sabotaggio');
    check(a.sabotages.length === 2 && a.sabotages[1] !== 'tempo' && SABOTAGES.includes(a.sabotages[1]), 'il sabotaggio in più è uno di quelli già usati');
    a.life = 100; b.life = 100; a.shield = true; d.prizes = [];
    const usciti = new Set(); for (let i = 0; i < 60; i++) usciti.add(r.drawPrize());
    check(!usciti.has('vita') && !usciti.has('scudo') && usciti.size === PRIZES.length - 2, 'non si vince quello che non serve: vita a barra piena, scudo se uno c\'è già');
    d.games = []; const giochi = []; for (let i = 0; i < 200; i++) giochi.push(r.drawFrom('games', Object.keys(GAMES)));
    check(giochi.every((g, i) => !i || g !== giochi[i - 1]) && Object.keys(GAMES).every((g) => giochi.slice(0, 4).includes(g)), 'i minigiochi girano tutti, mai lo stesso due volte di fila');
    r.dropMatch();
  }

  // ---- 7. Fino al tappeto, e i punti serata ----------------------------------------------------------------
  {
    const r = stanza(2, { duelLife: 60 });
    const io = fakeIo();
    parti(r, io);
    await domanda(r, ['ada']); pronti(r);
    await domanda(r, ['bruno']); pronti(r);
    await domanda(r, ['ada']); r.duel.games = ['cronometro']; r.duel.prizes = ['doppio']; pronti(r);
    await fase(r, 'brief'); r.duelUnderstood('ada'); r.duelUnderstood('bruno');
    await fase(r, 'play'); r.duelResult('ada', { take: 1, ms: 6900 }); r.duelResult('bruno', { take: 1, ms: 5000 });
    await fase(r, 'prize'); pronti(r);
    await domanda(r, ['ada']);
    const f = await until(() => io.last('TEST', 'game:final'));
    check(f.championNames.join() === 'ada' && f.standings.map((s) => `${s.nickname}:${s.score}:${s.sessionPointsAwarded}`).join() === 'ada:60:1300,bruno:25:625', 'a zero di vita finisce: 1000 e 500, più 5 punti per ogni punto di vita tolto');
    check(/35 di vita su 60, dopo 4 domande/.test(f.note), f.note);
    check(r.sessionStats.get('ada').correct === 3 && r.sessionStats.get('bruno').wrong === 3, 'le statistiche della serata contano anche il duello');
    r.dropMatch();
  }

  // ---- 8. Chi esce ---------------------------------------------------------------------------------------------
  {
    const r = stanza(2);
    const io = fakeIo();
    parti(r, io);
    await fase(r, 'pick');
    r.leaveMatch('bruno');
    check(r.paused && r.paused.kind === 'soli', 'se uno esce il duello si ferma e lo aspetta');
    const prima = io.sent.length;
    r.returnToMatch('bruno');
    check(!r.paused && r.duel.phase === 'pick' && io.sent.slice(prima).some((e) => e.dove === 'ada' && e.name === 'duel:state' && e.payload.resumed && e.payload.sides), 'torna e si riprende da lì');
    r.leaveMatch('bruno'); r.goOnAlone('ada');
    const f = await until(() => io.last('TEST', 'game:final'));
    check(f && f.championNames.join() === 'ada' && /bruno ha lasciato/.test(f.note), 'se l\'altro non vuole aspettare, vince chi è rimasto');
    r.dropMatch();
  }
  {
    const r = stanza(2);
    const io = fakeIo();
    parti(r, io);
    for (let i = 0; i < 3; i++) { await domanda(r, []); if (i === 2) r.duel.games = ['sequenza']; pronti(r); }
    await fase(r, 'brief'); r.duelUnderstood('ada'); r.duelUnderstood('bruno'); await fase(r, 'play');
    r.duelResult('ada', { take: 1, ms: 900, taps: [] });
    r.resumeFor(io, 'bruno');
    const s = io.last('bruno');
    check(s.resumed && s.game.setup.seq.length === 4 && s.game.doneIds.join() === 'ada', 'ricaricando la pagina a metà minigioco lo si ritrova');
    r.dropMatch();
  }

  // ---- 9. In più di due: chi vince resta ---------------------------------------------------------------------------
  {
    const r = stanza(4);
    r.duelKing = 'clara'; r.duelTimes = new Map([['clara', 2], ['ada', 1], ['bruno', 1]]);
    check(r.pickDuelists().join() === 'clara,dino', 'chi ha vinto resta, e lo sfida chi ha duellato di meno');
    const io = fakeIo();
    parti(r, io);
    await fase(r, 'pick');
    check(r.requiredReadyIds.sort().join() === 'clara,dino' && io.last('ada').sides.length === 2 && !io.last('ada').options, 'gli altri guardano, senza premere niente');
    check(chiama(r, 'duelAnswer', 'ada', { answerIndex: 0 }).error, 'e non possono rispondere');
    r.dropMatch();
  }

  // ---- 10. Partite intere, con chi ne sa di più e chi di meno -------------------------------------------------------
  {
    const durate = [];
    await Promise.all(Array.from({ length: 40 }, async (_, i) => {
      const r = stanza(2, { duelLife: 100 }, { intro: 0, ko: 0, again: 0 });
      const io = fakeIo();
      parti(r, io);
      await until(() => {
        const d = r.duel;
        if (!d) return true;
        if (d.phase === 'pick') chiama(r, 'duelPick', d.pickerId, { choice: 0, sabotage: d.round % 4 === 0 ? r.duelSide(d.pickerId).sabotages[0] : null });
        if (d.phase === 'question') d.ids.forEach((id) => { if (!r.currentAnswers.has(id)) chiama(r, 'duelAnswer', id, { answerIndex: Math.random() < (id === 'ada' ? 0.6 : 0.5) ? d.question.correctIndex : 9 % 4, ms: Math.random() * 10 }); });
        if (d.phase === 'brief') d.ids.forEach((id) => r.duelUnderstood(id));
        if (d.phase === 'play') d.ids.forEach((id) => r.duelResult(id, { take: d.game.take, ms: 150 + Math.random() * 9000, taps: (d.game.setup.seq || []).slice(0, 2 + Math.floor(Math.random() * 5)) }));
        if (['hit', 'prize'].includes(d.phase)) { durate[i] = d.round; pronti(r); }
        return false;
      }, 40000);
      if (!io.last('TEST', 'game:final')) check(false, `partita ${i} non finita`);
      r.dropMatch();
    }));
    durate.sort((a, b) => a - b);
    check(durate.length === 40 && durate[39] <= 40, `40 duelli interi con 100 di vita: di solito ${durate[20]} domande, da ${durate[0]} a ${durate[39]}`);
    const g = stanza(2, { duelLife: 7 });
    check(g.duelLife === 100, 'la vita si sceglie solo tra quelle proposte');
    check(LATE_HIT > HIT && LATE_ROUND > 3, 'alla lunga i colpi pesano di più');
  }

  console.log(failed ? `\n${failed} FALLITI` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
