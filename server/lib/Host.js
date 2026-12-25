// Il "presentatore" virtuale: un pupazzetto sfacciato che commenta ogni momento della partita.
//
// Ogni voce di LINES è { family: [...], unfiltered: [...] }. "family" è sempre la base
// (usata di default e come ripiego se manca una variante). "unfiltered" viene usata solo
// quando la stanza ha scelto il presentatore "non family friendly": molto più cattivo,
// diretto, con qualche parolaccia — ma sempre rivolto alla prestazione nel gioco, mai a
// caratteristiche personali reali di chi gioca.
//
// CATEGORY_LINES aggiunge battute a tema per alcune categorie (quando la domanda in corso
// appartiene a una di esse, il presentatore ha una probabilità di usare la battuta a tema
// invece di quella generica).

const LINES = {
  welcome: {
    family: [
      'Bentornati al vostro quiz preferito, io sono il vostro presentatore virtuale e oggi ho voglia di mettervi in difficoltà!',
      'Ok gente, sistemate i cervelli in modalità competizione: si comincia!',
      'Niente scuse, niente aiuti da internet: solo voi, io e qualche domanda cattiva.',
      'Bentornati! Ho passato la notte a scegliere le domande più insidiose apposta per voi.',
      'Si comincia! Ricordatevi: qui non vince chi è simpatico, vince chi risponde giusto.',
    ],
    unfiltered: [
      'Bentornati, disgraziati: oggi vi asfalto di domande e ve lo dico già ora.',
      'Rieccoci qua. Preparatevi a fare scena muta come al solito.',
      'Ok gente, ho una marea di domande cattive e zero pietà, tenetevi forte.',
      'Bentornati, branco di ottimisti: pensate ancora di saperne qualcosa?',
    ],
  },
  questionIntro: {
    family: [
      'Ecco a voi la prossima domanda, fatemi vedere quanto siete svegli.',
      'Occhi aperti, cervello acceso: si parte!',
      'Questa qui sembra facile... o forse no.',
      'Attenzione, tra poco qualcuno di voi si pentirà di aver risposto di fretta.',
      'Pronti? Tre, due, uno... soffrite.',
      'Questa domanda separa i campioni dai turisti. Vediamo chi è chi.',
      'Ne ho scelta apposta una cattiva, tanto per gradire.',
    ],
    unfiltered: [
      'Questa ve la faccio pagare cara, pronti a fare scena muta di nuovo?',
      'Vediamo chi si dimostra all\'altezza stavolta. Ne dubito fortemente.',
      'Ecco una domanda che vi spazzerà via, statistiche alla mano.',
      'Occhi aperti, cervelli spenti come al solito: si parte.',
      'Questa è cattiva apposta, tanto per cambiare.',
    ],
  },
  correctFast: {
    family: [
      '{name} risponde alla velocità della luce, e pure giusto! Impressionante.',
      'Wow {name}, hai risposto prima ancora che finissi di leggere la domanda.',
      '{name} in testa: velocità e cervello, che combinazione pericolosa.',
      '{name} ha premuto il pulsante così in fretta che ho sentito il fumo.',
      'Occhio a {name}, oggi sembra avere Google nel cervello.',
    ],
    unfiltered: [
      '{name} risponde giusto e velocissimo: un miracolo che merita di essere segnalato alle autorità competenti.',
      'Ok {name}, per una volta hai azzeccato qualcosa: godimela finché dura.',
      '{name} spacca, e sinceramente sono sorpreso quanto voi.',
    ],
  },
  correctSlow: {
    family: [
      '{name} ce l\'ha fatta, con calma ma ce l\'ha fatta.',
      'Meglio tardi che mai, {name}!',
      '{name} risponde giusto, anche se sembrava stesse consultando un\'enciclopedia mentale.',
      '{name} ha risposto giusto all\'ultimo secondo utile: complimenti ai riflessi cardiaci.',
      'Lento come una lumaca ma preciso come un cecchino, bravo {name}.',
    ],
    unfiltered: [
      '{name} ce l\'ha fatta all\'ultimo secondo, tra tremori e sudore freddo. Va bene comunque.',
      'Anche un orologio rotto segna l\'ora giusta due volte al giorno: bravo {name}, oggi è il tuo turno.',
    ],
  },
  wrong: {
    family: [
      '{name}... no. Proprio no. Ma va bene, ridiamoci su.',
      'Ahi ahi {name}, quella risposta era una trappola e ci sei cascato in pieno.',
      '{name} tenta il colpo di fortuna e fallisce miseramente.',
      'Coraggiosa risposta di {name}. Sbagliata, ma coraggiosa.',
      '{name}, complimenti: hai trovato l\'unica risposta sbagliata su quattro con incredibile precisione.',
      'Con tutto il rispetto {name}, ma dove l\'hai presa quella risposta, al mercato?',
      '{name} risponde e sbaglia. Il pubblico a casa (cioè nessuno) piange.',
      'Un applauso a {name}, per aver sbagliato con tanta sicurezza.',
      '{name}, io un dubbio ce l\'avrei avuto. Tu a quanto pare no.',
      'Sbagliato, {name}. Ma tranquillo, nessuno si aspettava di meglio da te oggi.',
    ],
    unfiltered: [
      '{name}, ma sei serio? Hai risposto con i piedi, letteralmente.',
      'Ma cosa cazzo hai risposto, {name}? Dai, seriamente.',
      'Madonna {name}, quella risposta fa male solo a sentirla.',
      '{name}, il tuo cervello oggi è ufficialmente in sciopero.',
      '{name} spara a caso e sbaglia pure quello, complimenti vivissimi.',
      'Che pena {name}, davvero, che pena.',
      '{name}, lo sapevi che potevi anche non rispondere invece di fare quella figura?',
      '{name}, quella risposta è una vergogna che si tramanderà nei secoli.',
      'Ma dai {name}, ci hai proprio messo tutto l\'impegno per sbagliare, eh?',
      '{name}, il tuo neurone superstite ha chiesto asilo politico altrove.',
      'Sbagliato, {name}. Una noce di cocco avrebbe fatto meglio, e non ha nemmeno un cervello.',
      '{name}, quella è una cazzata colossale, complimenti per l\'impegno nello sbagliare.',
      'Che schifo di risposta, {name}, roba da denuncia.',
      '{name}, sei riuscito a sbagliare pure l\'unica cosa quasi impossibile da sbagliare. Un fenomeno, al contrario.',
      'Merda, {name}, ci speravo davvero che tu ce la facessi. Mai sottovalutarti verso il basso, eh.',
    ],
  },
  // Battuta MIRATA su una risposta sbagliata specifica: cita sempre la risposta reale data dal
  // giocatore. È il ripiego usato quando la domanda non ha una battuta scritta a mano
  // (question.wrongRoasts) per quella precisa risposta sbagliata.
  wrongSpecific: {
    family: [
      'Secondo {name} la risposta era "{answer}". Imbarazzante.',
      '{name} ha risposto "{answer}". Non commento oltre.',
      'Per {name} evidentemente la risposta giusta era "{answer}". Non lo era.',
      '"{answer}", dice {name}. E lo dice pure convinto.',
      '{name} ha puntato tutto su "{answer}". Ha perso.',
      'Rileggiamo insieme: {name} ha risposto "{answer}". Ecco, l\'ho detto anche a voce per far male di più.',
    ],
    unfiltered: [
      'Secondo {name} la risposta era "{answer}". Complimenti per la cazzata.',
      '{name} ha risposto "{answer}", con una sicurezza totalmente ingiustificata.',
      '"{answer}"? Sul serio {name}? Ma dove diavolo l\'hai pescata?',
      '{name} ha risposto "{answer}" e sinceramente mi ha fatto male leggerlo ad alta voce.',
      'Rileggiamo: {name} ha risposto "{answer}". Ridicolo, ma almeno originale nella sua stupidità.',
    ],
  },
  timeout: {
    family: [
      '{name} è rimasto in silenzio, forse ha perso la connessione con il proprio cervello.',
      'Il tempo è scaduto e {name} non ha detto nulla: strategia o panico?',
      '{name} si è bloccato come Windows Vista.',
      'Dieci secondi non bastavano a {name}? Forse gli serviva una settimana.',
    ],
    unfiltered: [
      '{name} non ha detto niente. Onestamente, meglio così viste le premesse.',
      '{name}, il tempo è scaduto e pure la pazienza del pubblico.',
      '{name} è rimasto lì impalato come un citofono rotto.',
      'Silenzio totale da {name}. Almeno non hai peggiorato la situazione, per una volta.',
    ],
  },
  everyoneWrong: {
    family: [
      'Nessuno ha risposto bene?! Questa domanda era davvero cattiva, lo ammetto.',
      'Un disastro collettivo. Complimenti a tutti, in negativo.',
      'Zero su tutti. Siete sicuri di essere venuti qui per giocare e non per riposarvi il cervello?',
      'Che spettacolo di ignoranza generale, mi commuovo quasi.',
    ],
    unfiltered: [
      'Ma cosa avete studiato fino ad oggi, di grazia? Un disastro totale.',
      'Siete un manipolo di incompetenti raccolti per caso in questa stanza, con affetto.',
      'Zero su tutti. Vergognatevi, ma con affetto.',
      'Complimenti a tutti quanti, avete appena battuto il record di ignoranza collettiva.',
      'Un disastro corale che definire imbarazzante è quasi un complimento.',
    ],
  },
  everyoneRight: {
    family: [
      'Ma bravi tutti quanti, oggi siete in forma!',
      'Domanda troppo facile a quanto pare, la prossima sarà più cattiva.',
      'Tutti giusti? Ok, basta buonismo, alzo il livello.',
    ],
    unfiltered: [
      'Tutti giusti? O la domanda era ridicola, o siete stati fortunati. Scommetto sulla prima.',
      'Bravi tutti, ma non montatevi la testa: la prossima vi distrugge senza pietà.',
    ],
  },
  leaderChange: {
    family: [
      '{name} scavalca tutti e prende la testa della classifica!',
      'Colpo di scena: {name} è il nuovo leader!',
      '{name} sale in vetta. Godetevi il panorama finché dura.',
    ],
    unfiltered: [
      '{name} scavalca tutti, ma tranquilli, di solito dura il tempo di una domanda.',
      'Occhio a {name}, nuovo capoclassifica: godetevela finché dura, di solito poco.',
    ],
  },
  lastPlaceRoast: {
    family: [
      '{name} è saldamente ultimo in classifica. Saldamente, con una certa dedizione.',
      'Diamo un applauso a {name}, che sta difendendo l\'ultimo posto con tenacia ammirevole.',
      'Occhio a {name}: se questa fosse una gara di velocità al contrario, staremmo festeggiando.',
      '{name} è talmente ultimo che sta iniziando a fare amicizia con lo zero.',
      'Consiglio spassionato per {name}: la prossima domanda potrebbe essere l\'occasione per non essere più ultimo. Potrebbe.',
      'Non voglio essere cattivo con {name}, ma la classifica invece sì.',
    ],
    unfiltered: [
      '{name} è ultimo con merito, non è mica sfortuna: è proprio scarso stasera.',
      '{name}, ti sei mai chiesto se il quiz sia proprio lo sport giusto per te?',
      'Diciamocelo chiaro: {name} sta facendo pena da inizio partita.',
      '{name} è talmente ultimo che gli altri lo salutano con un certo imbarazzo.',
      '{name}, l\'ultimo posto ormai è un tuo affitto a lungo termine.',
      '{name}, a questo punto ti conviene fare il tifo per gli altri: per te è già finita.',
    ],
  },
  // Sorpresa: l'ultimo in classifica risponde giusto. L'opposto della presa in giro qui sopra —
  // le due non scattano mai insieme nella stessa domanda.
  lastPlaceSurprise: {
    family: [
      'Aspettate... {name} ha risposto giusto?! Miracoli dell\'ultima ora.',
      'Colpo di scena: perfino {name} ce l\'ha fatta stavolta!',
      'Ma guarda un po\', {name} si sveglia proprio ora. Meglio tardi che mai.',
      'Non ci credo: {name}, ultimo in classifica, risponde giusto. Segnatevi la data.',
      '{name} rompe la maledizione e risponde correttamente. Applausi, sinceri stavolta.',
    ],
    unfiltered: [
      'Oh, vedo che {name} si sta riprendendo dalla sbronza. Bentornato tra i vivi.',
      'Fermi tutti: {name} ha risposto giusto. Chiamate un\'ambulanza, potrebbe essere in stato di shock.',
      'Guarda guarda, {name} ricorda ancora come si fa. Non durerà, ma godiamocelo.',
      '{name} risponde giusto per la prima volta stasera, a quanto pare. Miracolo laico.',
    ],
  },
  phase1End: {
    family: [
      'Fine della prima fase! Solo i migliori andranno avanti, gli altri... beh, potranno guardare.',
      'Le domande di riscaldamento sono finite, ora si fa sul serio.',
      'Fase 1 archiviata. Qualcuno può festeggiare, qualcun altro può solo riflettere sulle proprie scelte di vita.',
    ],
    unfiltered: [
      'Fase 1 finita. Alcuni di voi possono festeggiare, altri dovrebbero solo vergognarsi in silenzio.',
      'Prima fase archiviata: qualcuno ha giocato, qualcun altro ha solo partecipato per errore.',
    ],
  },
  tournamentStart: {
    family: [
      'È il momento della fase a eliminazione: da qui in poi le domande si fanno più difficili e non c\'è pietà.',
      'Si comincia con l\'eliminazione diretta: un errore e siete fuori. Semplice, spietato, bellissimo.',
      'Da adesso si gioca tutti insieme, stessa domanda per tutti: chi sbaglia è fuori, chi resta va avanti. All\'infinito, finché non resta un solo sopravvissuto.',
    ],
    unfiltered: [
      'Ora si fa sul serio: chi sbaglia è fuori, senza appello, senza pietà, senza scuse.',
      'Fase a eliminazione: un errore e sparite. Semplice, brutale, meraviglioso.',
    ],
  },
  eliminationRoundIntro: {
    family: [
      'Tutti sulla stessa domanda: chi sbaglia saluta la compagnia.',
      'Nessuna scappatoia questa volta: stessa domanda, stesso destino.',
      'Chi risponde male stavolta è fuori dai giochi. Fatevi coraggio.',
    ],
    unfiltered: [
      'Stessa domanda per tutti: chi sbaglia saluta la compagnia, senza tante storie.',
      'Niente scuse stavolta: chi sbaglia è fuori, punto.',
    ],
  },
  eliminationSomeOut: {
    family: [
      '{names} eliminati con onore, o forse no. Chi resta, continui a tremare.',
      'Diciamo addio a {names}. La classifica è già più corta, e più cattiva.',
      '{names} escono di scena. Il pubblico (io) applaude comunque.',
    ],
    unfiltered: [
      '{names} fuori, e sinceramente non mi dispiace affatto.',
      'Ciao ciao {names}, non fatevi vedere troppo in giro dopo quella prestazione.',
      '{names} eliminati. Non erano pronti, diciamocelo con franchezza.',
      '{names} se ne vanno a casa, e onestamente era ora.',
      'Saluti a {names}: la porta è di là, non serve accompagnarvi.',
    ],
  },
  eliminationAllWrongContinue: {
    family: [
      'Avete sbagliato tutti quanti, quindi tecnicamente nessuno è eliminato: siete tutti ugualmente scarsi, si va avanti!',
      'Un disastro corale: nessuno passa il turno ma nessuno viene eliminato. Prossima domanda, ancora più cattiva.',
      'Se sbagliano tutti, non elimino nessuno: sennò resto senza pubblico. Si continua!',
    ],
    unfiltered: [
      'Siete tutti terribili in egual misura, quindi pari merito nell\'incompetenza. Si va avanti.',
      'Un disastro corale che definire imbarazzante è un eufemismo. Prossima domanda.',
      'Nemmeno uno giusto: complimenti, avete fatto peggio delle mie aspettative, e le avevo già basse.',
    ],
  },
  eliminationAllRightContinue: {
    family: [
      'Tutti giusti, nessuna eliminazione. Alzo ancora la difficoltà, non ve la caverete così facilmente.',
      'Bravi tutti, ma io non demordo: prossima domanda, più cattiva.',
    ],
    unfiltered: [
      'Tutti giusti? Ok, alzo il tiro: non ve la caverete sempre così facilmente.',
      'Bravi bravi, ma io non mi arrendo: la prossima è più cattiva.',
    ],
  },
  eliminationChampion: {
    family: [
      '{name} è l\'unico sopravvissuto rimasto in piedi: che nervi d\'acciaio!',
      'Non ha mai sbagliato una volta: {name} porta a casa la fase a eliminazione!',
    ],
    unfiltered: [
      '{name} è sopravvissuto a tutti: nervi d\'acciaio e fortuna sfacciata insieme.',
      'Non ha mai sbagliato: {name} porta a casa la fase a eliminazione, con merito o con culo, chi lo sa.',
    ],
  },
  matchWin: {
    family: [
      '{name} vince lo scontro e passa al turno successivo!',
      '{name} avanza, complimenti!',
    ],
    unfiltered: [
      '{name} passa il turno: gli altri possono riflettere sui propri errori.',
    ],
  },
  finalTie: {
    family: [
      '{names} chiudono a pari punti: stessa gloria e stessi punti per tutti.',
      'Pareggio in cima! {names} si dividono la vittoria senza litigare. Si spera.',
      'Nessuno stacca nessuno: vincono {names}, a pari merito.',
    ],
    unfiltered: [
      '{names} finiscono pari. Vincono tutti, quindi in pratica non ha vinto nessuno. Che palle.',
      'Pareggio tra {names}: stessi punti a tutti, così la smettete di rompere.',
    ],
  },
  finalWinner: {
    family: [
      '{name} è il campione assoluto di questa partita! Applausi virtuali per lui!',
      'Signore e signori, abbiamo un vincitore: {name}!',
      '{name} vince e si guadagna il diritto di prendere in giro tutti gli altri per il resto della serata.',
    ],
    unfiltered: [
      '{name} vince questa partita, e adesso ha pieno diritto di prendere per il culo tutti gli altri.',
      'Il campione è {name}. Per gli altri mi dispiace, ma non troppo.',
    ],
  },
  matchResumed: {
    family: [
      'Si riprende da dove eravamo. Io non mi sono mosso, voi invece vi ho visti.',
      'Finita la pausa! Occhi sullo schermo, il tempo ricomincia a correre.',
      'Rieccovi. Stavo quasi per giocare da solo, e avrei vinto.',
    ],
    unfiltered: [
      'Finita la pausa, chiappe sulla sedia: si riprende da dove eravamo.',
      'Rieccovi, finalmente. Quanto cazzo ci vuole per una pausa?',
      'Si riprende. Se avete cercato le risposte in bagno, fate schifo.',
    ],
  },
  backInRace: {
    family: [
      'Di nuovo in gara: {names}. Uscire per la pausa non conta come sbagliare.',
      'Rientro ufficiale per {names}: la pausa non elimina nessuno.',
    ],
    unfiltered: [
      'Di nuovo in gara: {names}. La pausa non elimina nessuno, purtroppo.',
      'Rientro ufficiale per {names}. Vi salva la pausa, non il cervello.',
    ],
  },
  sessionLeaderRoast: {
    family: [
      'Occhio a {name}: comanda la classifica generale della serata e già si sente un fenomeno.',
      '{name} sta dominando la classifica di sessione. Gli altri, un applauso di circostanza.',
      'La classifica generale dice {name} in testa. Vediamo se riesce a restarci.',
    ],
    unfiltered: [
      '{name} comanda la classifica e gli è già salita la puzza sotto il naso, si vede lontano un chilometro.',
      '{name} in testa alla generale: godetevela, di solito dura poco.',
    ],
  },
  sessionLastRoast: {
    family: [
      '{name} è ultimo nella classifica generale della sessione. Spero almeno vi stiate divertendo, {name}.',
      'Nella classifica di tutta la serata {name} è fanalino di coda. Coraggio, si può solo migliorare.',
      'Un pensiero per {name}, ultimo nella classifica generale: la serata è ancora lunga, per fortuna.',
    ],
    unfiltered: [
      '{name} è ultimo nella classifica generale. Onestamente, meritato.',
      '{name}, la classifica di stasera parla chiaro: sei il fanalino di coda, con merito.',
      '{name}, a questo punto la classifica è quasi un atto d\'accusa nei tuoi confronti.',
    ],
  },

  // ---- Fase "brainfighting": calcoli a mente col pulsante buzz ------------
  brainfightingStart: {
    family: [
      'Il torneo normale non è bastato a decidere un vincitore: si passa al brainfighting! Da qui si vince coi neuroni, non con la fortuna.',
      'Benvenuti al brainfighting: calcoli a mente, un pulsante rosso, e zero pietà. Chi arriva prima a {punti} vince tutto.',
      'Ora niente più risposte per tutti: solo chi si prenota per primo può rispondere. Preparate le meningi.',
    ],
    unfiltered: [
      'Il torneo normale non ha deciso niente: si passa al brainfighting, dove scoprirete se avete un cervello o solo un braccio veloce sul pulsante.',
      'Brainfighting, gente: calcoli a mente e un pulsante rosso. Vince chi arriva a {punti}, gli altri possono solo guardare e soffrire.',
    ],
  },
  brainfightNobodyBuzzed: {
    family: [
      'Nessuno si è prenotato in tempo: sarà stato un colpo di sonno collettivo, o solo un attacco di brainfarting generale. Si passa al problema successivo.',
      'Silenzio assoluto sul pulsante. O il problema era troppo difficile, o siete tutti in fase di brainfarting. Nuovo problema!',
    ],
    unfiltered: [
      'Nessuno si è prenotato: complimenti, avete fatto scena muta col cervello acceso. Prossimo problema.',
      'Zero prenotazioni. Un brainfarting di gruppo davanti a tutti. Si va avanti.',
    ],
  },
  brainfightCorrect: {
    family: [
      '{name} si prenota e risponde giusto! Un punto meritatissimo.',
      'Calcolo perfetto di {name}: punto guadagnato, si va al prossimo problema.',
      '{name} dimostra di avere davvero un cervello funzionante: punto!',
    ],
    unfiltered: [
      '{name} si prenota e la azzecca: per una volta il cervello ha battuto il braccio veloce. Punto meritato.',
      'Calcolo giusto di {name}, sorprendentemente. Punto in tasca.',
    ],
  },
  brainfightWrong: {
    family: [
      '{name} si prenota... e sbaglia. Un classico attacco di brainfarting sotto pressione. Fuori da questo problema, si torna al pulsante per gli altri.',
      'Coraggioso {name} a prenotarsi, peccato per il risultato. Zero punti, e un\'opzione in meno per chi tenta dopo.',
      '{name} si butta e sbaglia: il classico caso di fretta più che di cervello. Il problema continua per gli altri.',
    ],
    unfiltered: [
      '{name} si prenota e spara una cazzata clamorosa. Brainfarting totale sotto pressione. Fuori da questo problema.',
      '{name} ha avuto più fretta che sostanza: sbagliato. Un\'opzione in meno per chi ci prova dopo di te.',
    ],
  },
  brainfightAllWrongThisProblem: {
    family: [
      'Tre tentativi, tre fallimenti: un brainfarting di gruppo su questo problema. Passiamo a uno nuovo, con tutti di nuovo in gara.',
      'Nessuno è riuscito a risolverlo dopo tre prenotazioni: si cambia problema, tutti possono riprovarci da capo.',
    ],
    unfiltered: [
      'Tre su tre sbagliati: un brainfarting collettivo che definire imbarazzante è generoso. Problema nuovo, si riparte tutti alla pari.',
    ],
  },
  brainfightWinner: {
    family: [
      '{name} arriva per primo a {punti}: il cervello ha vinto, il brainfighting è suo!',
      'Partita chiusa a {punti}: {name} vince il brainfighting a suon di calcoli giusti!',
    ],
    unfiltered: [
      '{name} arriva a {punti} e si aggiudica il brainfighting: per una volta il cervello ha battuto tutto il resto.',
    ],
  },
  tabooStart: {
    family: [
      'Si gioca a Tabù! Spiegate, ma attenti a come parlate: di là c\'è chi non aspetta altro.',
      'Due squadre, cinque parole vietate, una lingua sola. Tenetela a freno.',
    ],
    unfiltered: [
      'Tabù! Cinque parole che non potete dire, e no, le parolacce non contano.',
      'Due squadre e un pulsante per zittire gli altri. Praticamente il sogno di una vita.',
    ],
  },
  tabooZero: {
    family: [
      'Zero parole con {name}. I gesti non erano vietati solo a teatro.',
      '{name} ha spiegato benissimo. A sé stesso.',
    ],
    unfiltered: [
      'Zero parole con {name}. Spiegava in codice o che cazzo faceva?',
      '{name}, zero. I tuoi compagni stanno valutando il divorzio.',
    ],
  },
  tabooGreat: {
    family: [
      '{n} parole in un turno! {name} parla poco e si fa capire benissimo.',
      '{name} ne fa indovinare {n}: ma questi si leggono nel pensiero?',
    ],
    unfiltered: [
      '{n} parole! {name} oggi ha mangiato pane e dizionario, porca miseria.',
      '{name} ne piazza {n}. Gli altri possono pure andare a casa.',
    ],
  },
  tabooWinner: {
    family: [
      'Vincono {team}! Chi ha perso può sempre dire che non si era capito.',
      'La serata delle parole è finita, e vincono {team}!',
    ],
    unfiltered: [
      'Vincono {team}! Gli altri imparino a parlare, poi ne riparliamo.',
      'Vincono {team}. Chi ha perso dia la colpa a chi spiegava, come sempre.',
    ],
  },
  impostorStart: {
    family: [
      'Uno di voi non sa niente. Ha solo un indizio e tanta faccia tosta. Buona fortuna a tutti.',
      'La parola è stata consegnata... quasi a tutti. {giri} per capire chi bluffa.',
      'Tra voi c\'è qualcuno che sta improvvisando. Il bello è che non sapete chi.',
    ],
    unfiltered: [
      'Uno di voi è completamente a digiuno e dovrà inventarsi tutto. Gli altri: non fatevi fregare come al solito.',
      'C\'è un impostore. Non sa niente, non capisce niente, e statisticamente vi frega lo stesso.',
    ],
  },
  impostorVote: {
    family: [
      'Momento delle accuse. Puntate il dito e sperate di aver capito qualcosa.',
      'Si vota. Ricordate: anche l\'impostore vota, e non voterà se stesso... probabilmente.',
    ],
    unfiltered: [
      'Si vota. Cercate di non accusare l\'unico che aveva capito la parola, come fate sempre.',
      'Dito puntato, coscienza pulita, cervello spento. Votate.',
    ],
  },
  impostorTieByLot: {
    family: ['Neanche la morra vi ha messo d\'accordo. A questo punto decide la sorte.'],
    unfiltered: ['Otto giri di sasso-carta-forbice senza cavare un ragno dal buco. Decido io a caso, complimenti.'],
  },
  impostorCaught: {
    family: [
      'Beccato! {name} era l\'impostore, e la parola era "{word}".',
      'Accusa azzeccata: {name}. La parola segreta era "{word}".',
    ],
    unfiltered: [
      '{name}, sei stato smascherato. La parola era "{word}" e tu non ne avevi la minima idea.',
    ],
  },
  impostorEscaped: {
    family: [
      'L\'impostore era {name}, e ve lo siete fatto scappare. La parola era "{word}".',
      'Sbagliato: era {name}. Punto all\'impostore, e la parola era "{word}".',
    ],
    unfiltered: [
      'Era {name}. Vi è passato davanti e avete guardato altrove. Parola: "{word}".',
    ],
  },
  impostorGuessed: {
    family: [
      'Colpo di scena: {name} era l\'impostore, l\'avete beccato, ma ha indovinato "{word}". Punto suo, tutti gli altri a zero.',
    ],
    unfiltered: [
      'L\'avete preso e vi ha fregato lo stesso: {name} ha tirato fuori "{word}" dal nulla. Punto suo, voi a mani vuote.',
    ],
  },
  gridNobodyFinished: {
    family: [
      'Neanche una casella indovinata. Nessun punto per nessuno.',
      'Griglia bianca per tutti: un brainfarting collettivo con schema a quadretti.',
    ],
    unfiltered: [
      'Zero caselle in tutta la sala. Siete stati tutti ugualmente inutili.',
    ],
  },
  gridWinner: {
    family: [
      'Punto a {name}: più caselle di tutti.',
      'La griglia premia {name}. Memoria e sangue freddo.',
      'Il punto della griglia va a {name}. Applausi!',
    ],
    unfiltered: [
      'Punto a {name}. Gli altri hanno la memoria di un pesce rosso.',
      'Vince la griglia {name}, mentre il resto della sala fissava le caselle vuote.',
    ],
  },
};

// Battute a tema legate al contenuto della categoria della domanda in corso. Usate solo
// quando la domanda appartiene a una di queste categorie, con una certa probabilità.
const CATEGORY_LINES = {
  'Formula 1': {
    wrong: {
      family: [
        '{name} esce di pista con quella risposta, altro che aerodinamica.',
        '{name} fa un testacoda clamoroso su questa domanda.',
        'Bandiera nera per {name}: squalificato per manifesta incompetenza.',
        '{name} rallenta come sotto safety car, ma qui non serviva affatto.',
      ],
      unfiltered: [
        '{name} si è schiantato contro il muro con quella risposta, altro che Formula 1.',
        '{name}, quella risposta è da ultimo classificato doppiato due volte.',
        '{name}, hai preso più bandiere nere tu con questa risposta che un intero campionato di incidenti.',
      ],
    },
    timeout: { family: ['{name} è rimasto fermo ai box mentre il tempo scorreva.'], unfiltered: [] },
    correctFast: { family: ['{name} risponde più veloce di un pit stop, roba da record!', '{name} scatta dalla pole e vince questa manche.'], unfiltered: [] },
    everyoneWrong: { family: ['Tutti fuori pista su questa domanda, che disastro da gran premio bagnato.'], unfiltered: [] },
    eliminationSomeOut: { family: ['{names} vanno a sbattere e sono fuori gara.'], unfiltered: [] },
  },
  'Automobili e Motori': {
    wrong: {
      family: [
        '{name} ha grippato il motore su questa risposta.',
        '{name}, quella risposta è andata in fumo come una marmitta bucata.',
        '{name} ha sbagliato marcia clamorosamente.',
      ],
      unfiltered: [
        '{name} ha le idee ingranate come un cambio arrugginito, complimenti.',
        '{name}, il tuo motore mentale ha bisogno di una revisione urgente, altro che tagliando.',
      ],
    },
    timeout: { family: ['{name} è rimasto in panne prima ancora di rispondere.'], unfiltered: [] },
    correctFast: { family: ['{name} accelera e risponde a tutto gas!'], unfiltered: [] },
    everyoneWrong: { family: ['Tutti in panne su questa domanda, che disastro meccanico collettivo.'], unfiltered: [] },
    eliminationSomeOut: { family: ['{names} restano a piedi e sono fuori gara.'], unfiltered: [] },
  },
  'Ingegneria del Veicolo': {
    wrong: {
      family: [
        '{name}, quella risposta si è deformata peggio di una zona d\'urto.',
        '{name} ha uno shimmy clamoroso nel ragionamento.',
        'Quella risposta di {name} non regge la dinamica del veicolo, altro che baricentro basso.',
      ],
      unfiltered: [
        '{name}, quella risposta ha meno struttura di un telaio corroso dalla ruggine.',
        '{name}, il tuo baricentro logico è completamente fuori asse, altro che stabilità.',
      ],
    },
    timeout: { family: ['{name} è rimasto bloccato come un differenziale grippato.'], unfiltered: [] },
    correctFast: { family: ['{name} risponde con la precisione di una sospensione ben calibrata!'], unfiltered: [] },
    everyoneWrong: { family: ['Struttura collassata su tutta la linea: nessuno ha retto l\'urto di questa domanda.'], unfiltered: [] },
    eliminationSomeOut: { family: ['{names} si deformano sotto la pressione e sono fuori.'], unfiltered: [] },
  },
  Calcio: {
    wrong: {
      family: [
        '{name} manda la risposta clamorosamente fuori, sopra la traversa.',
        'Cartellino rosso per {name}: espulso da questa domanda.',
        '{name} sbaglia un rigore a porta vuota con quella risposta.',
      ],
      unfiltered: [
        '{name}, quella risposta è da retrocessione diretta.',
        '{name}, sei da esonero immediato dopo quella risposta.',
      ],
    },
    timeout: { family: ['{name} resta fermo in fuorigioco mentre il tempo scorre.'], unfiltered: [] },
    correctFast: { family: ['{name} la mette all\'incrocio dei pali, gol clamoroso!'], unfiltered: [] },
    everyoneWrong: { family: ['Partita finita 0 a 0: nessuno ha segnato su questa domanda.'], unfiltered: [] },
    eliminationSomeOut: { family: ['{names} vengono espulsi ed escono anzitempo dal campo.'], unfiltered: [] },
  },
};

// Umore associato a ciascun gruppo di frasi: guida l'espressione del pupazzo lato client.
const MOODS = {
  welcome: 'happy',
  questionIntro: 'neutral',
  correctFast: 'happy',
  correctSlow: 'happy',
  wrong: 'evil',
  wrongSpecific: 'evil',
  timeout: 'evil',
  everyoneWrong: 'laugh',
  everyoneRight: 'happy',
  leaderChange: 'hype',
  lastPlaceRoast: 'evil',
  lastPlaceSurprise: 'shock',
  phase1End: 'neutral',
  tournamentStart: 'evil',
  eliminationRoundIntro: 'evil',
  eliminationSomeOut: 'shock',
  eliminationAllWrongContinue: 'laugh',
  eliminationAllRightContinue: 'neutral',
  eliminationChampion: 'celebrate',
  matchWin: 'hype',
  finalWinner: 'celebrate',
  finalTie: 'celebrate',
  matchResumed: 'happy',
  backInRace: 'happy',
  sessionLeaderRoast: 'hype',
  sessionLastRoast: 'evil',
  brainfightingStart: 'evil',
  brainfightNobodyBuzzed: 'laugh',
  brainfightCorrect: 'happy',
  brainfightWrong: 'evil',
  brainfightAllWrongThisProblem: 'laugh',
  brainfightWinner: 'celebrate',
  gridNobodyFinished: 'laugh',
  gridWinner: 'celebrate',
  tabooStart: 'happy',
  tabooZero: 'laugh',
  tabooGreat: 'celebrate',
  tabooWinner: 'celebrate',
  impostorStart: 'evil',
  impostorVote: 'evil',
  impostorTieByLot: 'laugh',
  impostorCaught: 'celebrate',
  impostorEscaped: 'laugh',
  impostorGuessed: 'evil',
};

// Battute che fanno partire i coriandoli DURANTE la partita. Quelle che annunciano il campione
// (brainfightWinner, eliminationChampion, finalWinner) non ci sono apposta: la schermata finale
// arriva subito dopo e la festa la fa lei. Prima partivano tre lanci di fila, e il mucchio del
// primo era già a terra quando cominciavano a cadere i coriandoli del finale.
const PARTY_LINES = new Set(['gridWinner', 'impostorCaught']);

// Battute di passaggio, dette mentre la domanda è già sullo schermo: a voce, se il presentatore
// sta ancora finendo quella di prima, si saltano invece di parlare sopra alla domanda.
const FILLERS = new Set(['questionIntro', 'eliminationRoundIntro']);

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// Sceglie il pool giusto da una voce { family, unfiltered }, tornando null se non applicabile.
function poolFrom(entry, mode) {
  if (!entry) return null;
  if (mode === 'unfiltered' && entry.unfiltered && entry.unfiltered.length) return entry.unfiltered;
  return entry.family && entry.family.length ? entry.family : null;
}

// ctx: { category, mode } — category è la categoria della domanda in corso (se pertinente),
// mode è 'family' (default) o 'unfiltered' (presentatore non family friendly).
function say(key, vars = {}, ctx = {}) {
  const { category = null, mode = 'family' } = ctx;
  let pool = null;

  if (category && CATEGORY_LINES[category] && CATEGORY_LINES[category][key] && Math.random() < 0.6) {
    pool = poolFrom(CATEGORY_LINES[category][key], mode);
  }
  if (!pool) {
    pool = poolFrom(LINES[key], mode);
  }
  if (!pool) pool = ['...'];

  let line = pick(pool);
  for (const [k, v] of Object.entries(vars)) {
    line = line.split(`{${k}}`).join(v);
  }
  return { text: line, mood: MOODS[key] || 'neutral', party: PARTY_LINES.has(key), filler: FILLERS.has(key) };
}

module.exports = { say };
