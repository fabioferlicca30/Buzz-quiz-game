// Test della modalità Tabù: mazzo, segretezza della carta, mosse, squadre, punti. Senza server:
// `io` è finto e registra ciò che verrebbe inviato, e a chi.
const { GameRoom } = require('../server/lib/GameRoom');
const { CARDS, cardKey } = require('../server/lib/TabooPhase');
const { normalize } = require('../server/lib/ImpostorGame');

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(5); }
  return null;
}
function fakeIo() {
  const sent = [];
  return {
    sent,
    to: (target) => ({ emit: (name, payload) => sent.push({ target, name, payload: JSON.parse(JSON.stringify(payload ?? null)) }) }),
    last: (name) => sent.filter((e) => e.name === name).pop()?.payload,
  };
}
const NAMES = ['ada', 'bruno', 'carla', 'dario', 'elsa', 'fabio'];
// Turni da 300 ms: `tabooSeconds` si forza dopo, perché dalle scelte passano solo 45, 60 e 90.
const room = (n, settings = {}, timings = {}) => {
  const r = new GameRoom('TEST', 'ada', { mode: 'taboo', ...settings });
  NAMES.slice(0, n).forEach((x) => r.addPlayer(x, x));
  r.tabooTimings = { ready: 3000, recap: 5, guard: 0, comeback: 100, ...timings };
  r.tabooSeconds = 0.3;
  return r;
};
const move = (r, io, id, type, index = r.taboo.index) => { let res; r.tabooMove(io, id, { type, index }, (x) => { res = x; }); return res; };
const mates = (r) => r.playerList.filter((p) => p.team === r.taboo.team && p.id !== r.taboo.explainerId).map((p) => p.id);
const rivals = (r) => r.playerList.filter((p) => p.team !== r.taboo.team).map((p) => p.id);
const begin = async (r) => { await until(() => r.taboo && r.taboo.phase === 'ready' && r.taboo.explainerId && r._tabooWatcher); r.startTabooTurn(r.taboo.explainerId); await until(() => r.taboo.phase === 'play' && r.taboo.card); };
const endTurn = (r) => { const { turn } = r.taboo; return until(() => !r.taboo || r.taboo.turn !== turn || r.taboo.phase === 'recap'); };

(async () => {
  // ---- 1. Il mazzo ---------------------------------------------------------------
  {
    check(CARDS.length >= 600 && new Set(CARDS.map(cardKey)).size === CARDS.length, `${CARDS.length} carte, nessuna doppia`);
    const wrong = CARDS.filter((c) => c.taboo.length !== 5 || new Set(c.taboo.map(normalize)).size !== 5 || c.taboo.some((t) => normalize(t) === normalize(c.word)));
    check(!wrong.length, 'ognuna con cinque parole vietate diverse' + (wrong.length ? ': ' + wrong.map((c) => c.word).join() : ''));
  }

  // ---- 2. Scelte e squadre in sala d'attesa ----------------------------------------
  {
    const s = (v) => { const r = new GameRoom('T', 'a', { mode: 'taboo', ...v }); return `${r.tabooSeconds}/${r.tabooTurns}`; };
    check([{}, { tabooSeconds: 45, tabooTurns: 5 }, { tabooSeconds: 90, tabooTurns: 0 }, { tabooSeconds: 1, tabooTurns: 99 }].map(s).join() === '60/0,45/5,90/0,60/0', 'secondi e turni solo tra quelli proposti');
    const r = room(5);
    check(r.playerList.map((p) => p.team[0]).join('') === 'ababa', 'chi entra finisce nella squadra con meno gente');
    r.switchTeam('ada');
    check(r.players.get('ada').team === 'blu', 'ognuno può cambiare squadra');
    r.shuffleTeams();
    const blu = r.playerList.filter((p) => p.team === 'blu').length;
    check(blu === 2 || blu === 3, 'mescolando restano pari');
    check(/almeno in 4.*siete in 3/.test(room(3).whyNotStart()) && room(4).whyNotStart() === null, 'si parte in quattro');
  }

  // ---- 3. Un turno: chi vede la carta, chi può fare cosa -------------------------------
  {
    const r = room(6, {}, { guard: 0 });
    const io = fakeIo();
    r.run(io);
    await until(() => r.taboo?.explainerId, 4000);
    const chi = r.taboo.explainerId;
    let res; r.startTabooTurn(mates(r)[0], (x) => { res = x; });
    check(res.error && r.taboo.phase === 'ready', 'comincia solo chi deve spiegare');
    await begin(r);
    const { word } = r.taboo.card;
    const got = io.sent.filter((e) => e.name === 'taboo:card').map((e) => e.target).sort();
    check(got.join() === [chi, ...rivals(r)].sort().join(), 'la carta arriva a chi spiega e agli avversari');
    check(!io.sent.some((e) => (e.target === 'TEST' || mates(r).includes(e.target)) && JSON.stringify(e.payload || '').includes(word)), 'ai compagni e alla stanza la parola non arriva in nessun modo');
    r.resumeFor(io, mates(r)[0]);
    r.resumeFor(io, rivals(r)[0]);
    const after = io.sent.filter((e) => e.name === 'taboo:card').slice(got.length).map((e) => e.target);
    check(after.join() === rivals(r)[0], 'nemmeno ricaricando la pagina; l\'avversario invece la ritrova');
    check(!io.sent.some((e) => e.name === 'session:seen'), 'e nemmeno il suo codice, finché il turno non è finito');

    check(move(r, io, mates(r)[0], 'giusta').error && move(r, io, rivals(r)[0], 'giusta').error && move(r, io, chi, 'tabu').error && move(r, io, mates(r)[0], 'tabu').error, 'ognuno ha solo i suoi tasti');
    const team = r.taboo.team;
    move(r, io, chi, 'giusta');
    check(r.taboo.scores[team] === 1 && r.taboo.card.word !== word, 'indovinata: un punto e carta nuova');
    const i = r.taboo.index;
    move(r, io, rivals(r)[0], 'tabu', i);
    check(move(r, io, rivals(r)[1], 'tabu', i).ok === false && r.taboo.scores[team] === 0, 'tabù: un punto in meno, una volta sola anche se premono in due');
    ['passo', 'passo', 'passo'].forEach((t) => move(r, io, chi, t));
    check(/finito i passo/.test(move(r, io, chi, 'passo').error) && r.taboo.scores[team] === 0, 'tre passo a turno, senza penalità');
    r.taboo.shownAt = Date.now(); r.tabooTimings.guard = 600;
    check(move(r, io, chi, 'giusta').ok === false, 'un doppio tocco non vale per la carta appena arrivata');
    await endTurn(r);
    const st = await until(() => { const x = io.last('taboo:state'); return x.last && x; });
    check(st.last.words.map((w) => w.result).join() === 'giusta,tabu,passo,passo,passo,tempo' && st.last.gained === 0, 'a tempo scaduto si rivedono tutte le parole');
    check(io.last('session:seen').keys.length === 6, 'e i telefoni le ricordano per tutta la serata');
    check(r.taboo.team !== team, 'poi tocca all\'altra squadra');
    r.dropMatch();
  }

  // ---- 4. Partita intera: turni, posti, punti serata --------------------------------------
  {
    const r = room(5);
    const io = fakeIo();
    r.run(io);
    const spiegano = [];
    const teams = [];
    while (true) {
      const go = await until(() => r.state === 'finished' || (r.taboo?.phase === 'ready' && r._tabooWatcher), 4000);
      if (!go || r.state === 'finished') break;
      spiegano.push(r.taboo.explainerId); teams.push(r.taboo.team[0]);
      await begin(r);
      if (r.taboo.team === 'blu') move(r, io, r.taboo.explainerId, 'giusta');
      if (r.taboo.explainerId === 'bruno') move(r, io, 'bruno', 'giusta');
      if (r.taboo.team === 'arancioni' && r.taboo.explainerId === 'ada') move(r, io, 'ada', 'giusta');
      await endTurn(r);
    }
    check(teams.join('') === 'ababab' || teams.join('') === 'bababa', 'un turno a testa: le squadre si alternano, stesso numero di turni');
    check(new Set(spiegano).size === 5 && spiegano.length === 6, 'spiegano tutti, e nella squadra in meno uno lo rifà');
    const f = io.last('game:final');
    check(f.title === 'Vincono i Blu' && f.championNames.sort().join() === 'bruno,dario', `titolo di squadra ("${f.title}")`);
    check(f.standings.map((p) => `${p.placement}:${p.sessionPointsAwarded}`).join() === '1:1000,1:1000,2:500,2:500,2:500', 'mille a testa a chi vince, cinquecento agli altri');
    check(/^4 a 1\. Chi ha spiegato meglio: bruno, \d parole/.test(f.note) || /^\d a 1\./.test(f.note), `e il risultato ("${f.note}")`);
  }

  // ---- 5. Pareggio, e squadre a zero --------------------------------------------------------
  {
    const chiudi = async (a, b) => {
      const r = room(4); const io = fakeIo();
      r.taboo = { scores: { arancioni: a, blu: b }, explained: new Map() };
      await r.finishTaboo(io);
      return io.last('game:final');
    };
    const pari = await chiudi(3, 3);
    check(pari.title === 'Pareggio tra le squadre' && pari.standings.every((p) => p.placement === 1 && p.sessionPointsAwarded === 1000), 'pareggio: mille a testa per tutti');
    const sotto = await chiudi(2, -1);
    check(sotto.standings.map((p) => p.sessionPointsAwarded).join() === '1000,1000,0,0', 'chi chiude a zero o sotto non prende punti serata');
    const niente = await chiudi(0, -2);
    check(!niente.championNames.length && niente.standings.every((p) => !p.sessionPointsAwarded), 'se nessuno fa punti non vince nessuno');
  }

  // ---- 6. Chi esce, chi rientra, pausa e cambio gioco ------------------------------------------
  {
    const r = room(5);
    const io = fakeIo();
    r.run(io);
    await until(() => r.taboo?.explainerId, 4000);
    r.leaveMatch('bruno'); // i Blu restano con il solo dario
    if (r.taboo.phase === 'ready') await begin(r);
    await endTurn(r);
    await until(() => !r.taboo || r.taboo.phase === 'ready');
    check(r.teamPlayers('blu').length === 2 && r.teamPlayers('arancioni').length === 2, 'una squadra resta con uno solo: passa di là qualcuno, e si continua');
    await begin(r);
    const { explainerId, index } = r.taboo;
    const word = r.taboo.card.word;
    NAMES.slice(0, 5).filter((n) => n !== explainerId).forEach((n) => r.leaveMatch(n));
    r.leaveMatch(explainerId);
    check(r.paused?.kind === 'tutti', 'escono tutti: si ferma');
    const key = r.taboo.keys[0];
    await sleep(400);
    r.changeGame(io, { mode: 'rush' });
    check(io.last('session:seen').keys.includes(key) && !r.taboo && r.mode === 'rush', 'cambiando gioco le carte viste non tornano, e del Tabù non resta niente');
    check(index >= 1 && r.memory.inSession(cardKey({ word })), '(ricordate anche dalla stanza)');

    const p = room(4); const io2 = fakeIo();
    p.run(io2);
    await begin(p).catch(() => {});
    const chi = p.taboo.explainerId; const carta = p.taboo.card.word;
    ['ada', 'bruno', 'carla', 'dario'].filter((n) => n !== chi).forEach((n) => p.leaveMatch(n));
    await sleep(400);
    p.returnToMatch(mates(p)[0]);
    check(!p.paused && p.taboo.phase === 'play' && p.taboo.card.word === carta, 'fermata da solo e ripresa: stesso turno, stessa carta');
    p.dropMatch();

    const l = room(4); const io3 = fakeIo();
    l.run(io3);
    await until(() => l.taboo?.explainerId, 4000);
    l.names.set('gino', 'Gino');
    const g = l.comeBack('g', 'gino', { socketId: 'g' });
    check(l.isPlaying(g) && l.teamPlayers(g.team).length === 3, 'chi rientra a partita in corso ha subito una squadra');
    check(/^Tabù/.test(l.progress().phase) && /Turno 1 di 4, Arancioni 0, Blu 0/.test(l.progress().where), 'da fuori si vede il turno e il punteggio');
    check(!JSON.stringify(l.progress()).includes(l.taboo.card?.word || '§'), 'ma mai la carta');
    l.dropMatch();
  }

  // ---- 7. Niente ripetizioni -----------------------------------------------------------------
  {
    const r = room(4); const io = fakeIo();
    r.taboo = { index: 0, keys: [], phase: 'play', team: 'blu', explainerId: 'bruno' };
    const seen = new Set();
    for (let i = 0; i < CARDS.length; i++) { r.dealTabooCard(io); seen.add(r.taboo.card.word); }
    check(seen.size === CARDS.length, `${CARDS.length} carte di fila, tutte diverse`);
    r.dealTabooCard(io);
    check(Boolean(r.taboo.card), 'finito il mazzo si ricomincia dalle più vecchie, senza piantarsi');
  }

  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
