# Quiz Party

Quiz party multiplayer da salotto: risposte a scelta multipla abbinate a 4 tasti colorati (giallo, blu, arancione, verde), un presentatore-pupazzo animato con battute (anche cattive) e una fase a eliminazione che dura finché non resta un solo imbattuto. Il punteggio si accumula anche tra più partite giocate di fila nella stessa sessione.

Sette modalità: **Rush** e **Classica** (quiz a risposte con fase a eliminazione e sfida finale), **Solo Brainfighting** (dritti alla sfida finale), **Duello** (uno contro uno con la barra della vita), **Impostore** (gioco di parole e bluff), **Tabù** (a voce, in due squadre) e **Telepatia** (scrivere la stessa parola, anche in due). Duello, Impostore, Tabù e Telepatia sono spiegate più sotto.

Stack: **Node.js + Express + Socket.io** sul backend, **HTML/CSS/JS puro** sul frontend (nessun build step, nessun framework). Le domande vivono in un file JSON, niente database esterno da configurare.

## Come funziona il gioco

1. Un giocatore crea una partita scegliendo: visibilità (**chiusa** con codice a 5 caratteri, o **aperta** a chiunque), modalità, livello di difficoltà e categoria.
2. Gli altri entrano con il codice oppure scelgono la partita dalla lista di quelle **aperte**.
3. **Fase 1**: 10 domande a risposta multipla. Per rispondere ci sono **10, 20 o 30 secondi**, a scelta di chi crea la partita; vale anche per l'eliminazione (la domanda si chiude comunque in anticipo, appena tutti hanno risposto).
   - **Modalità Rush**: il più veloce a rispondere giusto prende **3 punti**, poi si scala di **3 diviso il numero di giocatori in gara** (in 8: 3, 2,63, 2,25 … 0,38). Chi sbaglia perde 1.
   - **Modalità Classica**: 2 punti a chiunque risponda giusto in tempo, indipendentemente dalla velocità. Chi sbaglia perde 1.
   - **"Non la so"**: zero punti, e nessuno aspetta la fine del tempo per te. C'è anche nella fase a eliminazione (vale come una risposta sbagliata) e nella sfida finale (rinunci a quel problema; se passano tutti si scopre la risposta e si va avanti).
   - Dopo ogni domanda il presentatore commenta il risultato — una battuta mirata su UN giocatore tra chi ha risposto male, che cita la sua risposta reale, e una su quello che è successo in classifica — e si passa alla domanda successiva solo quando **tutti i giocatori ancora nella partita cliccano "Pronto"** (o dopo 20 secondi di attesa, come rete di sicurezza). Chi ha abbandonato la partita in corso (vedi sotto) non viene più aspettato.
4. Finita la Fase 1, il migliore **50% (arrotondato per eccesso, minimo 2)** dei giocatori collegati accede alla **fase a eliminazione**, insieme a **tutti quelli a pari punti con l'ultimo che passa**. Gli altri diventano spettatori e vedono comunque lo show.
5. **Fase a eliminazione (a oltranza)**: stessa domanda per tutti i qualificati, contemporaneamente.
   - Chi risponde male è eliminato.
   - Se **sbagliano tutti**, per regola non viene eliminato nessuno: si va avanti comunque con una nuova domanda.
   - Se **rispondono tutti bene**, nessuna eliminazione: si continua con una domanda più difficile.
   - La difficoltà sale di un livello a ogni round — facile → medio → difficile → super difficile → impossibile 💀 — fino a fermarsi su "impossibile", e le domande vengono pescate senza ripetizioni finché il mazzo non si esaurisce, nel qual caso il mazzo si ricicla: la fase può durare, in teoria, all'infinito.
   - Si va avanti così finché non resta **un solo giocatore che non ha mai risposto male** in questa fase: è lui il vincitore della partita.
   - Anche qui: risultato commentato dal presentatore, poi si aspetta il click "Pronto" di tutti prima del round successivo.
6. **Punteggio di sessione**: alla fine di ogni partita si assegnano punti cumulativi in base al piazzamento finale — **1000 punti al 1° posto, 500 al 2°, 250 al 3°** — **più i punti fatti giocando**, che restano anche a chi viene eliminato. Nella Rush ogni punto della Fase 1 ne vale 3 × il numero di giocatori (in 8: 72 per la risposta più veloce, 720 al massimo), nella Classica 10 (200 al massimo), nell'Impostore 100. Sotto zero non si va. A fine partita chi conduce sceglie se **rigiocare** o **cambiare gioco** nella stessa stanza: il punteggio di sessione si somma partita dopo partita, per un vero e proprio torneo della serata. **A pari merito si condividono posizione e punti** (due primi: 1000 a testa, poi viene il terzo), in tutte le modalità.
7. Il presentatore virtuale — un pupazzetto animato che parla e cambia espressione — commenta ogni domanda, ogni risposta e l'esito finale. Durante la pausa tra una domanda e l'altra passa in primo piano al centro dello schermo, e la classifica mostra con una piccola animazione (frecce e scorrimento) chi ha appena scavalcato chi.

### Alcune scelte di design (dove le regole non erano specificate nel dettaglio)

Ho dovuto decidere alcuni dettagli che non avevi specificato — sono facilmente modificabili nel codice se non ti piacciono:

- **Punti delle domande**: le costanti `RUSH_TOP`, `CLASSIC_POINTS`, `WRONG_POINTS` e `sessionPerPoint` in cima a `server/lib/GameRoom.js`.
- **Nessuna risposta, o "Non la so"**: vale 0 punti, non -1 (la penalità si applica solo a una risposta sbagliata data attivamente). Durante la fase a eliminazione, invece, conta come "sbagliare" (coerente con lo spirito "chi non risponde giusto è fuori").
- **Piazzamento oltre il vincitore**: chi viene eliminato più tardi nella fase a eliminazione piazza meglio di chi è uscito prima; a parità di round di eliminazione, si usa come spareggio il punteggio di Fase 1. Chi non si è nemmeno qualificato per la fase a eliminazione piazza sotto tutti i qualificati, ordinato per punteggio di Fase 1.
- **Niente si ripete nella stessa serata**: domande, problemi del Brainfighting, caselle delle griglie parole dell'Impostore carte del Tabù e parole della Telepatia hanno una memoria unica (`server/lib/SessionMemory.js`). Vale tra torneo ed eliminazione, tra una partita e l'altra e anche **creando una stanza nuova** o dopo un riavvio del server, perché la memoria la portano i telefoni: ognuno annota i codici di ciò che ha visto e li consegna entrando in stanza (valgono quelli di tutti, non solo di chi la crea). Una serata dura 12 ore. Se il livello richiesto finisce si passa al più vicino; solo quando è finito **tutto** il mazzo delle discipline scelte si ricomincia, da ciò che è uscito da più tempo. A parità, si preferisce ciò che non è mai uscito nemmeno le altre sere.
- **Classifica di sessione per nickname**: il punteggio cumulativo di sessione è associato al nickname scelto dal giocatore (non al socket/dispositivo), così regge anche se qualcuno rientra da un altro telefono. In una stanza non ci possono essere due nomi uguali.
- **Codice partita**: 5 caratteri alfanumerici (senza caratteri ambigui tipo 0/O o 1/I).
- **Categorie di nicchia sempre escluse da "Tutte"**: l'esclusione vale anche nei casi limite in cui il mazzo di domande stesse per esaurirsi durante una partita lunghissima (es. una fase a eliminazione infinita) — il gioco allarga la ricerca ignorando la difficoltà, mai la categoria. Chi vuole giocare solo a Formula 1 o solo a Calcio deve selezionarli esplicitamente dai tasti categoria, e può combinarne quante ne vuole insieme (es. "Formula 1" + "Automobili e Motori").
- **Posizione della risposta corretta**: per ogni categoria e ogni livello di difficoltà, la risposta giusta è distribuita in modo equilibrato tra le 4 posizioni (circa un quarto delle domande per posizione), così non è possibile "indovinare" un pattern (es. rispondere sempre la prima opzione).
- **Pulsante "Pronto" — chi deve cliccarlo**: solo chi è ancora in gara. Gli spettatori — eliminati, chi ha abbandonato la partita, chi non partecipa al brainfighting — vedono la pausa ma non hanno niente da premere: la partita riparte da sola quando i giocatori sono pronti. Se qualcuno si disconnette mentre si aspetta il suo "pronto", non blocca gli altri: viene escluso automaticamente dal conteggio.
- **Chi viene preso in giro sulla risposta specifica**: tra chi ha attivamente sbagliato (non tra chi non ha risposto affatto), a meno che nessuno abbia dato una risposta sbagliata attiva — in quel caso si prende in giro chi non ha risposto in tempo.
- **Bug corretto in questa sessione**: la modalità Rush non assegnava mai punti in base alla velocità (mancava un parametro nella chiamata interna), dando sempre il punteggio fisso della modalità Classica. Ora Rush funziona davvero come descritto: più veloce = più punti.

## Avviare il progetto in locale

Richiede [Node.js](https://nodejs.org) 18 o superiore.

```bash
npm install
npm start
```

L'app sarà disponibile su `http://localhost:3000`. Apri più schede/browser (o dispositivi sulla stessa rete) per simulare più giocatori.

## Come metterlo online

### 1. Carica il codice su GitHub

```bash
git init
git add .
git commit -m "Prima versione di Quiz Party"
git branch -M main
git remote add origin https://github.com/TUO-USERNAME/quiz-party.git
git push -u origin main
```

(Crea prima il repository vuoto su github.com, senza README, poi usa l'URL che ti dà.)

### 2. Metti online il server (necessario per il multiplayer)

⚠️ **GitHub da solo non basta**: GitHub Pages ospita solo file statici, non può far girare un server Node.js con WebSocket. Serve un hosting che esegua codice Node — te ne consiglio uno gratuito e semplice:

**Render.com** (consigliato, supporta WebSocket nel piano gratuito):
1. Vai su [render.com](https://render.com) e crea un account (puoi collegarti con GitHub).
2. "New +" → "Web Service" → seleziona il repository appena creato.
3. Impostazioni:
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
4. Deploy. Dopo un paio di minuti avrai un URL tipo `https://quiz-party.onrender.com` da condividere con i tuoi amici.

Alternative equivalenti: **Railway.app**, **Fly.io**, oppure un piccolo VPS. Evita hosting "solo statici" (Netlify, Vercel senza funzioni serverless dedicate, GitHub Pages) perché non reggono le connessioni WebSocket persistenti di Socket.io.

⚠️ **Nota sulla persistenza delle domande aggiunte in-app**: sui piani gratuiti il filesystem può essere azzerato a ogni nuovo deploy. Le domande di base restano sempre (sono nel repository), ma le domande aggiunte dagli utenti tramite l'app potrebbero non sopravvivere a un redeploy. Per una persistenza solida in futuro, il modo più semplice è collegare un vero database (es. Postgres su Render/Supabase) al posto del file JSON — è un miglioramento possibile ma non necessario per iniziare a giocare.

## Come arrivare a 2000+ domande

Il gioco parte con **2754 domande** nel mazzo principale, divise in 18 categorie e **5 livelli di difficoltà** (facile, medio, difficile, super difficile, impossibile). 14 categorie sono incluse nella modalità "Tutte" (Storia, Geografia, Scienza e Natura, Sport, Cinema e TV, Serie TV, Musica, Cucina, Letteratura, Arte, Tecnologia, Fisica, Matematica, Cultura generale). Altre 4 sono **categorie di nicchia** — Automobili e Motori, Formula 1, Ingegneria del Veicolo, Calcio — pensate per gruppi di appassionati: **non compaiono mai nella modalità "Tutte"**, vanno selezionate esplicitamente (anche più di una insieme) dai tasti categoria quando si crea la partita. Il progetto può comunque continuare a crescere ulteriormente in due modi:

1. **Dall'interno del gioco**: c'è una schermata "Aggiungi una domanda" per inserirne di nuove una alla volta (utile per far contribuire tutto il gruppo di amici).
2. **In blocco via CSV**: usa lo script di importazione.

   Crea un file CSV con questa intestazione (in italiano, esattamente questi nomi colonna):

   ```csv
   categoria,difficolta,domanda,giallo,blu,arancione,verde,corretta
   Storia,facile,"In che anno è nata la Repubblica Italiana?",1946,1861,1918,1948,giallo
   ```

   - `difficolta`: `facile`, `medio`, `difficile`, `superdifficile` o `impossibile`
   - `corretta`: il colore giusto (`giallo`/`blu`/`arancione`/`verde`) oppure l'indice 0-3

   Poi importa con:

   ```bash
   node server/scripts/importCsv.js percorso/al/tuo/file.csv
   ```

   Puoi generare il CSV come preferisci: scrivendolo a mano, esportandolo da un foglio di calcolo, oppure chiedendo a un assistente AI di generartene un lotto in questo formato da incollare in un file — in quel caso ricontrolla sempre le risposte prima di importarle.

## Il presentatore-pupazzo

Il presentatore è un personaggio originale disegnato in SVG (non un'immagine, quindi resta leggero e si anima via CSS/JS). Ogni battuta arriva dal server insieme a un "umore" (`neutral`, `happy`, `evil`, `laugh`, `shock`, `hype`, `celebrate`) che cambia bocca e sopracciglia del pupazzo, e all'elenco dei file audio da suonare.

**Mai due volte la stessa battuta nella stessa partita.** Ogni stanza ha il suo copione in mano (`HostScript` in `server/lib/Host.js`) e segna quello che ha già detto. Finite le battute nuove per un certo momento, il presentatore tace. Da una partita all'altra preferisce quelle che in quella stanza non si sono ancora sentite.

**Due presentatori**, a scelta di chi crea la partita:
- **Sboccato** (quello di base): parolacce e insulti per tutti, circa 730 battute. Prima colpisce chi ha sbagliato, poi dice il resto. Se la prende con la prestazione, mai con quello che uno è: niente insulti a categorie di persone e niente bestemmie (c'è una prova che lo controlla).
- **Educato**: circa 300 battute, pungenti ma senza turpiloquio.

La sala d'attesa dice a tutti quale dei due c'è.

**Quando interviene**: quando uno entra in sala d'attesa, a ogni domanda, a ogni risultato, con chi sbaglia tre volte di fila, con l'ultimo in classifica, con chi non preme "Pronto" dopo 9 secondi, con chi esce e con chi rientra, a ogni turno di Tabù, con chi all'Impostore non scrive niente o vota la persona sbagliata, e a fine partita prima col vincitore e poi con l'ultimo. La vittima è sempre, tra chi se l'è meritata, quella **presa in giro meno volte** in quella partita: ce n'è per tutti.

**La battuta sulla risposta sbagliata** cita la risposta data davvero. Se la domanda ne ha una scritta apposta (`wrongRoasts` in `questions.json`, 46 battute nelle due versioni) usa quella; altrimenti una di `wrongSpecific`. Formula 1, Automobili e Motori, Ingegneria del Veicolo e Calcio hanno anche battute a tema (`categories`).

### La voce

Le battute sono **già registrate** in `public/voce/`: stessa voce su ogni telefono, niente servizi esterni, niente da pagare. La voce è generata al computer con [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) di Supertone Inc. (voce 6), e ogni battuta è stata ricontrollata con un riconoscitore vocale. Il codice di Supertonic è MIT, ma il modello è sotto licenza **OpenRAIL-M**, che vale anche per gli audio prodotti: tra le altre cose bisogna dire che la voce è artificiale (il gioco lo scrive dove si sceglie il presentatore) e non la si può usare per diffamare, denigrare o molestare qualcuno. Qui gli insulti sono uno scherzo tra persone che hanno scelto di giocarci; fuori da quel contesto la licenza va riletta. I nomi sono file a parte (circa 720 tra nomi, diminutivi e soprannomi) che il telefono attacca davanti alla frase; chi ha un nome fuori elenco viene chiamato "fenomeno", "genio", "coso". Il nome dice anche se parlare al maschile o al femminile. Le risposte citate e i nomi in mezzo alla frase si leggono nel fumetto ma non si sentono.

Nella stessa stanza deve parlare un telefono solo, perciò **di base la voce è accesa su quello di chi conduce e spenta sugli altri**; ognuno può cambiarla per il suo, dalla sala d'attesa o dal menu in alto a sinistra. Due battute vicine vanno in fila, col fumetto che cambia quando comincia a dirle; se la domanda è già partita quelle di passaggio si saltano, e nel Tabù il presentatore tace per tutto il turno.

### Aggiungere battute o nomi

1. Le battute stanno in `server/data/presentatore.json`, per momento di gioco. `{name}` va solo all'inizio; `[tra quadre]` quello che si legge ma non si sente; `(o|a)` maschile e femminile. I nomi stanno in `strumenti/nomi.txt`.
2. `python3 strumenti/voci.py --modelli CARTELLA` registra quello che manca e toglie quello che non serve più (come procurarsi i modelli è scritto in cima al file).
3. `npm test` dice se è rimasta qualche battuta senza voce. Finché non la si registra, il gioco la mostra solo nel fumetto.

## Uscire dalla partita o dalla stanza

Il pulsante in alto a sinistra ha due opzioni:

- **Esci dalla partita**: passi nella sala **"Fuori dalla partita"**, dove vedi a che punto sono gli altri (domanda, round, manche), chi è in gara e i punti, aggiornati in tempo reale. Il pulsante **"Rientra in partita"** ti riporta dentro quando vuoi. Nel frattempo nessuno ti aspetta: le domande del torneo saltate valgono zero, nell'Impostore il tuo turno passa, e se durante l'eliminazione comincia un round senza di te sei eliminato (e il pulsante diventa "Torna a guardare"). Se nell'Impostore la manche successiva non può partire perché manchi tu, il presentatore ti chiama e ti aspetta un minuto. A partita finita vieni portato alla classifica con gli altri.
- **Esci dalla stanza**: te ne vai del tutto e il posto si libera subito.

Nella sala di chi è fuori non arrivano mai domande, risposte o parole segrete: solo l'andamento.

## Pausa e cambio di gioco

**Quando escono tutti dalla partita, la partita va in pausa**: tempo fermo, domanda aperta, turni e punti al loro posto. A quel punto chi conduce sceglie:

- **Riprendi la partita**: rientrano tutti insieme nel punto esatto in cui si era. Chi deve ancora rispondere ha almeno 8 secondi.
- **Cambia gioco**: si rifanno le scelte da capo (modalità, discipline, dettagli) e si torna tutti in sala d'attesa, stesso codice, con la classifica della serata. La partita interrotta si chiude senza punti serata; quelli già presi restano.

Mentre si esce uno alla volta, quando dentro resta **un solo giocatore in gara** la partita si ferma lo stesso: può aspettare, uscire anche lui, oppure continuare senza gli altri. Senza questa fermata l'ultimo a uscire verrebbe proclamato vincitore. Chi durante l'eliminazione esce per primo e per questo risulta eliminato, se entro due minuti escono anche gli altri torna in gara alla ripresa.

Si può cambiare gioco anche dalla classifica finale e dalla sala d'attesa, dove chi arriva a serata iniziata può entrare col codice. Una modalità si può avviare solo se siete abbastanza (cinque per l'Impostore, quattro per il Tabù, due per la Telepatia e il Duello).

## Chi può avviare la partita

Chi ha creato la stanza, sempre. Se la sua scheda si addormenta o cade, il posto resta suo; se manca da più di un minuto lo sostituisce il primo presente, così gli altri non restano bloccati, ma appena torna il ruolo torna suo. Passa di mano per davvero solo se esce dalla stanza di sua volontà. In sala d'attesa chi si disconnette resta in elenco per cinque minuti, e chi può avviare ha un pulsante "Togli" per non aspettarlo.

## Struttura del progetto

```
quiz-party/
├── package.json
├── server/
│   ├── server.js            # Express + Socket.io, gestione lobby/matchmaking/sessione
│   ├── lib/
│   │   ├── GameRoom.js      # Stato di gioco: fase 1, eliminazione a oltranza, brainfighting, punteggio di sessione
│   │   ├── SessionMemory.js # Memoria della serata: cosa è già uscito, e cosa pescare dopo
│   │   ├── QuestionBank.js  # Caricamento/filtro/aggiunta domande del mazzo principale
│   │   ├── BrainfightingBank.js  # Caricamento/filtro dei problemi della fase brainfighting
│   │   ├── GridGame.js      # Generazione e validazione delle sfide a griglia 2x2
│   │   ├── ImpostorGame.js  # Regole pure della modalità impostore (voto, morra, punteggio)
│   │   ├── ImpostorPhase.js # Svolgimento della modalità impostore dentro la stanza
│   │   ├── TabooPhase.js    # Modalità Tabù: squadre, turni, carta, punti
│   │   ├── TelepatiaPhase.js # Modalità Telepatia: coppie, tentativi, parole uguali, punti
│   │   ├── DuelPhase.js     # Duello: vita, argomenti, sabotaggi, minigiochi e premi
│   │   ├── MatchClock.js    # L'orologio della partita: tutte le attese passano di qui, così si può fermare
│   │   ├── MatchPause.js    # Pausa, ripresa e cambio di gioco
│   │   ├── Host.js          # Il presentatore: sceglie la battuta e non la ripete nella stessa partita
│   │   └── HostVoice.js     # Quali registrazioni mettere in fila per dirla
│   ├── data/questions.json  # Le 2754 domande del mazzo principale (+ quelle aggiunte)
│   ├── data/brainfighting.json  # Gli 885 problemi della fase brainfighting
│   ├── data/griddata.json   # Archivio soggetti/attributi per le sfide a griglia
│   ├── data/impostorwords.json  # 400 coppie parola-indizio per la modalità impostore
│   ├── data/taboowords.json     # 637 carte del Tabù: parola e cinque parole vietate
│   ├── data/telepatiawords.json # 477 parole di partenza della Telepatia (16 temi)
│   ├── data/presentatore.json   # Il copione: battute educate e sboccate, momento per momento
│   ├── data/voci.json       # Elenco delle registrazioni (lo scrive strumenti/voci.py)
│   ├── data/rosters/        # Rose complete dei 24 club usati nella griglia del calcio
│   └── scripts/             # Import da CSV, parsing delle categorie Wikipedia, merge dei roster, griglia F1
├── public/
│   ├── index.html            # Schermate + markup del pupazzo SVG
│   ├── style.css             # Grafica: studio TV di sera, tasti di plastica stile controller
│   ├── icons.svg             # Icone di modalità e discipline (Phosphor, licenza MIT)
│   ├── voce/                 # Le registrazioni del presentatore
│   ├── fonts/                # Lilita One e Rubik, ospitati qui (licenza OFL), niente Google Fonts
│   └── app.js                # Tutta la logica del client (schermate, socket, pupazzo)
├── strumenti/                # Registrare la voce: voci.py, elenco-voci.js, nomi.txt
└── test/                     # Test automatici: `npm test`
```

## Test

```
npm test
```

Dodici suite, 558 controlli, nessuna dipendenza da installare oltre a quelle del progetto. Girano sulla logica di gioco senza avviare il server (`io` viene simulato):

- `test_reconnect_ready.js` — chi deve premere "Pronto", e cosa ritrova chi rientra dopo una disconnessione;
- `test_brainfight_rules.js` — traguardo configurabile, resa sulla griglia, pareggi, soluzioni mostrate;
- `test_impostor.js` — regole della modalità impostore: parole, voto, morra, punteggio, imprevedibilità del ruolo;
- `test_impostor_phase.js` — manche intere giocate dall'inizio alla fine, compresa la verifica che la parola segreta non finisca mai in un evento visibile a tutti;
- `test_ripetizioni.js` — niente torna nella stessa serata (domande, problemi, griglie, parole, stanze diverse) e il mazzo non contiene doppioni;
- `test_pausa.js` — partita ferma e ripresa, ultimo rimasto dentro, cambio di gioco con i punti della serata, taglio del torneo a pari punti;
- `test_rientro.js` — tempo per rispondere, rientro col nome a partita in corso, partita che si ferma se cadono tutti;
- `test_taboo.js` — mazzo del Tabù, segretezza della carta, mosse, squadre, punti;
- `test_presentatore.js` — partite intere in ogni gioco senza una battuta ripetuta, ogni battuta con la sua registrazione, maschile e femminile, prese in giro divise tra tutti;
- `test_quiz_punti.js` — punti di Rush e Classica, punti serata della Fase 1, "Non la so", "Pronto" premuto subito;
- `test_telepatia.js` — quando due parole sono la stessa, coppie che girano, segretezza, tentativi, punti, chi esce e chi rientra;
- `test_duello.js` — danni, sabotaggi, premi, chi vince ogni minigioco e quando si rifà, segretezza, chi esce, 40 duelli interi.

In più c'è un test **end-to-end** che non fa parte di `npm test`, perché richiede Playwright e Google Chrome: `test/e2e_riconnessione.js` avvia il server vero, apre giocatori in browser veri e ricarica le pagine a metà partita (durante la pausa, durante una domanda, chiudendo e riaprendo la scheda, con due giocatori nello stesso browser). Si lancia con `npm install --no-save playwright` e poi `node test/e2e_riconnessione.js`. `test/e2e_menu.js` percorre home e creazione della partita su un telefono piccolo. `test/e2e_giri.js` gioca una partita all'Impostore dalle scelte fino al pareggio. `test/e2e_rapida.js` gioca l'Impostore in versione rapida e una Rush intera con "Non la so". `test/e2e_pausa.js` esce, riprende e cambia gioco tre volte nella stessa stanza, con giocatori che arrivano a metà. `test/e2e_rientro.js` rientra da telefoni senza memoria, col solo nome: stanza aperta, stanza col codice, telefono spento di colpo, tutti scollegati. `test/e2e_taboo.js` gioca una partita intera a Tabù in cinque. `test/e2e_telepatia.js` gioca a Telepatia in due e poi in quattro, a coppie. `test/e2e_duello.js` gioca un duello intero, con tutti e quattro i minigiochi, e poi uno in tre. `test/e2e_voce.js` suona le registrazioni vere e controlla chi parla, quando, che non si parli sopra e che taccia al momento giusto. `test/e2e_schede.js` prova cinque giocatori in cinque schede dello stesso browser, addormentate come su un tablet. `test/e2e_ripetizioni.js` gioca due stanze di seguito, con un riavvio del server in mezzo, e verifica che le domande già viste non tornino. Allo stesso modo `test/e2e_griglia.js` gioca una griglia nel browser e verifica che un nome già usato si possa spostare liberando la sua casella.

## Fase "brainfighting"

Se dopo 10 round della fase a eliminazione normale restano ancora **2 o più sopravvissuti**, la partita passa a una fase finale speciale: il brainfighting. Da qui in poi:

- **Nessuno viene mai eliminato**: si gioca sempre tra tutti quelli entrati in questa fase.
- Ogni problema è un **calcolo mentale** (2 minuti per prenotarsi) nella categoria scelta per la stanza, se ha contenuto adatto — altrimenti si ricade automaticamente sulle 5 categorie numeriche disponibili: Automobili e Motori, Formula 1, Ingegneria del Veicolo, Matematica, Fisica.
- Compare solo un **pulsante rosso "BUZZER"**: chi lo preme per primo si prenota. Solo lui vede le 4 opzioni diventare cliccabili; agli altri appaiono ma "sfumate" (non cliccabili).
- Una volta premuto il buzzer si hanno **solo 5 secondi** per scegliere: bisogna prenotarsi già sapendo la risposta, non si fa in tempo a risolvere il problema dopo.
- Nei problemi di calcolo compare una **piccola calcolatrice** sotto al buzzer (alcuni conti sono volutamente troppo lunghi da fare del tutto a mente).
- **Risposta giusta**: +1 punto, si passa a un problema completamente nuovo (opzioni fresche, difficoltà che sale di un livello).
- **Risposta sbagliata**: 0 punti, quel giocatore non può più riprenotarsi su **questo stesso problema** (potrà farlo dal prossimo), e la sua opzione sparisce dalle scelte per chi si prenota dopo di lui.
- Se **3 tentativi falliscono** sullo stesso problema, si passa comunque a uno nuovo, senza assegnare punti a nessuno: evita che qualcuno vinca un punto "per esclusione" sull'unica opzione rimasta, senza vero merito.
- **Vince l'intera partita** chi arriva per primo al traguardo, che si sceglie alla creazione della stanza (**1, 2, 3, 5 o 7 punti**; 3 di default). Se due giocatori ci arrivano appaiati — possibile, perché una griglia può premiare più giocatori insieme — si continua a oltranza finché uno non stacca l'altro: nessun campione sorteggiato.

Il mazzo dedicato (`server/data/brainfighting.json`, 885 problemi) non si ripete mai nella stessa serata, con lo stesso criterio del mazzo principale. Lo stesso vale per le caselle delle griglie: una coppia di criteri già proposta non torna finché ce n'è una nuova.

### Modalità "Solo Brainfighting"

Alla creazione della partita si può scegliere **"Solo Brainfighting"** come modalità (accanto a Rush e Classica): si saltano del tutto fase 1 ed eliminazione, e si va dritti ai problemi col pulsante rosso tra tutti i giocatori collegati. Vince chi arriva per primo al traguardo scelto.

### Sfida a griglia 2×2

Per alcune categorie, al posto del problema col buzzer può comparire una **griglia 2×2**: due criteri sulle righe, due sulle colonne, e ogni casella va riempita con un soggetto che soddisfa **entrambi** i criteri incrociati. Qui **non c'è il buzzer**: tutti giocano contemporaneamente per 3 minuti.

- Il punto va a **chi ha completato più caselle**. A parità lo prendono **tutti i pari merito**; se la griglia resta bianca per tutti, non lo prende nessuno.
- Chi completa tutte e quattro le caselle chiude subito la sfida.
- Il pulsante **"Mi arrendo"** permette di ritirarsi: si tengono le caselle già completate, ma non se ne possono aggiungere altre. Se si arrendono tutti si passa subito ai risultati, senza aspettare lo scadere.
- A fine sfida, nelle caselle rimaste vuote compare **una risposta che sarebbe stata valida** (in corsivo, tratteggiata, per distinguerla da quelle indovinate).

- **Calcio**: squadre in cui si è giocato, trofei vinti, nazionalità (es. "Ha giocato nella Juventus" × "Ha giocato nel Real Madrid" → Zidane, Higuaín, Di María, Cannavaro...)
- **Formula 1**: scuderie per cui si è corso, titoli mondiali, nazionalità
- **Cinema e TV / Serie TV**: film e serie in cui si è recitato, registi, premi
- **Geografia**: confini, continente, sbocchi sul mare, dimensione, appartenenza a UE/euro

Regole della griglia: **qualunque** risposta che rispetti entrambi i criteri è valida (non c'è una sola soluzione "giusta"); si può sbagliare e riprovare all'infinito sulla stessa casella; **non si può usare lo stesso nome in due caselle diverse**.

Siccome un nome può essere valido in più caselle ma l'unico possibile in una sola, una scelta giusta può bloccare la griglia (es. la Spagna messa in "confina con Francia × più grande della Svizzera", quando era l'unica risposta per "confina con Francia × confina con Andorra"). Per questo **una casella già riempita si può liberare toccandola**: il nome torna disponibile e lo si sposta dove serve. Provando un nome già usato, il gioco evidenzia la casella in cui si trova. Liberare non costa punti, solo tempo. Il generatore garantisce che la griglia sia completabile con quattro nomi diversi, non che ogni scelta giusta porti a completarla. Per inserire un nome bisogna **cliccare il suggerimento** che compare digitando (evita ambiguità: scrivendo "Alonso" si conferma "Fernando Alonso"). Il generatore verifica sempre che la griglia sia completabile con 4 nomi distinti e scarta quelle banali risolvibili da un solo nome.

L'archivio dei soggetti è in `server/data/griddata.json`. **È scritto a mano e quindi parziale**: una risposta corretta ma non presente in archivio verrà rifiutata. L'autocomplete mitiga il problema mostrando solo i nomi effettivamente riconosciuti. Ampliare l'archivio è semplice: basta aggiungere voci con i loro attributi.

## Modalità "Impostore"

Un gioco di parole e bluff, senza domande a risposta multipla. **Servono almeno 5 giocatori**: sotto, il voto diventa un lancio di dado.

1. A ogni manche tutti ricevono la stessa **parola segreta**, tranne uno: l'**impostore**, che vede la scritta "Sei l'impostore" e solo un **indizio** della stessa famiglia (es. parola *Pizza*, indizio *Forno*). La carta è **uguale per tutti**, scura: con un riquadro verde o rosso il ruolo si leggeva nel riflesso sugli occhiali.
2. **Tre giri di parole**: a turno ognuno consegna una parola sola che dimostri di conoscere quella segreta, senza regalarla all'impostore. Il turno passa appena la parola arriva (al massimo 45 secondi). Chi apre cambia a ogni giro, perché parlare per ultimi è un vantaggio enorme. Tutti vedono tutte le parole, divise per giocatore e per giro.
   - **Rapida**: scrivono **tutti insieme**, con un tempo a scelta (45, 60 o 100 secondi). Si vede chi è pronto, non cosa ha scritto; finché manca qualcuno si può cambiare parola; pronti tutti, le parole si scoprono insieme. Due uguali nello stesso giro valgono entrambe.
   - Chi sa la parola segreta non la può scrivere. Se invece la scrive l'**impostore**, il gioco la prende come le altre e non gli dice niente: rifiutandola gliela confermerebbe.
3. **Voto**: ognuno accusa chi pensa sia l'impostore. Vince l'accusa con più voti.
4. **Pareggio**: i pari merito si sfidano a **sasso-carta-forbice**, tutti insieme. Chi tira il simbolo vincente si salva, chi resta per ultimo è l'accusato. I tiri restano nascosti finché non hanno tirato tutti.
5. **Punti**:
   - impostore scoperto → un punto a chi lo ha votato (non a lui, se ha votato se stesso per mimetizzarsi);
   - impostore non scoperto → un punto a lui solo;
   - impostore scoperto che **indovina la parola** → ribalta la manche: punto suo, tutti gli altri a zero. Per provarci ha 100 secondi.

Chi crea la stanza sceglie **quanti giri di parole** si fanno prima di ogni voto (1, 2 o 3) e **quante manche** si giocano (3, 5, 8, o **una a testa**, cioè tante quanti i giocatori). L'esito di ogni manche, anche dell'ultima, resta sullo schermo finché non sono pronti tutti. Vince chi ha più punti alla fine; ogni punto vale anche 100 punti serata, e chi chiude a zero non ne prende. L'impostore viene sorteggiato dando più probabilità a chi lo è stato meno volte, ma mai in modo prevedibile: nemmeno all'ultima manche si può dedurre a chi tocca, e non capita mai due volte di fila alla stessa persona.

Le parole sono in `server/data/impostorwords.json` (**400 coppie parola-indizio su 20 temi**) e **non si ripetono mai nella stessa sessione**. La parola segreta e il ruolo non passano mai per un evento di stanza: vengono mandati solo al diretto interessato, così nemmeno aprendo la console del browser si scopre chi bluffa.

## Modalità "Tabù"

Si gioca **a voce, in due squadre** (Arancioni e Blu), almeno in quattro.

1. In sala d'attesa le squadre sono già fatte e pari. Ognuno può cambiare la sua, chi conduce può mescolarle.
2. A turno uno spiega. Quando è pronto preme "Comincia" e sul suo telefono compare la **carta**: una parola da far indovinare ai compagni e **cinque parole vietate**.
3. I compagni indovinano a voce. Chi spiega preme **"Indovinata"** (+1) oppure **"Passo"** (massimo tre a turno, senza penalità), e arriva subito la carta dopo.
4. Gli **avversari vedono la stessa carta** e hanno il pulsante **"Tabù!"**: se scappa una parola vietata premono, suona il cicalino su tutti i telefoni, la squadra perde un punto e si cambia carta.
5. A tempo scaduto si rivedono le parole del turno e tocca all'altra squadra. Spiega sempre chi l'ha fatto meno volte.

Chi crea la stanza sceglie i **secondi per turno** (45, 60 o 90) e i **turni per squadra** (uno a testa, 3, 5 o 8). La squadra che vince prende 1000 punti serata a testa, l'altra 500; in pareggio 1000 a tutti; chi chiude a zero o sotto non ne prende. Se una squadra resta con un solo giocatore e in tutto si è ancora in quattro, qualcuno passa di là da solo.

La carta non arriva mai ai telefoni di chi deve indovinarla, nemmeno nascosta. Le carte sono in `server/data/taboowords.json` (**637**) e non si ripetono nella stessa serata. Finché si gioca lo schermo resta acceso, sui telefoni che lo permettono.

## Modalità "Duello"

**Uno contro uno**, a colpi di domande, finché uno dei due resta senza vita.

1. A turno si sceglie l'**argomento** tra quattro. Alla domanda rispondono **tutti e due**: si prende quello su cui l'altro è scarso.
2. Se la sa uno solo, l'altro perde **25 di vita**. Se la sapete tutti e due, il più lento perde **10**. Se non la sa nessuno, niente. Dalla nona domanda i colpi salgono a 35 e 15.
3. Chi sceglie può aggiungere un **sabotaggio** contro l'altro, uno per tipo a partita: metà tempo, risposte che cambiano posto, una risposta coperta.
4. Ogni tre domande c'è un **minigioco**. Prima si vedono regole e premio, e si parte solo quando tutti e due hanno premuto **"Capito"**.

I minigiochi girano tutti prima di ripetersi:

- **Riflessi**: premere quando il pulsante diventa verde. Chi parte prima perde. Sotto i 20 millesimi di differenza si rifà.
- **Cronometro cieco**: fermare il tempo a 7 secondi esatti, coi numeri che spariscono dopo 2.
- **Sequenza**: ripetere i tasti che si accendono. Se ci riescono tutti e due si allunga: 4, 6, 8, 10.
- **Colore bugiardo**: premere il colore in cui è scritta una parola, non quello che dice. Ogni errore costa un secondo.

**I tempi li misura ogni telefono per conto suo**, dal momento in cui la cosa compare sul suo schermo. Vale anche per chi risponde prima alle domande: una connessione lenta non decide niente.

I premi: **scegli tra tre domande** (alla prossima ne leggi tre e quella che prendi vale per tutti e due), **colpo doppio**, **scudo**, **25 di vita**, **un sabotaggio in più**. Non esce mai un premio che non serve, come la vita a barre piene.

Chi crea la stanza sceglie discipline, livello, secondi per rispondere e **vita** (60, 100 o 150; con 100 di solito si finisce in 11 domande circa). Oltre ai 1000 e 500 punti serata, ognuno ne prende **5 per ogni punto di vita tolto all'altro**. Se nella stanza siete in più di due gli altri guardano: **chi vince resta**, e lo sfida chi ha duellato di meno.

## Modalità "Telepatia"

Pensata per **due giocatori**; da quattro in su si gioca a coppie, in gara tra loro.

1. Escono **due parole** a caso, per esempio Mare e Pizza. Ognuno scrive di nascosto **la parola che secondo lui le unisce**.
2. Si scoprono insieme. Se sono la stessa, manche vinta. Altrimenti **diventano loro le due parole da unire** e si riprova, fino a otto volte.
3. Prima ci si trova, più vale: **8 punti** al primo tentativo, 7 al secondo, giù fino a 1. Ogni punto vale **20 punti serata**, oltre ai soliti 1000/500/250 (chi non fa punti non prende niente).

Singolare e plurale valgono come la stessa parola (gatto e gatti sì, porta e porto no). Si scrive una parola sola, e non valgono quelle già comparse sullo schermo nella manche né quelle con cui si è già vinta una manche. Chi non scrive in tempo lascia in gioco la sua parola di prima.

**In due** la classifica finale dà un verdetto con la percentuale di intesa. **In tanti** le coppie cambiano a ogni manche, in modo che ognuno giochi con tutti; se si è dispari c'è un terzetto, dove bastano due parole uguali ma i punti vanno solo a chi le ha scritte.

Chi crea la stanza sceglie i **secondi per tentativo** (20, 30 o 45) e le **manche** (3, 5 o 8). Le parole di partenza sono in `server/data/telepatiawords.json` (**477**) e non si ripetono nella stessa serata. Quello che uno scrive non arriva agli altri telefoni finché non si scopre.

## Riconnessione e statistiche

Si può ricaricare la pagina o chiudere il browser a metà partita — per rispondere a un messaggio, per sbaglio, per un aggiornamento — e rientrare.

**Tolleranza di 60 secondi.** Chi si disconnette non esce dalla partita: per un minuto il gioco lo considera ancora presente, lo aspetta nella pausa del "Pronto" (sempre entro il tetto di 20 secondi della pausa), lo tiene tra chi riceve la domanda e non lo elimina per assenza. Se rientra in tempo ritrova il suo posto; se non torna, allo scadere del minuto la partita smette di aspettarlo. Senza questa tolleranza, ricaricando durante la pausa il gioco partiva subito con la domanda successiva e chi rientrava si ritrovava spettatore.

**Rientrare col proprio nome.** Si può sempre rientrare, anche a partita in corso e da un altro telefono, a patto di usare **lo stesso nome di prima** (maiuscole e minuscole non contano):

- **stanze aperte**: da "Partite aperte" compaiono in cima quelle in cui c'era qualcuno con quel nome che adesso manca, con il punto a cui sono arrivate e il pulsante "Rientra". Le altre partite già cominciate non si vedono;
- **stanze col codice**: non compaiono in nessun elenco, si rientra da "Ho un codice" con lo stesso nome.

Si ritrovano posto, punti e stato: chi nel frattempo è stato eliminato rientra per guardare. Vale anche per chi era uscito dalla stanza di sua volontà; se intanto gli altri hanno cominciato un'altra partita, nel torneo e nell'Impostore gioca da quel momento, altrimenti guarda fino alla successiva. Siccome il nome è la chiave, **in una stanza non possono esserci due nomi uguali**. Un posto occupato non si può prendere: il server controlla che dall'altra parte risponda qualcuno, così un telefono spento di colpo non tiene occupato il suo posto.

**Se cadono in tanti.** Se si scollegano tutti, la partita si ferma subito: tornando entro un minuto riparte da sola, più tardi ci si ritrova fuori, in pausa, e chi conduce sceglie se riprenderla. Se in gara resta collegato uno solo, passato il minuto la partita si ferma e lui decide se aspettare o continuare.

**Provare da soli con più schede.** Tablet e telefoni addormentano le schede in secondo piano, e per il server sembrano cadute. La scheda che si sta guardando garantisce per le altre dello stesso browser: in elenco risultano "scheda in pausa" e i loro turni non saltano. Ogni giocatore ha un'identità fissa e un gettone segreto salvato nella sua scheda: cambiando connessione non perde niente e non compare due volte.

**Sessione per scheda.** Codice stanza e nickname sono salvati nella scheda (sopravvivono al refresh) e, come riserva, nel browser (sopravvivono alla chiusura, per sei ore). La riserva del browser può solo riprendere un posto rimasto libero, mai crearne uno: così due giocatori nello stesso browser, in due schede, non si scambiano l'identità al refresh, e aprire una nuova scheda non fa entrare un doppione. Alla riapertura il gioco chiede da solo di rientrare (evento `lobby:reconnect`). Il server riconosce il giocatore dal gettone (o dal nome, se il posto è vuoto), gli restituisce **punteggio, qualificazione e stato di eliminazione** esattamente come li aveva lasciati, e gli ridisegna davanti il momento preciso della partita:

- **domanda ancora aperta**: la ritrova con il tempo che resta davvero, e può rispondere;
- **domanda chiusa**: la vede congelata, con la sua risposta se aveva fatto in tempo a darla, e il pulsante "Pronto";
- **griglia**: le caselle già indovinate tornano al loro posto;
- **buzz, classifica finale, modalità impostore**: ritrova la schermata corrente (nell'impostore, il proprio ruolo gli viene rimandato in privato).

Chi era spettatore resta spettatore, a meno che nel frattempo non sia iniziata una nuova partita. Il rientro funziona anche quando il server crede ancora che il vecchio socket sia collegato, caso tipico di chi chiude di colpo e riapre subito. Uscire volontariamente dalla sessione cancella il salvataggio.

**Regola di gioco da sapere**: durante la tolleranza si è in gara a tutti gli effetti. Nella fase a eliminazione, una domanda lasciata senza risposta perché si era disconnessi conta come risposta sbagliata, come per chiunque non risponda in tempo. Chi resta assente oltre il minuto viene considerato eliminato.

Dopo ogni domanda, accanto al punteggio totale compaiono i **punti guadagnati o persi in quella domanda** (`+3`, `-1`, `0`), per capire a colpo d'occhio il perché di un sorpasso in classifica.

A fine partita, sotto la classifica di sessione, compaiono le **statistiche della serata**: Dito più veloce, Cecchino (miglior percentuale), Mano pesante (più errori), Mister punti, Il pensatore (più lento a rispondere) e Colto in flagrante (più risposte non date in tempo). Compaiono solo i premi che hanno davvero un vincitore.

## Criteri della griglia: attributi esaustivi e attributi parziali

La griglia accetta una risposta solo se il soggetto ha quell'attributo nel database. Se un tipo di dato è stato compilato solo per una parte dei soggetti, il gioco **rifiuta risposte corrette** — che per chi gioca è indistinguibile da un bug.

Il caso reale che ha fatto emergere il problema: Yannick Carrasco è belga e ha giocato nell'Atlético Madrid, ma nel database ha solo i club (è entrato tramite l'incrocio Atlético + Monaco, e i roster non portano la nazionalità). Una casella "Belgio × Atlético" lo dava per sbagliato.

La distinzione che conta **non** è quanti soggetti hanno l'attributo, ma:

- **Esaustivo** — se un soggetto ha quella proprietà, il database la conosce. "Ha vinto un Oscar" copre il 56% degli attori ed è corretto così: gli altri non l'hanno vinto.
- **Parziale** — il dato è stato compilato solo per alcuni soggetti, altri lo avrebbero. La nazionalità nel calcio è nota per i 342 giocatori originali e ignota per i 2240 arrivati dai roster.

Lo stesso vale **dentro** un tipo: nel database compaiono 81 club, ma di soli 24 abbiamo caricato la rosa completa. Gli altri (Ajax, Benfica, Porto…) ci sono solo perché citati nella scheda di qualche giocatore, quindi una casella "Ajax × Juventus" ricadrebbe nello stesso difetto. L'elenco dei club utilizzabili è in `CLUB_CON_ROSTER_COMPLETO`: caricando la rosa di un nuovo club, va aggiunto lì.

Solo i tipi esaustivi possono fare da intestazione di riga o colonna. L'elenco è in `CRITERIA_TYPES` dentro `server/lib/GridGame.js`. Per il calcio è ristretto ai soli **club** (completi al 100%, vengono dai roster); nazionalità e trofei restano nel database come informazione ma non vengono più proposti come criterio. Se un giorno la nazionalità venisse compilata per tutti, basta rimetterla in quell'elenco.

**Nota sulla categoria Cinema**: i soggetti sono gli **attori**, non i film. Una casella "diretto da Scorsese × diretto da Tarantino" chiede quindi un attore diretto da entrambi (DiCaprio), non un film co-diretto: è un incrocio valido. Le etichette dicono "È stato/a diretto/a da" proprio per evitare l'equivoco.

## Idee per migliorie future

- Persistenza delle domande su un vero database invece del file JSON.
- Avatar/colori personalizzabili per i giocatori.
- Uno storico delle partite passate della sessione (non solo il totale cumulativo).
- Un pulsante "segnala domanda sbagliata" in partita, per raccogliere gli errori trovati giocando.
- Categoria "Meme italiani" (rimandata: servono riferimenti precisi per evitare imprecisioni).
- Estendere il brainfighting alle altre categorie, con contenuti diversi dal calcolo mentale (es. sagome di nazioni per Geografia).
