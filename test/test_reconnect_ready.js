// Test di GameRoom senza avviare il server: `io` è finto e registra ciò che verrebbe inviato.
// Copre le due correzioni: chi deve premere "Pronto" e cosa succede a chi rientra.
const { GameRoom } = require('../server/lib/GameRoom');

function fakeIo() {
  const sent = [];
  return {
    sent,
    to(target) {
      return { emit: (name, payload) => sent.push({ target, name, payload }) };
    },
    for(target) {
      return sent.filter((e) => e.target === target);
    },
  };
}

function room(nicks) {
  const r = new GameRoom('TEST', 'sock-' + nicks[0], {});
  nicks.forEach((n, i) => r.addPlayer('sock-' + n, n));
  return r;
}

let failed = 0;
const check = (cond, msg) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) failed++;
};

// ---- 1. Il "Pronto" riguarda solo chi è in gara ---------------------------
{
  const r = room(['ada', 'bruno', 'clara']);
  check(r.requiredReadyIds.length === 3, 'in fase 1 devono premere Pronto tutti e tre');

  // Clara viene eliminata: da qui in poi è spettatrice.
  r.activeCompetitorIds = new Set(['sock-ada', 'sock-bruno']);
  check(r.requiredReadyIds.length === 2, 'dopo un\'eliminazione si aspettano solo i due superstiti');
  check(r.isSpectator(r.players.get('sock-clara')), 'chi è fuori risulta spettatore');

  r.markReady('sock-clara');
  check(r.readyPlayers.size === 0, 'il clic di uno spettatore non viene conteggiato');

  r.markReady('sock-ada');
  r.markReady('sock-bruno');
  const st = r.readyStatusPayload();
  check(st.ready === 2 && st.total === 2, 'con i due superstiti pronti il conteggio è 2/2');
  check(!st.requiredIds.includes('sock-clara'), 'il client non riceve lo spettatore tra chi deve premere');

  // Chi abbandona la partita non blocca comunque nessuno.
  const r2 = room(['ada', 'bruno']);
  r2.players.get('sock-bruno').leftMatch = true;
  check(r2.requiredReadyIds.length === 1, 'chi ha abbandonato la partita non viene atteso');
}

// ---- 2. Chi rientra ritrova tutto: l'identità non dipende dalla connessione ----
{
  const r = room(['ada', 'bruno']);
  const ada = r.players.get('sock-ada');
  r.currentEligibleIds = ['sock-ada', 'sock-bruno'];
  r.bfScores = new Map([['sock-ada', 2], ['sock-bruno', 1]]);
  r.readyPlayers.add('sock-ada');
  r.currentAnswers.set('sock-ada', { answerIndex: 2, elapsedMs: 900 });
  ada.score = 7;

  r.markDisconnected(ada);
  const back = r.reconnectPlayer('filo-nuovo', { token: ada.token });

  check(Boolean(back) && back.player === ada, 'il posto si riprende col gettone, ed è la stessa scheda');
  check(ada.id === 'sock-ada' && ada.socketId === 'filo-nuovo', 'cambia la connessione, non l\'identità');
  check(r.players.size === 2, 'nessun doppione in elenco');
  check(ada.connected && ada.score === 7, 'collegato, con i suoi punti');
  check(r.currentAnswers.has(ada.id) && r.readyPlayers.has(ada.id) && r.bfScores.get(ada.id) === 2,
    'risposta data, "Pronto" e punti della sfida finale sono ancora suoi');

  r.markDisconnected(ada);
  check(r.reconnectPlayer('altro-telefono', { nickname: 'ADA' }).player === ada, 'senza gettone, un posto vuoto si riprende col nome');
  check(r.reconnectPlayer('intruso', { nickname: 'ada' }) === null, 'ma un posto occupato no: col solo nome non si scalza nessuno');
}

// ---- 3. La scheda torna prima che il server si accorga che era caduta ---------
{
  const r = room(['ada', 'bruno']);
  const ada = r.players.get('sock-ada');
  check(ada.connected === true, 'premessa: per il server la vecchia connessione è ancora aperta');
  const back = r.reconnectPlayer('filo-nuovo', { token: ada.token, isLive: () => true });
  check(back && back.player === ada && back.replaced === 'sock-ada', 'col gettone il posto è suo lo stesso, e la vecchia connessione va chiusa');
  check(r.players.size === 2, 'e non compare due volte (era il doppione visto in sala d\'attesa)');

  check(r.reconnectPlayer('scheda-nuova', { token: ada.token, isLive: () => true, onlyIfFree: true }) === null,
    'una scheda nuova dello stesso browser non scalza quella che sta giocando');
  check(r.reconnectPlayer('scheda-nuova', { nickname: 'bruno', isLive: (id) => id !== 'sock-bruno' }).player.nickname === 'bruno',
    'browser chiuso di colpo: se la connessione è morta il posto si riprende subito');
}

// ---- 4. Ripristino della schermata --------------------------------------
{
  const r = room(['ada', 'bruno']);
  r.state = 'phase1';
  r.acceptingAnswers = true;
  r.currentEligibleIds = ['sock-ada', 'sock-bruno'];
  r.rememberStep('game:question', { text: 'Domanda?', answers: ['a', 'b', 'c', 'd'], timeLimitMs: 10000 }, 10000);
  r.resumeStep[0].ts = Date.now() - 4000; // sono passati 4 secondi
  r.currentAnswers.set('sock-ada', { answerIndex: 1, elapsedMs: 500 });

  const io = fakeIo();
  r.resumeFor(io, 'sock-ada');
  const mine = io.for('sock-ada');
  const q = mine.find((e) => e.name === 'game:question');

  check(mine[0].name === 'game:resume', 'il rientro comincia con game:resume');
  check(Boolean(q), 'la domanda in corso viene rimandata a chi rientra');
  check(q.payload.timeLimitMs > 5000 && q.payload.timeLimitMs <= 6000, 'il timer riparte dal tempo che resta davvero, non da capo');
  check(q.payload.frozen === false, 'con la domanda ancora aperta si può rispondere');
  check(q.payload.yourAnswerIndex === 1, 'la risposta già data torna evidenziata');
  check(mine[mine.length - 1].name === 'game:readyStatus', 'e si chiude con lo stato della pausa');

  // Stessa scena, ma la domanda si è chiusa nel frattempo.
  r.acceptingAnswers = false;
  r.appendStep('game:questionResult', { correctIndex: 0 });
  const io2 = fakeIo();
  r.resumeFor(io2, 'sock-ada');
  const q2 = io2.for('sock-ada').find((e) => e.name === 'game:question');
  check(q2.payload.frozen === true && q2.payload.timeLimitMs === 0, 'a domanda chiusa la si vede congelata, senza timer');
  check(io2.for('sock-ada').some((e) => e.name === 'game:questionResult'), 'e si vede anche l\'esito, con il pulsante Pronto');
}

// ---- 5. Lo spettatore che rientra non trova niente da premere ------------
{
  const r = room(['ada', 'bruno']);
  r.state = 'elimination';
  r.activeCompetitorIds = new Set(['sock-bruno']); // ada è stata eliminata
  const io = fakeIo();
  r.resumeFor(io, 'sock-ada');
  const resume = io.for('sock-ada').find((e) => e.name === 'game:resume');
  const ready = io.for('sock-ada').find((e) => e.name === 'game:readyStatus');
  check(resume.payload.spectator === true, 'chi rientra da eliminato viene marcato spettatore');
  check(!ready.payload.requiredIds.includes('sock-ada'), 'e non compare tra chi deve premere Pronto');

  // Ma se nel frattempo parte una partita nuova, torna giocatore.
  r.state = 'finished';
  r.startNextMatch({ to: () => ({ emit: () => {} }) });
  check(r.activeCompetitorIds === null, 'con la partita nuova nessuno è più spettatore');
  check(r.requiredReadyIds.length === 2, 'e tutti tornano a dover premere Pronto');
}

// ---- 6. Chi può avviare la partita ----------------------------------------
{
  const r = room(['ada', 'bruno', 'clara']);
  const ada = r.players.get('sock-ada');
  const vede = (id) => r.publicSummary().players.find((p) => p.id === id);
  check(vede('sock-ada').isHost && vede('sock-ada').isOwner, 'avvia chi ha creato la stanza');

  r.markDisconnected(ada);
  r.changed();
  check(r.players.has('sock-ada') && vede('sock-ada').connected === false, 'se la sua scheda si addormenta il posto resta, segnato come disconnesso');
  check(r.hostId === 'sock-ada', 'e il ruolo resta suo');

  ada.disconnectedAt = Date.now() - 10 * 60000; // manca da un pezzo
  r.changed();
  check(r.hostId === 'sock-bruno', 'se manca a lungo lo sostituisce il primo presente, così gli altri possono giocare');
  check(vede('sock-ada').isOwner && !vede('sock-bruno').isOwner, 'ma la stanza resta di chi l\'ha creata');

  r.reconnectPlayer('filo-nuovo', { token: ada.token });
  check(r.hostId === 'sock-ada', 'e quando torna può di nuovo avviare lui');

  // Anche se il posto era scaduto del tutto: il gettone basta.
  const token = ada.token;
  r.removePlayer('sock-ada');
  check(r.hostId === 'sock-bruno', 'posto scaduto: avvia un altro');
  const dinuovo = r.addPlayer('ada-bis', 'ada', { token });
  check(r.hostId === dinuovo.id, 'chi ha creato la stanza la ritrova sua anche dopo');

  r.leaveSession(dinuovo.id);
  check(r.hostId === 'sock-bruno' && vede('sock-bruno').isOwner, 'se invece esce di sua volontà, il ruolo passa di mano per davvero');
  check(!r.players.has(dinuovo.id), 'e il suo posto si libera subito');
}

// ---- 7. Cinque schede: quelle dietro dormono, e si comincia lo stesso ---------
{
  const r = room(['ada', 'bruno', 'clara', 'dario', 'elena']);
  ['bruno', 'clara', 'dario', 'elena'].forEach((n) => {
    const p = r.players.get('sock-' + n);
    r.markDisconnected(p);
    p.disconnectedAt = Date.now() - 2 * 60000; // addormentate da due minuti
  });
  check(r.playerList.filter((p) => r.isPresent(p)).length === 1, 'premessa: per il gioco ci sarebbe solo la scheda davanti');
  r.state = 'phase1';
  r.renewGrace();
  check(r.playerList.every((p) => r.isPresent(p)), 'all\'avvio tutte hanno il tempo di risvegliarsi');

  // E durante la partita: la scheda che si guarda garantisce per le altre dello stesso browser.
  const [ada, bruno, clara] = r.playerList;
  [bruno, clara].forEach((p) => { p.disconnectedAt = Date.now() - 10 * 60000; });
  check(!r.isPresent(bruno), 'premessa: dopo dieci minuti il gioco non lo aspetterebbe più');
  r.vouchFor([bruno.token]);
  check(r.isPresent(bruno) && !r.isPresent(clara), 'finché una scheda sorella è sveglia chi dorme resta in partita, e solo lui');
  check(r.publicSummary().players[1].asleep === true && ada.connected, 'e in elenco risulta in pausa, non disconnesso');
  r.reconnectPlayer('filo-nuovo', { token: bruno.token });
  check(r.publicSummary().players[1].asleep === false, 'risvegliandosi torna normale');
  r.playerList.forEach((p) => r.clearTimers(p));
}

// ---- 8. Uscire dalla partita, seguirla da fuori e rientrare --------------------
{
  const r = room(['ada', 'bruno', 'clara']);
  let avvisi = 0;
  r.onProgress = () => { avvisi++; };
  r.state = 'phase1';
  r.setStage({ kind: 'phase1', index: 3, total: 10 });
  r.players.get('sock-bruno').score = 5;

  r.leaveMatch('sock-ada');
  const fuori = r.progress();
  check(avvisi === 2, 'chi segue da fuori viene aggiornato a ogni novità');
  check(fuori.phase === 'Torneo' && fuori.where === 'Domanda 4 di 10', 'vede a che punto è la partita');
  check(fuori.players[0].nickname === 'bruno' && fuori.players[0].points === 5, 'e la classifica del momento');
  check(fuori.players.find((p) => p.id === 'sock-ada').status === 'fuori', 'con segnato chi è fuori');
  check(!r.requiredReadyIds.includes('sock-ada'), 'nessuno aspetta più il suo "Pronto"');

  // Rientra con una domanda ancora aperta, arrivata mentre era fuori.
  r.acceptingAnswers = true;
  r.currentEligibleIds = ['sock-bruno', 'sock-clara'];
  r.rememberStep('game:question', { eligibleIds: ['sock-bruno', 'sock-clara'] }, 10000);
  check(r.returnToMatch('sock-ada') === true, 'rientrando nel torneo è di nuovo in gara');
  check(r.currentEligibleIds.includes('sock-ada') && r.resumeStep[0].payload.eligibleIds.includes('sock-ada'), 'e può rispondere anche alla domanda in corso');
  check(r.requiredReadyIds.includes('sock-ada'), 'il suo "Pronto" torna a contare');

  // Durante l'eliminazione, se un round è già passato senza di lui, rientra da spettatore.
  r.state = 'elimination';
  r.leaveMatch('sock-ada');
  r.players.get('sock-ada').eliminated = true;
  r.activeCompetitorIds = new Set(['sock-bruno', 'sock-clara']);
  check(r.progress().players.find((p) => p.id === 'sock-ada').canPlay === false, 'chi è stato eliminato lo sa prima di rientrare');
  check(r.returnToMatch('sock-ada') === false && r.isSpectator(r.players.get('sock-ada')), 'e rientrando guarda soltanto');

  r.setStage({ kind: 'elimination', round: 3, remaining: 2 });
  check(r.progress().where === 'Round 3, 2 ancora in gara', 'eliminazione: si vede il round e quanti restano');
  r.bfScores = new Map([['sock-bruno', 0], ['sock-clara', 2]]);
  r.setStage({ kind: 'final' });
  check(r.progress().players[0].nickname === 'clara' && r.progress().players[0].points === 2, 'sfida finale: contano i punti della sfida');
  r.state = 'finished';
  check(r.progress().finished === true, 'a partita finita lo si dice, per portarlo alla classifica');
}

// ---- 9. Le attese non si incagliano su chi esce -------------------------------
(async () => {
  const entro = (promise, ms) => Promise.race([promise.then(() => true), new Promise((res) => setTimeout(() => res(false), ms))]);
  {
    const r = room(['ada', 'bruno', 'clara']);
    r.state = 'phase1';
    r.currentEligibleIds = ['sock-ada', 'sock-bruno', 'sock-clara'];
    r.currentAnswers.set('sock-ada', { answerIndex: 0, elapsedMs: 10 });
    r.currentAnswers.set('sock-clara', { answerIndex: 0, elapsedMs: 10 });
    const attesa = r.waitForAnswers(r.currentEligibleIds, 5000);
    r.leaveMatch('sock-bruno');
    check(await entro(attesa, 200), 'domanda: se l\'ultimo che mancava esce, si va avanti');
  }
  {
    const r = room(['ada', 'bruno']);
    const attesa = r.waitForBuzz(['sock-ada', 'sock-bruno'], 5000);
    r.leaveMatch('sock-ada');
    check(!(await entro(attesa, 100)), 'buzz: finché qualcuno può prenotarsi si aspetta');
    r.leaveMatch('sock-bruno');
    check(await entro(attesa, 200), 'buzz: usciti tutti, non si aspettano due minuti');
  }

  // ---- 10. Pari merito nelle partite a quiz ----
  {
    const r = room(['ada', 'bruno', 'clara', 'dario', 'elena']);
    const set = (n, o) => Object.assign(r.players.get('sock-' + n), o);
    set('ada', { qualified: true, score: 9 });
    set('bruno', { qualified: true, eliminationRound: 2, score: 5 });
    set('clara', { qualified: true, eliminationRound: 2, score: 5 });
    set('dario', { qualified: true, eliminationRound: 0, score: 5 });
    set('elena', { qualified: false, score: 5 });
    const ordine = ['ada', 'bruno', 'clara', 'dario', 'elena'].map((n) => 'sock-' + n);
    let finale = null;
    await r.finish({ to: () => ({ emit: (n, p) => { if (n === 'game:final') finale = p; } }) }, ordine, { tieKey: (id) => r.quizTieKey(id, ordine[0]) });
    check(finale.standings.map((s) => s.placement).join() === '1,2,2,4,5', 'usciti nello stesso round con gli stessi punti: secondi a pari merito');
    check(finale.standings.map((s) => s.sessionPointsAwarded).join() === '1000,500,500,0,0', 'e 500 punti serata a testa');
    check(finale.championNames.join() === 'ada', 'il vincitore resta uno solo');
  }

  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
