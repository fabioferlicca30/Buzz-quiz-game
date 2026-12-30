# Quiz Party — brief per la prossima chat

Incolla questo file (o il suo contenuto) all'inizio di una chat nuova, insieme allo zip
`Quiz-Party.zip`. Serve a ripartire senza rileggere mesi di conversazione.

---

## Cos'è

Gioco quiz party multiplayer da salotto, in italiano. Risposte a scelta multipla su quattro
tasti colorati, presentatore-pupazzo che commenta, fase a eliminazione, e una sfida finale
("brainfighting") con problemi a buzzer e griglie 2×2 tipo Immaculate Grid. In più, una
modalità a sé: **Impostore**, gioco di parole e bluff (minimo 5 giocatori), **Tabù** (minimo 4),
**Telepatia** e **Duello** (da 2).

**Stack:** Node.js + Express + Socket.io (backend), HTML/CSS/JS puro (frontend). Nessun framework.

**Avvio:** `npm install` poi `npm start`, apre sulla porta 3000.

---

## Stato attuale

| Cosa | Numeri |
|---|---|
| Domande | 2754 (18 categorie, da 134 a 157 l'una, Sport 273) |
| Problemi brainfighting | 885 (7 categorie) |
| Coppie parola-indizio (Impostore) | 400 (20 temi) |
| Parole di partenza della Telepatia | 477 (16 temi) |
| Calciatori nella griglia | 2582, da **24 club** con roster completo |
| Piloti F1 | 164, con anni e compagni di squadra calcolati |
| Cinema / Serie TV / Geografia | 36 / 36 / 32 soggetti |

**Test**: `npm test`, dodici suite in `test/`, 558 controlli tutti verdi. Girano sulla logica
di gioco con un `io` simulato: non avviano il server. Il giro completo con socket veri va
provato a mano, soprattutto riconnessione e modalità Impostore.

---

## Il lavoro sui roster (è il flusso che stavamo usando)

Le liste si copiano dalle pagine "Categoria:Calciatori del …" di Wikipedia italiana.

1. L'utente incolla i nomi **come testo nel messaggio** (gli allegati si sono rivelati
   inaffidabili: sono arrivati vuoti quattro volte di fila). Se la lista è lunga, va spezzata
   in blocchi da ~200 nomi.
2. Salvare il testo grezzo in un file, poi:
   ```
   node server/scripts/parseWikiCategory.js <file-grezzo.txt> <slug-club>
   node server/scripts/mergeRosters.js
   ```
3. `parseWikiCategory.js` ripulisce da solo: elenchi puntati, link markdown, intestazioni di
   lettera, marcatori di paginazione, disambiguazioni tipo "(calciatore 1966)".
4. `mergeRosters.js` normalizza i nomi (accenti inclusi) e tiene **solo chi compare in almeno
   2 club**: chi ne ha uno solo non serve alla griglia.
5. **PASSO CHE SI DIMENTICA**: aggiungere il nuovo club a `CLUB_CON_ROSTER_COMPLETO` in
   `server/lib/GridGame.js`, altrimenti i nomi entrano nel database ma il club non viene mai
   proposto come criterio di riga/colonna.

### Regola imparata a caro prezzo

**Verificare sempre i nomi trascritti prima del merge.** In una sessione ho generato centinaia
di nomi inventati invece di trascrivere la lista vera (erano tutti "Alessandro/Antonio/Bruno/
Marco" + cognome). Se ne è accorto l'utente. Da allora: dopo aver salvato il file, controllare
il conteggio e cercare 5-8 nomi celebri del club per confermare che siano davvero lì.

---

## Fatto di recente (ottobre 2026)

- Nessuna domanda ripetuta nella sessione, nemmeno tra torneo ed eliminazione (prima erano
  due registri separati).
- Spettatori esclusi dal "Pronto"; il server manda `requiredIds` e il client mostra il
  pulsante solo a chi deve premerlo.
- Riconnessione completa: sessione salvata in `localStorage`, recupero del posto anche con
  socket fantasma, ridisegno della schermata (`resumeFor` in `GameRoom.js`).
- Brainfighting: traguardo configurabile (1/2/3/5/7), fine fase decisa dai punti in un punto
  solo, spareggio a oltranza se due arrivano appaiati.
- Griglia: resa, punto a chi completa più caselle (pareggi premiati), soluzioni mostrate.
- Modalità Impostore completa (`ImpostorGame.js` regole pure, `ImpostorPhase.js` svolgimento).
- `escapeHtml` su tutti i nickname e le parole che finiscono in `innerHTML`.

## Trappole da non reintrodurre (nuove)

- **Riconnessione**: i giocatori si indicano con `player.id`, mai con l'id del socket, che cambia
  a ogni rientro (vedi la sezione qui sotto).
- **Impostore**: la parola segreta e il ruolo NON vanno mai in un evento di stanza né negli
  eventi conservati per il ripristino. Solo `io.to(player.id)`. C'è un test che lo verifica.
- **Morra**: durante lo spareggio si comunica quanti hanno tirato, mai cosa.
- **Scelta dell'impostore**: deve restare un sorteggio pesato. Pescare "tra chi lo è stato
  meno volte" rende l'ultima manche deducibile da tutti.

## Duello (30 dicembre 2026, versione 1.14.0)

`DuelPhase.js`, prove `test_duello.js` e `e2e_duello.js`. Deciso da Fabio:
- il premio "scegli tra tre domande" vale **per tutti e due**: chi vince le legge prima e sceglie;
- il premio **si vede prima** del minigioco, che parte **solo quando tutti hanno premuto "Capito"**;
- i minigiochi sono quattro: riflessi, cronometro cieco, sequenza, colore bugiardo;
- i tempi di reazione **si misurano su ogni telefono**, mai sul server.

Da sapere:
- Qui ognuno riceve il SUO stato (`duelStateFor`), non un evento di stanza: le tre domande le legge solo
  chi le ha vinte, e la risposta coperta da un sabotaggio non parte proprio.
- I minigiochi girano in `app.js` (`playReflex`, `playClock`, `playSequence`, `playColor`) e mandano solo il
  risultato; chi ha vinto lo decide `GAMES[...].judge` sul server. Tutto ciò che è programmato passa da
  `later`/`every`/`frame`, che `stopDuelTimers` cancella a ogni cambio di stato.
- Nel Duello il presentatore resta piccolo anche nelle pause: in grande copriva le barre della vita.
- `DUEL_EVERY=1` (variabile d'ambiente) mette un minigioco dopo ogni domanda, solo per la prova nel browser.
- Valori da ritoccare se i duelli durano troppo o troppo poco: `HIT`, `SLOW`, `LATE_ROUND`, `GAME_EVERY`.

## Telepatia e regolamenti (30 dicembre 2026, versione 1.13.0)

- **Telepatia** (`TelepatiaPhase.js`, prova `test_telepatia.js` e `e2e_telepatia.js`): due parole, ognuno
  scrive di nascosto quella che le unisce, se sono diverse si riparte da quelle. Otto tentativi, punti da
  8 a 1, 20 punti serata a punto. In due c'è il verdetto con la percentuale; da quattro coppie che girano
  (`makeGroups`), in dispari un terzetto. Singolare e plurale: `sameIdea`.
- Le parole scritte stanno in `telepatia.drafts` finché non si scoprono: mai in un evento di stanza.
- Nelle prove usare parole che **non** sono nel mazzo, altrimenti ogni tanto escono come parole di
  partenza e vengono rifiutate.
- **Sport**: 123 domande sui regolamenti (q2757–q2879), controllate sulle regole in vigore a fine 2026.
  Alcune regole del calcio cambiano ogni estate: riguardarle a ogni nuova stagione.

## Punti serata, "Non la so", Impostore rapida (27 dicembre 2026, versioni 1.12.0 e 1.12.1)

Deciso da Fabio:
- **Rush**: 3 punti al più veloce, poi si scala di 3/N. Un punto vale 3×N punti serata: in 8 il
  massimo della fase iniziale è 720. **Classica**: 10 punti serata a punto. **Impostore**: 100.
  Si sommano a 1000/500/250 e restano anche a chi viene eliminato.
- **La carta dell'Impostore è identica per tutti**: rossa o verde, si leggeva dal riflesso sugli
  occhiali. Vale per qualunque cosa segreta: niente colori diversi a tutto schermo.
- **All'impostore che scrive la parola segreta il gioco non dice niente**, né a turno né nella rapida
  (`checkImpostorWord`): il rifiuto gliela confermava. Agli altri resta vietata.
- Nella Classica chi sbaglia perde 1 punto: confermato.
- Per l'ultimo tentativo dell'impostore 100 secondi; nella rapida 45, 60 o 100, di base 100.

Da sapere:
- I punti serata del torneo si contano a parte (`phase1Bonus`, interi), non dai punti arrotondati a
  due decimali. Sul telefono i punti si scrivono con `pts()`, che mette la virgola.
- Rapida: le parole stanno in `r.drafts` finché non sono pronti tutti. Mai in un evento di stanza.
- `openReady(io)` va chiamata **insieme all'esito**: azzerando i "Pronto" dopo le battute, chi lo
  premeva subito andava perso e si aspettava lo scadere del tempo.
- Nel Tabù il presentatore tace finché il telefono crede che il turno sia in corso: prima di farlo
  parlare va mandato lo stato nuovo (`broadcastTaboo`), poi la battuta.
- **"Punti agli altri e 0 all'impostore che aveva indovinato"** (segnalato da Fabio a fine manche):
  l'assegnazione non ha mai sbagliato in nessuna simulazione. Dopo l'ultima manche però l'esito
  spariva dopo 2,6 secondi e compariva la classifica della partita, col presentatore che ancora
  diceva "ha indovinato". Ora l'esito resta e accanto ai totali c'è il punto della manche. Se
  risuccede, chiedere quali numeri si vedevano e in quale manche.

## Presentatore cattivo e voce registrata (25 dicembre 2026, versione 1.11.0)

- **Nella stessa partita una battuta non torna MAI** (chiesto da Fabio): `HostScript` in `Host.js`,
  uno per stanza. Finite quelle nuove tace. Nel gioco non si emette mai `host:say` a mano: si usa
  `this.hostSays(io, momento, {name})`, che può non dire niente, o `hostTells` se c'è un'informazione
  che deve passare comunque.
- Il copione è `server/data/presentatore.json` (come si scrive: in cima a `HostVoice.js`). Dopo ogni
  modifica: `python3 strumenti/voci.py --modelli …`, che registra solo quello che manca.
- La vittima si sceglie con `nextVictim(ids)`: tra quelli, chi è stato preso in giro di meno.
- Il server manda `voice`, l'elenco dei file da unire (nome + frase). Sono tutti mp3 con gli stessi
  parametri e senza intestazioni, apposta per poterli attaccare: non sostituirne uno a mano.
- Telefono (`public/app.js`): `sayAloud`, `voiceOn`, `hush`. UN solo elemento `<audio>`, sbloccato al
  primo tocco con un silenzio (iPhone). Si usa quello e non Web Audio anche perché suona pure con la
  levetta del muto. `filler: true` = si salta se sta ancora parlando.
- `showHostLine` mette in fila UNA battuta, la più recente. Una modalità in cui parlano i giocatori
  deve chiamare `hush()` quando comincia il turno.
- La scelta di chi parla sta in `sessionStorage` (per scheda e per stanza), così con più schede nello
  stesso browser parla solo quella di chi conduce.
- Limiti del copione: niente bestemmie, niente insulti a categorie di persone, niente battute su
  suicidio e malattie. `test_presentatore.js` controlla le parole più ovvie.

## Tabù (25 dicembre 2026, versione 1.9.0)

- Tutto in `TabooPhase.js` (`room.taboo`, stato `'taboo'`). La carta va mandata SOLO con
  `emitTabooCard`, uno per uno: `taboo:state` è per tutti e non deve mai contenerla. Anche il suo
  codice (`session:seen`) parte a turno finito.
- `player.team` esiste sempre, a qualunque gioco: lo assegna `addPlayer` alla squadra più piccola.
- `finish` accetta `rank`, `title`, `note` e `closing` per i giochi a squadre.
- Le mosse portano l'indice della carta (`index`), così due avversari che premono insieme tolgono un
  punto solo; per 600 ms dopo un cambio di carta ogni tocco è ignorato.
- Aggiungere carte: `{ "word", "taboo": [5 parole] }`; `test_taboo.js` controlla doppioni e numero.
- `TABOO_SECONDS` (variabile d'ambiente) accorcia i turni, solo per `e2e_taboo.js`.

## Rientro col nome e tempo per rispondere (25 dicembre 2026, versione 1.8.0)

- `room.answerSeconds` (10, 20, 30) vale per torneo ed eliminazione (Rush e Classica). La sfida
  finale ha i suoi tempi.
- **Il nome è la chiave**: `nameKey` lo normalizza, `room.names` ricorda chiunque si sia seduto,
  `canComeBack(nome)` dice se può rientrare. Ogni ingresso scritto a mano passa da `join` in
  `server.js`, che rifiuta i nomi già collegati; `welcome` è l'unico punto che fa sedere e ridisegna.
  I rientri automatici (`lobby:reconnect`) non riportano mai chi era uscito di sua volontà.
- `isAnswering` chiede al telefono se c'è (`seat:check`): serve perché un telefono spento risulta
  collegato ancora per 45 secondi. Per chiudere un filo morto dall'elenco si usa `conn.close()`, non
  `disconnect()`: così un telefono solo lento si ricollega da sé.
- `lobby:list` dipende dal nome, quindi il server non manda l'elenco: dice `lobby:listChanged` e
  ognuno richiede il suo.
- Pausa `'vuota'`: nessuno collegato. Prima la partita andava avanti da sola fino alla fine. La pausa
  `'soli'` vale ora anche per chi è caduto da più di un minuto, non solo per chi è uscito.
- Le stanze senza nessuno vengono cancellate dopo tre ore.

## Pausa e cambio di gioco (23 dicembre 2026, versione 1.7.0)

- **Nel gioco non si usa mai `setTimeout`**: ogni attesa passa da `this.clock` (`MatchClock.js`),
  con `wait(ms)` per le pause e `after(ms, fn, { deadline: true })` per il tempo dato a qualcuno.
  Un'attesa nuova va avvolta in `this.clock.hold(...)`: così non va avanti a partita ferma. Un timer
  fuori dall'orologio farebbe avanzare la partita durante la pausa, o dopo che è stata abbandonata.
- `room.paused.kind`: `'tutti'` (escono solo `resumeMatch` e `changeGame`, decide chi conduce) o
  `'soli'` (uno solo in gara dentro; riparte se uno rientra o con `goOnAlone`). Si ricalcola con
  `reviewPause()`, da chiamare ovunque cambi chi c'è, PRIMA di svegliare le attese.
- `changeGame` riporta `state` a `'lobby'` e applica `applySettings`; il numero di partita sale solo
  se quella di prima era finita. Sul telefono arriva `lobby:open`, che pulisce tutto con `clearGame`:
  una modalità nuova deve aggiungere lì i suoi pannelli.
- A partita ferma il server rifiuta ogni mossa (`playingSeat` in `server.js`).
- Le stanze vivono in memoria: un riavvio del server le perde, anche in pausa.

## Giri, manche e pari merito (23 dicembre 2026, versione 1.6.0)

- `room.impostorGiri` (1, 2 o 3) si sceglie accanto alle manche; `ROUNDS_PER_MATCH` è solo il
  valore di base. Provati e scartati dall'utente i contatori liberi: preferisce le scelte guidate.
- `finish(io, ordine, { tieKey, earned, nobodyWins })`: chi ha la stessa chiave del vicino di
  classifica ne condivide posizione e punti serata. Ogni nuova modalità deve passare la sua,
  altrimenti a parità conta l'ordine di ingresso, com'era prima. Il client usa `championNames`.
- Al taglio del torneo passa la metà migliore, più tutti i pari con l'ultimo che passa.

## Identità fissa, ruolo di chi crea, sala di chi esce (22 dicembre 2026, versione 1.5.0)

Caso reale: cinque schede sullo stesso tablet, il ruolo di chi avvia passava da una all'altra e
comparivano doppioni. Le cause erano tre, più una nascosta nell'Impostore (chi ricaricava a
manche iniziata non poteva più consegnare parole né votare).

- **`player.id` è fisso** per tutta la stanza; la connessione sta in `player.socketId`. Ogni socket
  entra in un canale col nome del giocatore, quindi `io.to(player.id)` lo raggiunge sempre.
  **`remapPlayerId` non esiste più**: nuove strutture con id di giocatori non richiedono niente.
  In `server.js` gli eventi passano da `seatOf(socket)`, mai da `socket.id`.
- **Gettone** (`player.token`): segreto, lo ha solo la scheda di quel giocatore. Non metterlo mai
  in un evento di stanza. Chi lo presenta riprende il posto anche se il vecchio socket sembra vivo.
- **`refreshHost`** decide chi può avviare: il proprietario (`ownerToken`) finché è presente.
- **Fuori dalla partita**: chi esce passa dal canale `CODICE` a `CODICE:fuori`, che riceve solo
  `match:progress`. Per questo il client non ha bisogno di ignorare gli eventi di gioco. Una fase
  nuova deve chiamare `setStage` e avere il suo testo in `progress()`.
- **`isPlaying(p)`** (presente e non uscito) è la condizione giusta per ogni attesa.
- **`vouchFor`**: la scheda sveglia garantisce per le sorelle dello stesso browser.
- Nei test una scheda si addormenta con `Debugger.pause`: `Page.setWebLifecycleState` non basta.

## Memoria della serata e mazzo ampliato (22 dicembre 2026, versione 1.4.0)

- **Prima** la memoria viveva nella stanza: creandone una nuova si ricominciava da capo, e le
  griglie non ne avevano nessuna. **Ora** c'è `SessionMemory`, una sola per tutto. Ogni volta che
  esce qualcosa il server manda `session:seen` con i codici; `public/app.js` li tiene in
  `localStorage` (`quizparty:seen`) e li rimanda in `lobby:create/join/reconnect` come minuti
  trascorsi, non come orario (gli orologi dei telefoni non vanno d'accordo).
- Il codice della parola dell'Impostore parte **solo dopo** che la parola è stata svelata.
- Per le griglie si ricorda la singola casella (coppia di criteri), non la griglia intera. Prima
  ripetizione inevitabile, misurata: Cinema/Serie TV intorno alla 17ª griglia, Geografia alla
  23ª, Calcio oltre la 50ª, Formula 1 oltre la 150ª.
- Mazzo: 1028 domande nuove, 125 tolte (quasi tutte seconde copie della stessa domanda scritta in
  altro modo, che nessuna memoria può riconoscere). `addQuestion` ora rifiuta i doppioni esatti.
- Il 22/12 sera riscritte 195 domande vecchie che si tradivano da sole (la risposta, o una sua
  parola, era nel testo) e tolte 26 parentesi presenti solo nella risposta giusta. Un test in
  `test_ripetizioni.js` blocca i casi netti; quelli parziali vanno guardati a occhio.
- Brainfighting: 348 problemi nuovi generati da formule (testo e risposta escono dallo stesso
  conto) e 40 pietanze scritte a mano.
- Le domande sono scritte da Claude: quelle nuove sono state rilette e controllate a campione,
  non una per una su una fonte.

## Riconnessione: tolleranza e sessione per scheda (dicembre 2026)

Bug reale trovato giocando sul sito: ricaricando durante la pausa del "Pronto" il gioco
partiva subito con la domanda successiva e chi rientrava era spettatore. Corretto con:

- **`isPresent(p)`** in `GameRoom.js`: collegato, oppure caduto da meno di
  `RECONNECT_GRACE_MS` (60 s). Va usato per tutto ciò che decide CHI ASPETTARE e CHI È IN
  GARA; `p.connected` resta per le AZIONI (chi preme un tasto). Nuovi punti di attesa devono
  usare `isPlaying` (presente e non uscito dalla partita), non `connected`.
- **`markDisconnected`** avvia la tolleranza; allo scadere `wakeWaiters` sveglia le attese.
- **Sessione per scheda** in `sessionStorage`, riserva in `localStorage` usabile solo con
  `onlyIfFree` (il server non crea posti nuovi da lì). Senza, due schede dello stesso browser
  si scambiavano l'identità.
- **`test/e2e_riconnessione.js`**: browser veri con Playwright, fuori da `npm test`.

Griglia: una scelta giusta poteva rendere un'altra casella irrisolvibile (nome unico per
quella casella ma valido anche altrove, già usato). Ora una casella riempita si libera
toccandola (`clearGridCell`, evento `grid:clear`) e il rifiuto per doppione indica in quale
casella sta il nome (`usedIn`). Test: `test_brainfight_rules.js` e `test/e2e_griglia.js`.

## Grafica (dicembre 2026)

Rifatta da capo: studio TV di sera (oltremare), il telefono è il controller. Un solo
elemento audace, i **tasti di plastica** (risposte, pulsanti principali, buzzer): luce sul
bordo alto, labbro scuro, si abbassano sotto il dito. Tutto il resto piatto e quieto.
Font ospitati in `public/fonts/`: Lilita One (logo, titoli, punteggi) e Rubik (testi).
Le schermate si fotografano con Playwright: il giro completo sta nella cronologia della chat.
**Creazione partita a passi** (`goToCreateStep` in `app.js`): modalità (i quattro tasti del
controller), discipline (tabellone, saltato dall'Impostore), dettagli. Nel Brainfighting si
propongono solo le discipline con sfide (`brainfightCategories` in `/api/categories`).
Icone in `public/icons.svg`: una disciplina nuova senza icona usa `altro`.
**Coriandoli**: li lancia solo una battuta con `party: true` (`PARTY_LINES` in `Host.js`) o la
schermata finale. Mai far partire una festa subito prima del finale: il mucchio della prima
resterebbe a terra mentre cadono i coriandoli della seconda.
**Dati della stanza**: discipline e livello arrivano dal client, `GameRoom` accetta solo valori noti.
Prossimo passo possibile: ridisegnare il pupazzo presentatore, oggi ancora la faccina tonda.

Sito pubblicato: https://buzz-quiz-game.onrender.com (Render, servizio "Buzz-quiz-game",
si aggiorna da solo a ogni push su `main`). Il vecchio servizio "Buzz-quiz" è da cancellare.

## Da fare

- **Portogallo**: Benfica, Porto, Sporting CP
- **Turchia**: Galatasaray, Fenerbahçe, Beşiktaş
- **Saudi Pro League**: Al-Hilal, Al-Nassr, Al-Ittihad
  *(aspettativa realistica: pochi incroci nuovi, perché i loro nomi noti hanno spesso un solo
  club europeo alle spalle)*
- Verificare le 2631 domande: sono state scritte da Claude e alcuni errori sono già emersi
  giocando. Utile un pulsante "segnala domanda sbagliata" in partita.
- Categoria musica e arte: rimandate, servono contenuti che Claude non può generare in modo
  affidabile (testi protetti da copyright, immagini).

---

## Trappola nella logica delle griglie (già corretta, ma da non reintrodurre)

Una griglia accetta una risposta solo se il soggetto ha quell'attributo nel database. Quindi un
attributo può fare da criterio **solo se il dato è stato compilato per tutti i soggetti**.

La distinzione non è "quanti ce l'hanno" ma:

- **Esaustivo** — se un soggetto ha la proprietà, il database la conosce. "Ha vinto un Oscar"
  copre il 56% degli attori ed è corretto: gli altri non l'hanno vinto.
- **Parziale** — il dato esiste solo per alcuni. La nazionalità nel calcio è nota per i 342
  giocatori originali e ignota per i 2240 arrivati dai roster.

Il caso che l'ha fatto emergere: Yannick Carrasco è belga e ha giocato nell'Atlético, ma nel
database ha solo i club. La casella "Belgio × Atlético" lo dava per sbagliato.

Per questo nel calcio i criteri sono **solo i club**, e solo quelli con roster completo.
Nazionalità e trofei restano come informazione ma non compaiono più come intestazioni.
La configurazione è in `CRITERIA_TYPES` e `CLUB_CON_ROSTER_COMPLETO` dentro `GridGame.js`.
`test_grid_logic.js` verifica tutto questo.

**Nota sul Cinema**: i soggetti sono gli **attori**, non i film. "Diretto da Scorsese × diretto
da Tarantino" chiede un attore diretto da entrambi (DiCaprio) — è valido, non è un bug.

---

## Consiglio pratico sui consumi

Questo progetto è stato sviluppato in conversazioni molto lunghe, e ogni nuovo messaggio fa
rileggere l'intera cronologia: è il motivo per cui il limite di utilizzo si esauriva in fretta.

- **Aprire una chat nuova** quando si cambia argomento, ricaricando lo zip.
- Per il lavoro sui roster, che è meccanico, **Sonnet basta e consuma molto meno di Opus**.
- Tenere Opus per debug difficili o decisioni di architettura.

---

## File chiave

```
server/lib/GameRoom.js          logica di gioco (fasi, punteggi, brainfighting, riconnessione)
server/lib/GridGame.js          motore griglia 2×2 + configurazione dei criteri
server/lib/QuestionBank.js      domande principali
server/lib/BrainfightingBank.js problemi a buzzer
server/lib/Host.js              il presentatore: sceglie la battuta e non la ripete
server/lib/HostVoice.js         quali registrazioni servono per dirla
server/data/presentatore.json   il copione
server/data/voci.json           elenco delle registrazioni (public/voce), scritto da voci.py
strumenti/voci.py               registra le battute; nomi in strumenti/nomi.txt
server/lib/ImpostorGame.js      regole pure della modalità Impostore
server/lib/ImpostorPhase.js     svolgimento della modalità Impostore (innestato su GameRoom)
server/lib/MatchClock.js        l'orologio della partita (tutte le attese)
server/lib/MatchPause.js        pausa, ripresa e cambio di gioco (innestato su GameRoom)
server/data/impostorwords.json  400 coppie parola-indizio
server/lib/TabooPhase.js        modalità Tabù (innestata su GameRoom)
server/data/taboowords.json     637 carte del Tabù
test/                           le dodici suite di `npm test`, più le prove nel browser (`e2e_*`)
server/data/questions.json      2631 domande
server/data/griddata.json       soggetti e attributi delle griglie
server/data/f1stints.js         piloti F1 con scuderie e anni (da qui si calcolano i compagni)
server/data/rosters/*.txt       i 24 roster grezzi
server/scripts/                 parseWikiCategory.js, mergeRosters.js, buildF1Grid.js
public/                         index.html, app.js, style.css
```
