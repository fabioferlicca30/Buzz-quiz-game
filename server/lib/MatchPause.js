// Pausa, ripresa e cambio di gioco. Funzioni innestate sul prototipo di GameRoom, come quelle
// dell'Impostore: `this` è la stanza.
//
// La partita si ferma da sola in tre casi:
//   'tutti'  chiunque ci sia è uscito dalla partita. È il modo di dire "basta, facciamo altro" (o
//            "pausa"): da qui si esce solo con la scelta di chi conduce, riprendere o cambiare gioco.
//   'soli'   dentro è rimasto un solo giocatore in gara: gli altri sono usciti, o sono caduti da
//            più della tolleranza. Senza questa fermata, mentre si esce uno alla volta l'ultimo
//            verrebbe proclamato vincitore. Riparte appena uno rientra, oppure se chi è rimasto
//            decide di continuare senza di loro.
//   'vuota'  non è più collegato nessuno. Se tornano entro la tolleranza (è mancata la rete a
//            tutti) riparte da sola; più tardi si ritrovano fuori, come se fossero usciti tutti.

const { MatchClock, leftAfterPause } = require('./MatchClock');
const { MIN_PLAYERS } = require('./ImpostorGame');
const host = require('./Host');

// Chi esce e viene eliminato perché il round comincia senza di lui, se entro questo tempo escono
// anche gli altri, stava solo uscendo per primo: alla ripresa è di nuovo in gara.
const EXODUS_MS = 2 * 60000;

// Per quanto tempo chi è caduto viene considerato ancora presente. Sovrascrivibile solo per i test.
const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS) || 60000;

const MatchPause = {
  isInMatch() {
    return this.state !== 'lobby' && this.state !== 'finished';
  },

  // Chi è dentro la partita adesso, compreso chi è caduto da poco.
  insidePlayers() {
    return this.playerList.filter((p) => !p.gone && !p.leftMatch && this.isPresent(p));
  },

  // Perché la partita dovrebbe essere ferma in questo momento, oppure null.
  pauseReason() {
    const seats = this.playerList.filter((p) => !p.gone);
    if (!seats.some((p) => p.connected)) return 'vuota';
    const inside = this.insidePlayers();
    if (!inside.length) return 'tutti';
    const racing = inside.filter((p) => this.canStillPlay(p));
    return racing.length < 2 && this.awayPlayers().some((p) => !this.goOnWithout.has(p.id)) ? 'soli' : null;
  },

  // Chi manca ma, tornando, sarebbe ancora in gara: uscito dalla partita, o caduto da troppo.
  awayPlayers() {
    return this.playerList.filter((p) => !p.gone && (p.leftMatch || !this.isPresent(p)) && this.canStillPlay(p));
  },

  // Da chiamare ogni volta che cambia chi c'è e chi no. `skip`: a chi non ridisegnare lo schermo.
  reviewPause({ skip = null } = {}) {
    if (!this.isInMatch()) return;
    if (this.paused && this.paused.kind === 'tutti') return; // decide chi conduce, non chi va e viene
    // Torna il primo dopo che non c'era più nessuno. Se è passato poco si riparte e basta, con la
    // tolleranza da capo per gli altri; se è passato tanto, lui da solo non deve trovarsi a giocare.
    if (this.paused && this.paused.kind === 'vuota' && this.playerList.some((p) => p.connected)) {
      if (Date.now() - this.paused.since < RECONNECT_GRACE_MS) this.renewGrace();
      else {
        this.playerList.filter((p) => !p.gone && !p.leftMatch).forEach((p) => {
          p.leftMatch = true;
          p.leftAt = this.paused.since;
        });
      }
    }
    const kind = this.pauseReason();
    if (!kind) {
      if (this.paused) this.unfreeze({ skip });
      return;
    }
    if (!this.paused) {
      this.paused = { kind, since: Date.now() };
      this.clock.pause();
    }
    this.paused.kind = kind;
    if (kind === 'tutti') this.takeBackEarlyLeavers();
    if (this.io) this.io.to(this.code).emit('match:paused', this.pausePayload());
    this.progressChanged();
  },

  // Quello che serve a chi è rimasto dentro per capire perché è tutto fermo.
  pausePayload() {
    return {
      kind: this.paused.kind,
      out: this.awayPlayers().filter((p) => p.leftMatch).map((p) => p.nickname),
      lost: this.awayPlayers().filter((p) => !p.leftMatch).map((p) => p.nickname), // caduti, non usciti
      canGoOn: this.insidePlayers().filter((p) => this.canStillPlay(p)).map((p) => p.id),
    };
  },

  // Riparte tutto da dove si era fermato. I tempi si spostano in avanti di quanto è durata la
  // pausa, e chi è dentro si rivede disegnare davanti il momento in cui si è.
  unfreeze({ skip = null } = {}) {
    if (!this.paused) return;
    const { since } = this.paused;
    const now = Date.now();
    this.paused = null;
    for (const saved of [this.resumeContext, ...(this.resumeStep || [])]) {
      if (!saved) continue;
      if (saved.duration) saved.ts = now - (saved.duration - leftAfterPause(saved.duration - (since - saved.ts), saved.duration));
      else saved.ts += now - since;
    }
    this.questionStartTs += now - since;
    this.clock.resume();
    if (this.io) {
      for (const p of this.playerList) {
        if (p.connected && !p.leftMatch && p.id !== skip) this.resumeFor(this.io, p.id);
      }
    }
    this.wakeWaiters();
    this.progressChanged();
  },

  // Chi è rimasto da solo non vuole aspettare: si va avanti senza quelli che sono fuori adesso.
  goOnAlone(id) {
    const player = this.players.get(id);
    if (!this.paused || this.paused.kind !== 'soli' || !player || player.leftMatch || !this.canStillPlay(player)) return false;
    this.awayPlayers().forEach((p) => this.goOnWithout.add(p.id));
    this.reviewPause();
    return true;
  },

  // Erano usciti tutti solo per una pausa: rientrano tutti insieme. Il server deve averli già
  // riportati nel canale della partita.
  resumeMatch(io) {
    if (!this.paused || this.paused.kind !== 'tutti') return false;
    for (const p of this.playerList) {
      if (!p.gone) { p.leftMatch = false; p.leftAt = null; }
    }
    this.goOnWithout.clear();
    this.renewGrace(); // chi ha ancora il telefono in tasca ha di nuovo un minuto per arrivare
    this.unfreeze();
    io.to(this.code).emit('host:say', host.say('matchResumed', {}, { mode: this.hostMode }));
    return true;
  },

  takeBackEarlyLeavers() {
    if (!this.stage || this.stage.kind !== 'elimination') return;
    const now = Date.now();
    for (const p of this.playerList) {
      if (!p.eliminated || !p.outByLeaving || now - (p.leftAt || 0) > EXODUS_MS) continue;
      p.eliminated = false;
      p.eliminationRound = null;
      p.outByLeaving = false;
      this.comingBack.add(p.id); // torna tra i sopravvissuti al prossimo round (runElimination)
    }
  },

  // Quanti posti sono occupati davvero: chi c'è, più chi è caduto da poco e può ancora tornare.
  seatsTaken() {
    return this.playerList.filter((p) => !p.gone && (p.connected || this.isRecentlyOut(p))).length;
  },

  // Perché non si può cominciare con il gioco scelto, oppure null.
  whyNotStart() {
    const seats = this.seatsTaken();
    if (seats < 2) return 'Servono almeno 2 giocatori per iniziare';
    if (this.mode === 'impostor' && seats < MIN_PLAYERS) {
      return `All'Impostore si gioca almeno in ${MIN_PLAYERS} e siete in ${seats}: aspettate qualcuno o cambiate gioco`;
    }
    if (this.mode === 'taboo' && seats < 4) {
      return `Al Tabù si gioca almeno in 4, due per squadra, e siete in ${seats}: aspettate qualcuno o cambiate gioco`;
    }
    return null;
  },

  // Si cambia gioco: tutti in sala d'attesa con le nuove scelte. Vale a partita finita, a partita
  // ferma perché sono usciti tutti (in quel caso si chiude lì, senza punti serata) e quando in
  // sala d'attesa ci si è già. I punti della serata, e ciò che è già uscito, restano.
  changeGame(io, settings) {
    const interrupted = Boolean(this.paused && this.paused.kind === 'tutti');
    if (this.state !== 'lobby' && this.state !== 'finished' && !interrupted) return false;
    if (this.state !== 'lobby') {
      // Una parola dell'Impostore interrotta a metà i giocatori l'hanno vista: non deve tornare.
      if (this.impostorRound) this.markSeen(io, [this.impostorRound.wordKey]);
      if (this.taboo) this.markSeen(io, this.taboo.keys || []);
      if (this.state === 'finished') this.matchNumber += 1; // quella interrotta non conta come giocata
      this.dropMatch();
      this.resetPlayers();
      this.state = 'lobby';
      this.playerList.filter((p) => !p.connected).forEach((p) => this.holdLobbySeat(p));
    }
    this.applySettings(settings);
    this.refreshHost();
    return true;
  },

  // Butta via lo svolgimento in corso: le sue attese non finiranno mai, quindi non andrà avanti.
  dropMatch() {
    this.clock.stop();
    this.clock = new MatchClock();
    this.paused = null;
    this.goOnWithout.clear();
    this.comingBack.clear();
    ['_answerWatcher', '_readyWatcher', '_buzzWatcher', '_buzzCheck', '_bfAnswerWatcher', '_gridWatcher', '_impostorWatcher', '_tabooWatcher']
      .forEach((name) => { this[name] = null; });
    this.acceptingAnswers = false;
    this.acceptingBuzz = false;
    this.buzzedPlayerId = null;
    this.currentQuestion = null;
    this.currentGrid = null;
    this.currentEligibleIds = null;
    this.activeCompetitorIds = null;
    this.bfParticipantIds = null;
    this.bfScores = null;
    this.impostorRound = null;
    this.taboo = null;
    this.stage = null;
    this.clearResume();
  },
};

module.exports = { MatchPause, RECONNECT_GRACE_MS };
