// Test del tempo per rispondere e del rientro col nome a partita in corso. Senza server: `io` è
// finto e registra ciò che verrebbe inviato.
const { GameRoom, nameKey } = require('../server/lib/GameRoom');

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(15); }
  return null;
}
function fakeIo() {
  const sent = [];
  return {
    sent,
    to: (target) => ({ emit: (name, payload) => sent.push({ target, name, payload }) }),
    last: (name) => sent.filter((e) => e.name === name).pop()?.payload,
    count: (name) => sent.filter((e) => e.name === name).length,
  };
}
const room = (names, settings = {}) => {
  const r = new GameRoom('TEST', names[0], settings);
  names.forEach((n) => r.addPlayer(n, n));
  return r;
};
const drop = (r, id, ago = 0) => {
  const p = r.players.get(id);
  r.markDisconnected(p);
  p.disconnectedAt -= ago;
  r.reviewPause();
};
const LONG = 61000; // oltre la tolleranza

(async () => {
  // ---- 1. Tempo per rispondere ----------------------------------------------------
  {
    const secondi = (v) => new GameRoom('T', 'a', { answerSeconds: v }).answerSeconds;
    check([undefined, 10, 20, 30, '20'].map(secondi).join() === '10,10,20,30,20', 'si sceglie tra 10, 20 e 30 secondi, di base 10');
    check([0, 5, 15, 999, 'x', null].map(secondi).join() === '10,10,10,10,10,10', 'un valore inventato torna a 10');
    for (const s of [20, 30]) {
      const r = room(['ada', 'bruno'], { answerSeconds: s });
      const io = fakeIo();
      r.run(io);
      await until(() => r.acceptingAnswers);
      check(io.last('game:question').timeLimitMs === s * 1000 && [...r.clock.timers].some((t) => t.deadline && t.total === s * 1000), `torneo: ${s} secondi, sullo schermo e per davvero`);
      r.dropMatch();
      const e = room(['ada', 'bruno', 'carla'], { answerSeconds: s });
      const io2 = fakeIo();
      e.state = 'elimination';
      e.runElimination(io2, ['ada', 'bruno', 'carla']);
      check(io2.last('game:question').timeLimitMs === s * 1000 && [...e.clock.timers].some((t) => t.total === s * 1000), `eliminazione: ${s} secondi`);
      e.dropMatch();
    }
    const r = room(['ada', 'bruno', 'carla'], { answerSeconds: 30 });
    r.changeGame(fakeIo(), { mode: 'classic', answerSeconds: 20 });
    check(r.publicSummary().answerSeconds === 20, 'cambiando gioco si può cambiare anche il tempo');
  }

  // ---- 2. Il nome ---------------------------------------------------------------------
  {
    check(nameKey(' Fabio ') === nameKey('fabio') && nameKey('Fabio') !== nameKey('Fabia'), 'maiuscole e spazi attorno non fanno un altro nome');
    const r = room(['Ada', 'Fabio', 'Carla']);
    const io = fakeIo();
    r.run(io);
    await until(() => r.acceptingAnswers);
    r.players.get('Fabio').score = 7;
    check(!r.canComeBack('Fabio'), 'finché Fabio è collegato il suo posto non è di nessun altro');
    check(!r.reconnectPlayer('x', { nickname: 'Fabio', isLive: () => true, revive: true }), 'e nessuno può prenderglielo');
    drop(r, 'Fabio', LONG);
    check(r.canComeBack('fabio') && !r.canComeBack('Giulio'), 'caduto da un pezzo: chi si presenta come Fabio può rientrare, Giulio no');
    r.currentEligibleIds.splice(r.currentEligibleIds.indexOf('Fabio'), 1); // la domanda è partita senza di lui
    const back = r.reconnectPlayer('nuovo-telefono', { nickname: 'fabio', revive: true });
    check(back.player.id === 'Fabio' && back.player.score === 7 && back.player.nickname === 'Fabio', 'ritrova il suo posto e i suoi punti');
    check(r.currentEligibleIds.includes('Fabio') && r.isPlaying(back.player), 'e può rispondere anche alla domanda aperta');
    r.dropMatch();
  }

  // ---- 3. Uscito dalla stanza di sua volontà ----------------------------------------------
  {
    const r = room(['Ada', 'Fabio', 'Carla', 'Dario']);
    const io = fakeIo();
    r.run(io);
    await until(() => r.acceptingAnswers);
    r.players.get('Fabio').score = 4;
    r.leaveSession('Fabio');
    check(r.canComeBack('Fabio'), 'chi esce dalla stanza può ripensarci');
    check(!r.reconnectPlayer('x', { nickname: 'Fabio' }), 'ma non ce lo riporta un rientro automatico');
    const back = r.reconnectPlayer('x', { nickname: 'Fabio', revive: true });
    check(back && !back.player.gone && !back.player.leftMatch && back.player.score === 4, 'tornando apposta è di nuovo in gara, con i suoi punti');

    // Se intanto gli altri hanno ricominciato, il posto non c'è più ma il nome sì.
    r.leaveSession('Fabio');
    r.sessionScores.set('Fabio', 500);
    await r.finish(io, ['Ada', 'Carla', 'Dario']);
    r.dropMatch();
    r.startNextMatch(io);
    await until(() => r.acceptingAnswers);
    check(!r.players.has('Fabio') && r.canComeBack('fabio') && !r.canComeBack('Zeno'), 'cominciata un\'altra partita, il suo nome vale ancora');
    const f = r.comeBack('p-nuovo', 'fabio', { socketId: 's' });
    check(f.nickname === 'Fabio' && r.sessionScoreboard().filter((x) => nameKey(x.nickname) === 'fabio').length === 1 && r.sessionScores.get('Fabio') === 500, 'e ritrova i punti della serata, senza doppioni');
    check(r.requiredReadyIds.includes('p-nuovo') && r.currentEligibleIds.includes('p-nuovo'), 'nel torneo gioca da subito');
    r.leaveSession('p-nuovo');
    r.players.delete('p-nuovo');
    r.state = 'elimination';
    r.activeCompetitorIds = new Set(['Ada', 'Carla']);
    const g = r.comeBack('p-tardi', 'Fabio', { socketId: 's2' });
    check(g.eliminated && r.isSpectator(g), 'a eliminazione cominciata invece guarda');
    r.dropMatch();
  }

  // ---- 4. Rimasto uno solo perché gli altri sono caduti ---------------------------------------
  {
    const r = room(['ada', 'bruno'], { mode: 'brainfight' });
    const io = fakeIo();
    r.run(io);
    await until(() => r.bfScores);
    drop(r, 'bruno');
    check(!r.paused, 'caduto da poco: la partita lo aspetta senza fermarsi');
    drop(r, 'bruno', LONG);
    check(r.paused?.kind === 'soli' && io.last('match:paused').lost.join() === 'bruno' && !io.last('match:paused').out.length, 'oltre il minuto la partita si ferma, invece di dare la vittoria a chi è rimasto');
    r.reconnectPlayer('x', { nickname: 'Bruno', revive: true });
    check(!r.paused, 'se rientra si riparte');
    drop(r, 'bruno', LONG);
    check(r.goOnAlone('ada') && !r.paused, 'e chi è rimasto può sempre andare avanti senza di lui');
    r.reviewPause();
    check(!r.paused, 'senza che si rifermi');
    r.dropMatch();
  }

  // ---- 5. Non è rimasto collegato nessuno --------------------------------------------------------
  {
    const r = room(['ada', 'bruno', 'carla']);
    const io = fakeIo();
    r.run(io);
    await until(() => r.acceptingAnswers);
    const domanda = r.currentQuestion.id;
    ['ada', 'bruno', 'carla'].forEach((n) => drop(r, n));
    check(r.paused?.kind === 'vuota' && r.clock.paused, 'caduti tutti insieme: il tempo si ferma subito');
    r.reconnectPlayer('x', { nickname: 'bruno' });
    check(!r.paused && r.currentQuestion.id === domanda && r.acceptingAnswers, 'era solo la rete: al primo che torna si riparte');
    check(r.requiredReadyIds.length === 3, 'e gli altri hanno ancora il loro minuto');

    drop(r, 'bruno');
    check(r.paused?.kind === 'vuota', 'di nuovo nessuno');
    r.paused.since -= LONG;
    r.playerList.forEach((p) => { p.disconnectedAt -= LONG; });
    const b = r.reconnectPlayer('y', { nickname: 'bruno' }).player;
    check(r.paused?.kind === 'tutti' && b.leftMatch && r.currentQuestion.id === domanda, 'dopo un pezzo invece chi torna aspetta gli altri fuori, a partita ferma');
    check(r.progress().players.map((p) => `${p.id} ${p.status}`).sort().join() === 'ada disconnesso,bruno fuori,carla disconnesso', 'e vede chi è già tornato');
    r.reconnectPlayer('z', { nickname: 'ada' });
    check(r.resumeMatch(io) && !r.paused && r.acceptingAnswers, 'tornato il secondo si può riprendere');
    r.dropMatch();
  }

  // ---- 6. Chi manca a fine torneo resta in classifica --------------------------------------------
  {
    const r = room(['ada', 'bruno', 'carla', 'dario']);
    const io = fakeIo();
    r.io = io;
    r.state = 'phase1';
    [5, 4, 9, 1].forEach((s, i) => { r.playerList[i].score = s; });
    drop(r, 'carla', LONG);
    r.finishPhase1AndStartElimination(io);
    const fine = io.last('phase1:end');
    check(fine.qualifiers.join() === 'ada,bruno' && fine.standings.map((p) => p.id).join() === 'ada,bruno,dario,carla', 'passa chi c\'è, chi manca sta in fondo ma non sparisce');
    r.dropMatch();
  }

  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
