// Test della partita che si ferma, riprende e cambia gioco, e del taglio del torneo. Senza server:
// `io` è finto e registra ciò che verrebbe inviato.
const { GameRoom } = require('../server/lib/GameRoom');
const { MatchClock } = require('../server/lib/MatchClock');
const questionBank = require('../server/lib/QuestionBank');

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
const right = (r, id) => r.submitAnswer(id, r.currentQuestion.correctIndex);
const wrong = (r, id) => r.submitAnswer(id, (r.currentQuestion.correctIndex + 1) % 4);

(async () => {
  // ---- 1. L'orologio -----------------------------------------------------------
  {
    const c = new MatchClock();
    const t0 = Date.now();
    const attesa = c.wait(120).then(() => Date.now() - t0);
    let scaduto = 0;
    c.after(100, () => { scaduto = Date.now() - t0; }, { deadline: true });
    await sleep(60);
    c.pause();
    await sleep(200);
    check(!scaduto, 'a orologio fermo non scade niente');
    c.resume();
    const tot = await attesa;
    check(tot >= 300 && tot < 420, `alla ripresa manca quello che mancava (${tot} ms invece di 320)`);
    await until(() => scaduto);
    check(scaduto >= 355 && scaduto < 460, `ma a chi deve rispondere si ridà tempo (${scaduto} ms invece di 300)`);
    let mai = false;
    c.after(20, () => { mai = true; });
    c.stop();
    await sleep(60);
    check(!mai, 'fermato per sempre, non fa più partire niente');
  }

  // ---- 2. Taglio del torneo: passano tutti i pari ----------------------------------
  {
    const taglio = async (punti) => {
      const nomi = punti.map((_, i) => 'g' + (i + 1));
      const r = room(nomi);
      const io = fakeIo();
      nomi.forEach((n, i) => { r.players.get(n).score = punti[i]; });
      r.state = 'phase1';
      r.finishPhase1AndStartElimination(io);
      const passano = io.last('phase1:end').qualifiers.join();
      r.dropMatch();
      return passano;
    };
    check(await taglio([9, 7, 5, 3, 2, 1]) === 'g1,g2,g3', 'senza pari passa la metà migliore');
    check(await taglio([9, 7, 5, 5, 5, 1]) === 'g1,g2,g3,g4,g5', 'chi è pari con l\'ultimo che passa, passa');
    check(await taglio([9, 7, 7, 5, 5, 1]) === 'g1,g2,g3', 'un pari sotto il taglio non cambia niente');
    check(await taglio([4, 4, 4, 4]) === 'g1,g2,g3,g4', 'tutti pari: passano tutti');
    check(await taglio([2, 8]) === 'g2,g1', 'in due passano in due');
  }

  // ---- 3. Escono tutti a metà domanda, poi si riprende --------------------------------
  {
    const r = room(['ada', 'bruno', 'carla'], { mode: 'classic' });
    const io = fakeIo();
    r.run(io);
    await until(() => r.acceptingAnswers);
    const domanda = r.currentQuestion.id;
    right(r, 'ada');
    r.leaveMatch('ada');
    check(!r.paused, 'ne esce uno su tre: si va avanti');
    r.leaveMatch('bruno');
    check(r.paused?.kind === 'soli' && io.last('match:paused').out.join() === 'ada,bruno', 'rimasto uno solo la partita si ferma, e gli si dice chi è uscito');
    r.leaveMatch('carla');
    check(r.paused.kind === 'tutti' && r.progress().paused === 'tutti' && !r.progress().inside.length, 'usciti tutti, decide chi conduce');
    await sleep(300);
    check(r.acceptingAnswers && io.count('game:questionResult') === 0, 'intanto la domanda resta aperta e il tempo fermo');
    r.returnToMatch('bruno');
    check(r.paused.kind === 'tutti', 'da qui non se ne esce rientrando uno alla volta');
    r.leaveMatch('bruno');
    check(r.changeGame(io, {}) !== false && r.state === 'lobby', '(e si può cambiare gioco)');
    check(!r.acceptingAnswers && r.matchNumber === 1 && !r.sessionBoardSoFar().length, 'la partita interrotta non conta e non dà punti serata');
    await sleep(300);
    check(io.count('game:questionResult') === 0, 'e non va avanti da sola di nascosto');
    check(Boolean(domanda) && r.memory.inSession(domanda), 'ma le sue domande non torneranno');

    const r2 = room(['ada', 'bruno', 'carla'], { mode: 'classic' });
    const io2 = fakeIo();
    r2.run(io2);
    await until(() => r2.acceptingAnswers);
    const d2 = r2.currentQuestion.id;
    right(r2, 'ada');
    ['ada', 'bruno', 'carla'].forEach((n) => r2.leaveMatch(n));
    await sleep(400);
    const riprese = io2.count('game:resume');
    check(r2.resumeMatch(io2) && !r2.paused && r2.requiredReadyIds.length === 3, 'riprendendo rientrano tutti');
    check(io2.count('game:resume') === riprese + 3, 'e ognuno si rivede disegnare la partita');
    const q = io2.sent.filter((e) => e.target === 'bruno' && e.name === 'game:question').pop().payload;
    check(q.id === d2 && !q.frozen && q.timeLimitMs > 7900 && q.timeLimitMs <= 10000, `la domanda è la stessa, col tempo per rispondere (${q.timeLimitMs} ms)`);
    check(io2.sent.filter((e) => e.target === 'ada' && e.name === 'game:question').pop().payload.yourAnswerIndex === questionBank.getAll().find((x) => x.id === d2).correctIndex, 'chi aveva già risposto ritrova la sua risposta');
    right(r2, 'bruno'); wrong(r2, 'carla');
    await until(() => io2.count('game:questionResult'));
    const punti = r2.scoreboard().map((p) => `${p.id}${p.score}`).join();
    check(punti === 'ada2,bruno2,carla-1', `e i punti sono quelli giusti (${punti})`);
    r2.dropMatch();
  }

  // ---- 4. L'ultimo rimasto dentro ----------------------------------------------------
  {
    const r = room(['ada', 'bruno']);
    const io = fakeIo();
    r.run(io);
    await until(() => r.acceptingAnswers);
    r.leaveMatch('ada');
    check(r.paused?.kind === 'soli' && io.last('match:paused').canGoOn.join() === 'bruno', 'in due, se uno esce la partita si ferma');
    check(!r.goOnAlone('ada') && r.paused, 'chi è fuori non può farla ripartire');
    r.returnToMatch('ada');
    check(!r.paused && r.acceptingAnswers, 'se rientra si riparte');
    r.leaveMatch('ada');
    check(r.goOnAlone('bruno') && !r.paused, 'chi è rimasto può continuare da solo');
    r.reviewPause();
    check(!r.paused, 'e la partita non si riferma per la stessa persona');
    r.leaveMatch('bruno');
    check(r.paused?.kind === 'tutti', 'finché non esce anche lui');
    r.dropMatch();
  }

  // ---- 5. Eliminazione: chi esce per primo non viene eliminato dalla pausa ---------------
  {
    const r = room(['ada', 'bruno', 'carla', 'dario']);
    const io = fakeIo();
    r.io = io;
    r.state = 'elimination';
    const corsa = r.runElimination(io, ['ada', 'bruno', 'carla', 'dario']);
    await until(() => r.acceptingAnswers);
    r.leaveMatch('ada');
    wrong(r, 'dario'); right(r, 'bruno'); right(r, 'carla');
    await until(() => r.players.get('ada').eliminated);
    check(r.players.get('dario').eliminated, 'ada esce e il round la elimina, dario sbaglia');
    ['bruno', 'carla', 'dario'].forEach((n) => r.leaveMatch(n));
    check(r.paused.kind === 'tutti' && !r.players.get('ada').eliminated && r.players.get('dario').eliminated, 'usciti tutti: ada è di nuovo in gara, dario resta eliminato');
    r.resumeMatch(io);
    await until(() => r._readyWatcher);
    ['bruno', 'carla', 'ada'].forEach((n) => r.markReady(n));
    await until(() => r.acceptingAnswers, 25000);
    check([...r.activeCompetitorIds].sort().join() === 'ada,bruno,carla', 'e al round dopo risponde con gli altri');
    wrong(r, 'ada'); right(r, 'bruno'); wrong(r, 'carla');
    const ordine = await corsa;
    check(ordine[0] === 'bruno' && ordine.length === 4 && new Set(ordine).size === 4, `nella classifica compaiono tutti una volta sola (${ordine.join()})`);
    r.dropMatch();
  }

  // ---- 6. Impostore: chi esce per primo recupera il suo turno -------------------------------
  {
    const nomi = ['ada', 'bruno', 'carla', 'dario', 'elsa'];
    const r = room(nomi, { mode: 'impostor', impostorGiri: 1 });
    const io = fakeIo();
    r.impostorTimings = { word: 4000, vote: 3000, rps: 100, guess: 100, reveal: 5, intro: 5 };
    r.run(io);
    await until(() => r.impostorRound?.currentPlayerId);
    const primo = r.impostorRound.currentPlayerId;
    r.leaveMatch(primo);
    await sleep(20);
    const secondo = r.impostorRound.currentPlayerId;
    check(secondo !== primo, 'esce chi è di turno: tocca al prossimo');
    nomi.filter((n) => n !== primo).forEach((n) => r.leaveMatch(n));
    await sleep(60);
    check(r.impostorRound.phase === 'words' && r.paused.kind === 'tutti', 'escono tutti nello stesso istante: la manche resta dov\'è');
    r.resumeMatch(io);
    const ordine = [];
    for (let i = 0; i < 5; i++) {
      const chi = await until(() => r.impostorRound.phase === 'words' && !ordine.includes(r.impostorRound.currentPlayerId) && r.impostorRound.currentPlayerId);
      if (!chi) break;
      ordine.push(chi);
      r.submitImpostorWord(chi, 'parola' + 'abcde'[i]);
      await sleep(10);
    }
    check(ordine.length === 5 && ordine.indexOf(primo) > 0, `alla ripresa parlano tutti e cinque, anche chi era uscito nel suo turno (${ordine.join()})`);
    const chiave = r.impostorRound.wordKey;
    nomi.forEach((n) => r.leaveMatch(n));
    r.changeGame(io, { mode: 'rush' });
    check(io.last('session:seen').keys.includes(chiave), 'la parola di una manche interrotta non torna più nella serata');
    check(!r.impostorRound && r.mode === 'rush', 'e dell\'Impostore non resta niente');
  }

  // ---- 7. Cambiare gioco tenendo i punti della serata ----------------------------------------
  {
    const r = room(['ada', 'bruno', 'carla'], { mode: 'impostor', impostorGiri: 1, categories: [] });
    const io = fakeIo();
    check(/almeno in 5 e siete in 3/.test(r.whyNotStart()), 'in tre l\'Impostore non parte, e si dice perché');
    r.players.get('ada').score = 5;
    await r.finish(io, ['ada', 'bruno', 'carla']);
    check(r.changeGame(io, { mode: 'brainfight', winningScore: 1, categories: ['Matematica', 'Inventata'] }), 'a partita finita si cambia gioco');
    check(r.state === 'lobby' && r.mode === 'brainfight' && r.winningScore === 1 && r.categories.join() === 'Matematica', 'con le nuove scelte, controllate come alla creazione');
    check(r.matchNumber === 2 && r.players.get('ada').score === 0, 'la prossima è la partita 2, e si riparte da zero');
    check(r.publicSummary().sessionBoard.map((p) => p.sessionScore).join() === '1000,500,250', 'ma i punti della serata sono ancora lì');
    check(r.changeGame(io, { mode: 'classic' }) && r.matchNumber === 2, 'ci si può ripensare: la partita resta la 2');
    r.addPlayer('dario', 'dario');
    check(r.publicSummary().sessionBoard.map((p) => p.nickname).join() === 'ada,bruno,carla,dario', 'chi arriva adesso entra in classifica da zero');
    r.removePlayer('dario');
    check(r.publicSummary().sessionBoard.length === 3, 'e se va via prima di giocare non lascia tracce');
    r.run(io);
    await until(() => r.acceptingAnswers);
    check(!r.changeGame(io, { mode: 'rush' }) && r.mode === 'classic', 'a partita in corso invece non si cambia');
    r.leaveMatch('ada'); r.leaveMatch('bruno');
    check(!r.changeGame(io, { mode: 'rush' }), 'nemmeno se dentro è rimasto uno solo');
    await r.finish(io, ['ada', 'bruno', 'carla']);
    r.dropMatch();
    check(r.sessionBoardSoFar()[0].sessionScore === 2000, 'e i punti di giochi diversi si sommano');
  }

  // ---- 8. Chi non c'era quando sono usciti tutti -----------------------------------------------
  {
    const r = room(['ada', 'bruno', 'carla']);
    const io = fakeIo();
    r.run(io);
    await until(() => r.acceptingAnswers);
    const carla = r.players.get('carla');
    r.markDisconnected(carla);
    r.leaveMatch('ada'); r.leaveMatch('bruno');
    check(r.paused.kind === 'soli', 'caduta da poco, carla conta ancora come dentro');
    carla.disconnectedAt -= 61000;
    r.reviewPause();
    check(r.paused.kind === 'tutti', 'passato il minuto di tolleranza non blocca più la scelta');
    r.reconnectPlayer('filo-nuovo', { token: carla.token });
    check(carla.leftMatch && r.paused.kind === 'tutti', 'se torna, raggiunge gli altri fuori');
    r.leaveSession('carla');
    r.resumeMatch(io);
    check(!r.paused && r.requiredReadyIds.join() === 'ada,bruno', 'chi se n\'è andato per sempre non viene riportato dentro');
    r.dropMatch();
  }

  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
