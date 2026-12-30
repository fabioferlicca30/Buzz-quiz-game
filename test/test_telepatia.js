// Test della Telepatia: parole di partenza, quando due parole sono la stessa, coppie, tentativi,
// segretezza, punti. `io` finto, nessun server.
const { GameRoom } = require('../server/lib/GameRoom');
const { WORDS, MAX_TRIES, pointsFor, sameIdea, makeGroups, matching, wordKey } = require('../server/lib/TelepatiaPhase');
const { normalize } = require('../server/lib/ImpostorGame');

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(3); } return fn(); };
const NOMI = ['ada', 'bruno', 'clara', 'dino', 'elsa', 'fabio', 'gino'];
const fakeIo = () => {
  const sent = [];
  const priv = [];
  const io = { sent, priv, to: (dove) => ({ emit: (name, payload) => (dove === 'TEST' ? sent : priv).push({ dove, name, payload: JSON.parse(JSON.stringify(payload ?? null)) }) }), last: (n) => sent.filter((e) => e.name === n).pop()?.payload };
  return io;
};
const stanza = (n, settings = {}, timings = {}) => {
  const r = new GameRoom('TEST', 'ada', { mode: 'telepatia', hostMode: 'unfiltered', ...settings });
  NOMI.slice(0, n).forEach((x) => r.addPlayer(x, x));
  r.telepatiaTimings = { intro: 5, reveal: 10, result: 40, comeback: 150, write: 3000, ...timings };
  return r;
};
const scrivi = (r, id, w) => { let res; r.submitTelepatiaWord(id, w, (x) => { res = x; }); return res; };
const scrivono = (r) => r.telepatia && r.telepatia.drafts;

(async () => {
  // ---- 1. Le parole ----------------------------------------------------------
  {
    check(WORDS.length >= 450 && new Set(WORDS.map((w) => normalize(w.word))).size === WORDS.length, `${WORDS.length} parole di partenza, nessuna doppia`);
    check(WORDS.every((w) => !/\s/.test(w.word) && w.word.length <= 14), 'tutte di una parola sola, e corte abbastanza per il cartello');
    const stesse = [['gatto', 'Gatti'], ['Amico', 'amici'], ['mucca', 'mucche'], ['arancia', 'arance'], ['occhio', 'occhi'], ['Caffè', 'caffe'], ['mare', 'mari'], ['uovo', 'uova'], ['spiaggia', 'spiagge'], ['pirata', 'pirati']];
    const diverse = [['porta', 'porto'], ['pesca', 'pesce'], ['banco', 'banca'], ['sala', 'sale'], ['fama', 'fame'], ['mare', 'male'], ['stazione', 'stagione'], ['', ''], ['gatto', 'gatta']];
    check(stesse.every(([a, b]) => sameIdea(a, b) && sameIdea(b, a)), 'singolare e plurale sono la stessa parola');
    check(diverse.every(([a, b]) => !sameIdea(a, b) && !sameIdea(b, a)), 'porta e porto, pesca e pesce no');
    check(matching([{ id: 1, word: 'a' }, { id: 2, word: null }, { id: 3, word: null }]).length === 0, 'due che non scrivono niente non si sono trovati');
    check([1, 2, 8].map(pointsFor).join() === '8,7,1' && MAX_TRIES === 8, 'otto punti al primo tentativo, uno all\'ottavo');
  }

  // ---- 2. Le coppie ---------------------------------------------------------------
  {
    const giri = (n, manche) => {
      const together = new Map(); const trios = new Map(); let bene = true;
      for (let m = 0; m < manche; m++) {
        const g = makeGroups(NOMI.slice(0, n), together, trios);
        bene = bene && g.flat().sort().join() === NOMI.slice(0, n).sort().join() && g.every((x, i) => x.length === 2 || (x.length === 3 && n % 2 && i === g.length - 1));
      }
      return { together, trios, bene };
    };
    check([2, 3, 4, 5, 6, 7].every((n) => giri(n, 8).bene), 'da due a sette giocano tutti, a coppie, con un terzetto se si è dispari');
    let varie = 0;
    for (let i = 0; i < 40; i++) if (giri(4, 3).together.size === 6) varie++;
    check(varie === 40, 'in quattro, in tre manche ognuno gioca con tutti gli altri');
    let equi = 0;
    for (let i = 0; i < 40; i++) { const t = giri(5, 5).trios; if (t.size === 5 && Math.max(...t.values()) - Math.min(...t.values()) <= 1) equi++; }
    check(equi === 40, `in cinque il terzetto gira tra tutti (${equi} serate su 40)`);
  }

  // ---- 3. Una manche in due -----------------------------------------------------------
  {
    const r = stanza(2);
    const io = fakeIo();
    r.telepatia = null;
    r.runTelepatiaMode(io).catch((e) => check(false, e.stack));
    await until(() => scrivono(r));
    const t = r.telepatia;
    const s0 = io.last('telepatia:state');
    check(s0.phase === 'write' && s0.start.length === 2 && s0.worth === 8 && s0.groups.length === 1 && s0.timeLimitMs === 3000, 'escono due parole, e si scrive');
    check(/già uscita/.test(scrivi(r, 'ada', s0.start[0]).error), 'le due parole di partenza non valgono');
    check(/sola/.test(scrivi(r, 'ada', 'due parole').error), 'una parola sola');
    check(scrivi(r, 'ada', 'Segretissima').ok, 'la prima scrive');
    const st = io.last('telepatia:status');
    check(st.readyIds.join() === 'ada' && st.waitingIds.join() === 'bruno', 'si vede chi è pronto e chi si aspetta');
    check(!JSON.stringify(io.sent).includes('Segretissima'), 'ma non cosa ha scritto');
    r.editTelepatiaWord('ada', () => {});
    check(t.drafts.get('ada').ready === false, 'può ripensarci');
    r.resumeFor({ to: (d) => ({ emit: (n, p) => io.priv.push({ dove: d, name: n, payload: p }) }) }, 'ada');
    r.resumeFor({ to: (d) => ({ emit: (n, p) => io.priv.push({ dove: d, name: n, payload: p }) }) }, 'bruno');
    check(io.priv.some((e) => e.dove === 'ada' && e.name === 'telepatia:draft' && e.payload.word === 'Segretissima') && !io.priv.some((e) => e.dove === 'bruno' && JSON.stringify(e.payload ?? '').includes('Segretissima')), 'ricaricando ognuno ritrova la sua, e solo la sua');
    scrivi(r, 'ada', 'Napoli');
    const t0 = Date.now();
    scrivi(r, 'bruno', 'Agosto');
    await until(() => t.tryNo === 2 && scrivono(r));
    check(Date.now() - t0 < 1000, 'pronti tutti e due si scoprono subito');
    const s1 = io.last('telepatia:state');
    check([...s1.groups[0].words].sort().join() === 'Agosto,Napoli' && s1.worth === 7, 'se sono diverse diventano loro le parole da unire, e vale un punto in meno');
    check(/già uscita/.test(scrivi(r, 'bruno', 'napoli').error), 'non si può copiare una parola già uscita');
    scrivi(r, 'ada', 'Vacanza');
    r.telepatiaTimings.write = 40;
    await until(() => t.tryNo === 3 && scrivono(r), 6000);
    const s2 = io.last('telepatia:state');
    check([...s2.groups[0].words].sort().join() === 'Agosto,Vacanza' && s2.groups[0].tries[1].find((e) => e.id === 'bruno').word === null, 'chi non scrive in tempo lascia lì la sua di prima');
    r.telepatiaTimings.write = 3000;
    await until(() => t.tryNo >= 3 && scrivono(r) && !t.drafts.size);
    const quando = t.tryNo;
    scrivi(r, 'ada', 'Ghiacciolo'); scrivi(r, 'bruno', 'ghiaccioli');
    await until(() => t.phase === 'result');
    const s3 = io.last('telepatia:state');
    check(s3.groups[0].solvedAt === quando && [...s3.groups[0].winners].sort().join() === 'ada,bruno' && r.players.get('ada').score === 9 - quando && r.players.get('bruno').score === 9 - quando, `trovata al tentativo ${quando}: ${9 - quando} punti a testa`);
    r.markReady('ada'); r.markReady('bruno');
    await until(() => t.manche === 2 && scrivono(r));
    check(/già vinto/.test(scrivi(r, 'ada', 'Ghiacciolo').error), 'con la stessa parola non si vince due volte');
    check(s0.start.every((w) => !t.start.includes(w)), 'parole nuove a ogni manche');
    r.dropMatch();
  }

  // ---- 4. Otto tentativi, poi basta -------------------------------------------------------
  {
    const r = stanza(2, { telepatiaManches: 3 });
    const io = fakeIo();
    const fine = r.run(io);
    let n = 0; let tentativi = 0;
    const bots = setInterval(() => { const t = r.telepatia; if (t && t.drafts && !t.drafts.size) { tentativi++; scrivi(r, 'ada', 'aaa' + n++); scrivi(r, 'bruno', 'bbb' + n++); } NOMI.slice(0, 2).forEach((x) => r.markReady(x)); }, 2);
    await fine; clearInterval(bots);
    check(tentativi === 24, `otto tentativi a manche, poi si cambia (${tentativi} in tre manche)`);
    const f = io.last('game:final');
    check(/sconosciuti: 0%/.test(f.title) && f.standings.every((s) => s.sessionPointsAwarded === 0) && /nemmeno una volta/.test(f.note), 'mai trovati: niente punti serata, e lo si dice');
    r.dropMatch();
  }

  // ---- 5. In quattro: due coppie in gara ----------------------------------------------------
  {
    const r = stanza(4, { telepatiaManches: 3 });
    const io = fakeIo();
    r.runTelepatiaMode(io).catch((e) => check(false, e.stack));
    await until(() => scrivono(r));
    const t = r.telepatia;
    const [g1, g2] = t.groups.map((g) => g.members);
    check(t.groups.length === 2 && t.groups.every((g) => g.words.join() === t.start.join()), 'le coppie partono dalle stesse due parole');
    scrivi(r, g1[0], 'Sole'); scrivi(r, g1[1], 'sole'); scrivi(r, g2[0], 'Alba'); scrivi(r, g2[1], 'Cometa');
    await until(() => t.tryNo === 2 && scrivono(r));
    check(t.groups[0].solvedAt === 1 && !t.groups[1].solvedAt && /tocca a te/.test(scrivi(r, g1[0], 'altro').error), 'chi si è trovato aspetta, gli altri continuano');
    check(/già uscita/.test(scrivi(r, g2[0], 'Sole').error), 'e non possono usare la parola dell\'altra coppia, che hanno visto');
    scrivi(r, g2[0], 'Tenebre'); scrivi(r, g2[1], 'Tenebre');
    await until(() => t.phase === 'result');
    check(g1.every((id) => r.players.get(id).score === 8) && g2.every((id) => r.players.get(id).score === 7), 'otto punti a chi l\'ha presa al primo, sette al secondo');
    r.dropMatch();
  }

  // ---- 6. In tre ---------------------------------------------------------------------------------
  {
    const r = stanza(3);
    const io = fakeIo();
    r.runTelepatiaMode(io).catch((e) => check(false, e.stack));
    await until(() => scrivono(r));
    scrivi(r, 'ada', 'Uno'); scrivi(r, 'bruno', 'Due'); scrivi(r, 'clara', 'Tre');
    await until(() => r.telepatia.tryNo === 2 && scrivono(r));
    check([...r.telepatia.groups[0].words].sort().join() === 'Due,Tre,Uno', 'in tre, le parole da unire diventano tre');
    scrivi(r, 'ada', 'Conta'); scrivi(r, 'bruno', 'Conta'); scrivi(r, 'clara', 'Numero');
    await until(() => r.telepatia.phase === 'result');
    check(r.players.get('ada').score === 7 && r.players.get('bruno').score === 7 && r.players.get('clara').score === 0, 'bastano due parole uguali, ma i punti vanno solo a chi le ha scritte');
    r.dropMatch();
  }

  // ---- 7. Chi esce ---------------------------------------------------------------------------------
  {
    const r = stanza(4, {}, { comeback: 3000 });
    const io = fakeIo();
    r.runTelepatiaMode(io).catch((e) => check(false, e.stack));
    await until(() => scrivono(r));
    const t = r.telepatia; const [g1, g2] = t.groups.map((g) => g.members);
    r.leaveMatch(g1[0]);
    check(!r.telepatiaStatus().waitingIds.includes(g1[1]), 'uscito uno, il suo compagno non lo si aspetta: da solo non può trovarsi');
    scrivi(r, g2[0], 'Fine'); scrivi(r, g2[1], 'Fine');
    await until(() => t.phase === 'reveal');
    await sleep(80);
    check(!scrivono(r) && t.phase !== 'result', 'finiti gli altri, lo si aspetta prima di chiudere la manche');
    const t0 = Date.now();
    r.returnToMatch(g1[0]);
    await until(() => scrivono(r) || t.phase === 'result', 2000);
    check(scrivono(r) && r.telepatiaStatus().waitingIds.length === 2 && Date.now() - t0 < 1500, 'se rientra, la coppia riprende da dov\'era');
    r.dropMatch();
  }
  {
    const r = stanza(2);
    const io = fakeIo();
    r.io = io;
    r.runTelepatiaMode(io).catch((e) => check(false, e.stack));
    await until(() => scrivono(r));
    r.leaveMatch('bruno');
    check(r.paused && r.paused.kind === 'soli', 'in due, se uno esce la partita si ferma e lo aspetta');
    r.returnToMatch('bruno');
    check(!r.paused && scrivono(r), 'e riprende quando torna');
    r.leaveMatch('bruno'); r.goOnAlone('ada');
    r.telepatiaTimings.write = 20;
    const f = await until(() => io.last('game:final'), 6000);
    check(Boolean(f), 'se chi resta non vuole aspettare, si va alla classifica');
    r.dropMatch();
  }

  // ---- 8. Punti serata e memoria ------------------------------------------------------------------------
  {
    const r = stanza(2, { telepatiaManches: 3 });
    const io = fakeIo();
    const fine = r.run(io);
    let n = 0;
    const bots = setInterval(() => { const t = r.telepatia; if (t && t.drafts && !t.drafts.size) { const w = 'uguale' + n++; scrivi(r, 'ada', w); scrivi(r, 'bruno', w); } NOMI.slice(0, 2).forEach((x) => r.markReady(x)); }, 2);
    await fine; clearInterval(bots);
    const f = io.last('game:final');
    check(f.standings.map((s) => `${s.placement}:${s.score}:${s.sessionPointsAwarded}`).join() === '1:24:1480,1:24:1480', 'sempre al primo colpo: 24 punti, 1000 a testa più 20 per punto');
    check(/Telepatia pura: 100%/.test(f.title) && /3 volte su 3, in media in 1 tentativo\./.test(f.note), `e il verdetto: ${f.title}. ${f.note}`);
    check(io.sent.filter((e) => e.name === 'session:seen' || /seen/.test(e.name)).length > 0 && WORDS.filter((w) => r.memory.inSession(wordKey(w))).length === 6, 'le parole uscite restano segnate per la serata');
    r.dropMatch();
    const g = stanza(2); const visti = new Set(); let doppie = 0;
    for (let i = 0; i < 200; i++) for (const w of g.pickTelepatiaWords(fakeIo())) { if (visti.has(w)) doppie++; visti.add(w); }
    check(doppie === 0, '200 manche di fila senza mai la stessa parola di partenza');
    check(g.applySettings({ mode: 'telepatia', telepatiaSeconds: 7, telepatiaManches: 99 }) === undefined && g.telepatiaSeconds === 30 && g.telepatiaManches === 5, 'secondi e manche solo tra quelli proposti');
  }

  console.log(failed ? `\n${failed} FALLITI` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
