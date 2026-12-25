// Gioca manche intere della modalità impostore con un `io` finto: nessun server, nessun
// socket, ma il vero svolgimento della fase. Serve soprattutto a verificare due cose che a
// occhio non si vedono: che la parola segreta non finisca mai in un evento di stanza, e che
// le manche non ripetano mai una parola.
const { GameRoom } = require('../server/lib/GameRoom');
const imp = require('../server/lib/ImpostorGame');
const { pickImpostor } = imp;

let failed = 0;
const check = (cond, msg) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) failed++;
};

// `io` finto: registra ogni invio, distinguendo quelli di stanza da quelli a un singolo socket.
function fakeIo(roomCode) {
  const room = [];
  const direct = new Map();
  return {
    room,
    direct,
    to(target) {
      return {
        emit: (name, payload) => {
          if (target === roomCode) room.push({ name, payload });
          else {
            if (!direct.has(target)) direct.set(target, []);
            direct.get(target).push({ name, payload });
          }
        },
      };
    },
  };
}

function makeRoom(nicks, settings = {}) {
  const r = new GameRoom('TEST', 'sock-' + nicks[0], { mode: 'impostor', ...settings });
  nicks.forEach((n) => r.addPlayer('sock-' + n, n));
  // Tempi ridotti al minimo: una manche vera durerebbe minuti, e qui ne giochiamo dodici.
  r.impostorTimings = { word: 400, vote: 400, rps: 300, guess: 400, reveal: 5, intro: 5 };
  return r;
}

const NICKS = ['ada', 'bruno', 'clara', 'dino', 'elsa'];
const IDS = NICKS.map((n) => 'sock-' + n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Guida una manche dall'esterno: sorveglia la fase in corso e risponde come farebbero i
// giocatori. `strategy` decide chi accusano tutti; `guess` se l'impostore, una volta scoperto,
// azzecca la parola.
async function playManche(room, io, { strategy = 'accusaImpostore', guess = null } = {}) {
  let finita = null;
  const done = room.runImpostorManche(io, 1, 3).then((r) => { finita = r; return r; });

  let parolaN = 0;
  let votato = false;
  for (let tick = 0; tick < 4000 && !finita; tick++) {
    const round = room.impostorRound;
    if (round) {
      if (round.phase === 'words' && round.currentPlayerId) {
        room.submitImpostorWord(round.currentPlayerId, 'parola' + (parolaN++), () => {});
      } else if (round.phase === 'vote' && !votato) {
        const innocente = IDS.find((id) => id !== round.impostorId);
        const bersaglio = strategy === 'accusaImpostore' ? round.impostorId : innocente;
        for (const id of IDS) room.submitImpostorVote(id, bersaglio, () => {});
        votato = true;
      } else if (round.phase === 'rps') {
        for (const id of round.tiedPlayers) room.submitImpostorThrow(id, 'sasso', () => {});
      } else if (round.phase === 'guess' && round.guess === null) {
        room.submitImpostorGuess(round.impostorId, guess === 'giusta' ? round.word : 'sbagliatissima', () => {});
      }
    }
    await sleep(2);
  }
  return done;
}

(async () => {
  // ---- 1. Manche completa: impostore scoperto ----------------------------
  {
    const room = makeRoom(NICKS);
    const io = fakeIo('TEST');
    const round = await playManche(room, io, { strategy: 'accusaImpostore' });

    check(Boolean(round), 'la manche arriva in fondo da sola');
    check(round.submissions.length === IDS.length * imp.ROUNDS_PER_MATCH, `sono state consegnate tutte le ${IDS.length * imp.ROUNDS_PER_MATCH} parole (3 giri x 5 giocatori)`);

    const result = io.room.find((e) => e.name === 'impostor:mancheResult');
    check(result.payload.outcome === 'impostorCaught', 'accusando l\'impostore, l\'esito è "scoperto"');
    check(result.payload.accusedId === round.impostorId, 'e l\'accusato è proprio lui');

    const votanti = IDS.filter((id) => id !== round.impostorId);
    check(votanti.every((id) => room.players.get(id).score === 1), 'chi lo ha votato prende un punto');
    check(room.players.get(round.impostorId).score === 0, 'l\'impostore che ha votato se stesso resta a zero');
  }

  // ---- 2. La parola segreta non deve MAI passare per la stanza -----------
  {
    const room = makeRoom(NICKS);
    const io = fakeIo('TEST');
    const round = await playManche(room, io, { strategy: 'accusaInnocente' });

    // Tutto quello che la stanza ha ricevuto PRIMA dell'esito finale.
    const fineManche = io.room.findIndex((e) => e.name === 'impostor:mancheResult');
    const primaDellEsito = JSON.stringify(io.room.slice(0, fineManche));
    check(!primaDellEsito.includes(round.word), 'la parola segreta non compare in nessun evento di stanza prima dell\'esito');
    check(!primaDellEsito.includes('"impostorId"'), 'e nemmeno l\'identità dell\'impostore');

    // Il ruolo, invece, deve essere arrivato a ciascuno sul proprio socket.
    const ruoli = IDS.map((id) => (io.direct.get(id) || []).find((e) => e.name === 'impostor:role'));
    check(ruoli.every(Boolean), 'ogni giocatore riceve il proprio ruolo sul suo socket');
    const impostori = ruoli.filter((r) => r.payload.isImpostor);
    check(impostori.length === 1, 'e uno solo risulta impostore');
    check(impostori[0].payload.word === null && Boolean(impostori[0].payload.clue), 'l\'impostore riceve l\'indizio, non la parola');
    check(ruoli.filter((r) => !r.payload.isImpostor).every((r) => r.payload.word === round.word), 'gli altri ricevono la parola vera');

    const result = io.room.find((e) => e.name === 'impostor:mancheResult');
    check(result.payload.outcome === 'impostorEscaped', 'accusando un innocente, l\'impostore la scampa');
    check(room.players.get(round.impostorId).score === 1, 'e il punto è solo suo');
  }

  // ---- 3. Impostore scoperto che indovina la parola ----------------------
  {
    const room = makeRoom(NICKS);
    const io = fakeIo('TEST');
    const round = await playManche(room, io, { strategy: 'accusaImpostore', guess: 'giusta' });
    const result = io.room.find((e) => e.name === 'impostor:mancheResult');

    check(result.payload.outcome === 'impostorGuessed', 'indovinando la parola ribalta la manche');
    check(room.players.get(round.impostorId).score === 1, 'il punto va a lui');
    check(IDS.filter((id) => id !== round.impostorId).every((id) => room.players.get(id).score === 0), 'e tutti gli altri restano a zero');
  }

  // ---- 4. Niente parole ripetute nella sessione --------------------------
  {
    const room = makeRoom(NICKS);
    const uscite = [];
    for (let manche = 0; manche < 12; manche++) {
      const io = fakeIo('TEST');
      const round = await playManche(room, io, { strategy: 'accusaInnocente' });
      uscite.push(round.word);
    }
    check(new Set(uscite).size === uscite.length, `${uscite.length} manche di seguito senza mai ripetere una parola`);
    check(room.memory.seen.size === uscite.length, 'la stanza tiene memoria di tutte quelle già uscite');

    // E il ruolo gira, senza però diventare prevedibile. È un sorteggio pesato, quindi su una serata
    // sola non c'è niente di certo: si guarda su tante serate da 12 manche in 5.
    const volte = IDS.map((id) => room.impostorTimesAsImpostor.get(id) || 0);
    check(volte.reduce((a, b) => a + b, 0) === 12, 'la stanza conta quante volte è toccato a ciascuno');
    const SERATE = 4000;
    let esclusi = 0;
    let troppo = 0;
    for (let k = 0; k < SERATE; k++) {
      const times = new Map();
      let prev = null;
      for (let m = 0; m < 12; m++) { prev = pickImpostor(IDS, times, prev); times.set(prev, (times.get(prev) || 0) + 1); }
      if (IDS.some((id) => !times.get(id))) esclusi += 1;
      if (Math.max(...times.values()) > 5) troppo += 1;
    }
    check(esclusi / SERATE < 0.03, `in dodici manche il ruolo tocca quasi sempre a tutti (resta fuori qualcuno ${esclusi} volte su ${SERATE})`);
    check(troppo / SERATE < 0.03, `e quasi mai a uno solo più di cinque volte (${troppo} su ${SERATE})`);
  }

  // ---- 4b. Il turno passa appena la parola arriva ------------------------
  {
    const room = makeRoom(NICKS);
    // Tetto di 5 secondi per turno: se il gioco aspettasse la scadenza invece di reagire alla
    // consegna, i 15 turni ci metterebbero oltre un minuto e questo test lo scoprirebbe.
    room.impostorTimings = { word: 5000, vote: 200, rps: 200, guess: 200, reveal: 5, intro: 5 };
    const io = fakeIo('TEST');

    const inizio = Date.now();
    await playManche(room, io, { strategy: 'accusaInnocente' });
    const durata = Date.now() - inizio;

    const turni = IDS.length * imp.ROUNDS_PER_MATCH;
    check(durata < turni * 500, `i ${turni} turni si sono chiusi in ${durata}ms invece dei ${turni * 5000}ms di tetto: il turno passa alla consegna, non alla scadenza`);
  }

  // ---- 5. Sotto i cinque giocatori la modalità non parte -----------------
  {
    const room = makeRoom(['ada', 'bruno', 'clara']);
    const io = fakeIo('TEST');
    await room.runImpostorMode(io);
    check(io.room.some((e) => e.name === 'impostor:tooFew'), 'con tre giocatori la modalità avvisa invece di partire');
    check(room.state === 'finished', 'e la partita si chiude subito');
  }

  // ---- 6. Ricaricare la scheda a manche iniziata -------------------------
  // Era il difetto peggiore: cambiando connessione si restava fuori da turni, voto e tentativo.
  {
    const room = makeRoom(NICKS);
    const io = fakeIo('TEST');
    room.state = 'impostor';
    const manche = room.runImpostorManche(io, 1, 3);
    await sleep(30);
    const r = room.impostorRound;
    const chi = room.players.get(r.currentPlayerId);
    room.markDisconnected(chi);
    room.reconnectPlayer('filo-nuovo', { token: chi.token });
    let esito = null;
    room.submitImpostorWord(chi.id, 'gatto', (x) => { esito = x; });
    check(esito && esito.ok, 'chi ricarica durante il proprio turno può ancora consegnare la parola');

    io.direct.clear();
    room.resumeFor(io, chi.id);
    const ruolo = (io.direct.get(chi.id) || []).find((e) => e.name === 'impostor:role');
    check(Boolean(ruolo) && ruolo.payload.isImpostor === (r.impostorId === chi.id), 'e ritrova il suo ruolo');

    // ---- 7. Uscire a metà manche: il turno salta, la manche va avanti --------
    await sleep(10);
    const via = room.players.get(room.impostorRound.currentPlayerId);
    const prima = Date.now();
    room.leaveMatch(via.id);
    await sleep(30);
    check(room.impostorRound.currentPlayerId !== via.id && Date.now() - prima < 200, 'chi esce non fa aspettare gli altri: il turno passa subito');

    const visto = JSON.stringify(room.progress());
    check(!visto.includes(r.word) && !visto.includes(r.clue), 'da fuori si vede l\'andamento ma mai la parola segreta, né l\'indizio');
    check(!visto.includes('mpostore è ') && !JSON.stringify(room.progress().players).includes('impostor'), 'né chi è l\'impostore');
    check(/^Manche 1 di 3, giro \d di 3$/.test(room.progress().where), `si vede a che punto è: "${room.progress().where}"`);
    await manche;
  }

  // ---- 8. In cinque, uno fuori: prima di chiudere lo si aspetta ------------
  {
    const room = makeRoom(NICKS);
    const io = fakeIo('TEST');
    room.impostorTimings = { ...room.impostorTimings, comeback: 3000 };
    room.leaveMatch('sock-elsa');
    const attesa = room.waitForImpostorReturn(io);
    await sleep(20);
    check(/aspettano te/.test(room.progress().where), 'chi è fuori legge che lo stanno aspettando');
    check(io.room.some((e) => e.name === 'host:say' && e.payload.text.includes('elsa')), 'e il presentatore lo chiama per nome');
    const t0 = Date.now();
    room.returnToMatch('sock-elsa');
    await attesa;
    check(Date.now() - t0 < 200 && room.impostorPlayers().length === 5, 'appena rientra si riparte');
  }

  // ---- 9. Quanti giri prima del voto lo decide chi crea la stanza ----------
  for (const giri of [1, 2]) {
    const room = makeRoom(NICKS, { impostorGiri: giri });
    const io = fakeIo('TEST');
    await playManche(room, io);
    const tabelloni = io.room.filter((e) => e.name === 'impostor:board');
    const parole = tabelloni[tabelloni.length - 1].payload.players.map((p) => p.words.length);
    check(parole.every((n) => n === giri) && tabelloni[0].payload.totalGiri === giri, `con ${giri === 1 ? 'un giro' : giri + ' giri'} ognuno dice ${giri === 1 ? 'una parola' : giri + ' parole'} e poi si vota`);
    check(io.room.filter((e) => e.name === 'impostor:vote').length === 1, 'e si vota una volta sola');
  }
  {
    const giri = (v) => new GameRoom('T', null, { mode: 'impostor', impostorGiri: v }).impostorGiri;
    check([undefined, null, 'ciao', 0, 2, 99].map(giri).join() === '3,3,3,1,2,3', 'fuori misura si torna nei limiti (1, 2 o 3)');
  }

  // ---- 10. Pari punti, pari posto --------------------------------------------
  // Prima, a parità, vinceva chi era entrato prima nella stanza.
  {
    const fine = async (nicks, punti) => {
      const room = makeRoom(nicks, { impostorManches: 1 });
      const io = fakeIo('TEST');
      room.runImpostorManche = async () => {};
      room.playerList.forEach((p) => { p.score = punti[p.nickname] || 0; });
      await room.runImpostorMode(io);
      const finale = io.room.find((e) => e.name === 'game:final').payload;
      const battuta = io.room.filter((e) => e.name === 'host:say').pop().payload.text;
      return { finale, battuta, riga: (n) => { const s = finale.standings.find((x) => x.nickname === n); return `${s.placement}:${s.sessionPointsAwarded}`; } };
    };
    for (const ordine of [NICKS, [...NICKS].reverse()]) {
      const { finale, battuta, riga } = await fine(ordine, { ada: 2, elsa: 2, clara: 1 });
      check(riga('ada') === '1:1000' && riga('elsa') === '1:1000', `due primi, 1000 punti a testa (primo entrato: ${ordine[0]})`);
      check(riga('clara') === '3:250' && riga('bruno') === '4:0' && riga('dino') === '4:0', 'dopo due primi viene il terzo');
      check([...finale.championNames].sort().join() === 'ada,elsa' && battuta.includes('ada') && battuta.includes('elsa'), 'e il presentatore li nomina entrambi');
    }
    const secondi = await fine(NICKS, { ada: 3, bruno: 1, clara: 1 });
    check(secondi.riga('ada') === '1:1000' && secondi.riga('bruno') === '2:500' && secondi.riga('clara') === '2:500' && secondi.riga('dino') === '4:0', 'due secondi, 500 a testa e nessun terzo');
    const secchi = await fine(NICKS, { ada: 1, bruno: 1 });
    check(['clara', 'dino', 'elsa'].every((n) => secchi.riga(n) === '3:0'), 'chi chiude a zero non prende punti serata, anche se risulta terzo');
    const vuota = await fine(NICKS, {});
    check(vuota.finale.championNames.length === 0 && vuota.finale.standings.every((s) => s.sessionPointsAwarded === 0 && s.placement === null), 'se nessuno ha fatto punti non vince nessuno, e non si regalano punti serata');
  }

  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
