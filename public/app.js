(() => {
  const socket = io({ reconnectionDelay: 400, reconnectionDelayMax: 2000 }); // si rientra in fretta: spesso è solo una scheda che si risveglia

  // ---- Stato locale --------------------------------------------------
  let myId = null;
  let myNickname = '';
  let currentRoomCode = null;
  let isHost = false; // posso avviare la partita adesso (lo dice il server, vedi applyRoom)
  let myToken = null; // dimostra che questo posto è mio quando la connessione cambia
  let createSettings = { visibility: 'private', mode: 'rush', difficulty: 'misto', hostMode: 'unfiltered', categories: [], winningScore: 3, answerSeconds: 10, impostorManches: 0, impostorGiri: 3, impostorPace: 'turni', impostorSeconds: 100, tabooSeconds: 60, tabooTurns: 0, telepatiaSeconds: 30, telepatiaManches: 5, duelLife: 100 };
  let newQuestionState = { difficulty: 'facile', correct: 0 };
  let playersById = new Map(); // id -> nickname (aggiornata da lobby/scoreboard)
  let currentEligibleIds = null;
  let currentPhase = 'phase1';
  let answered = false;
  // I punti possono avere i decimali: in Rush si scala di 3 diviso il numero dei giocatori.
  const pts = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
  let timerInterval = null;
  let hostBubbleTimeout = null;
  let talkingTimeout = null;
  let eliminationRoster = new Map(); // id -> { nickname, out }
  let lastScoreboardOrder = []; // id in ordine di classifica dell'ultimo render, per l'animazione dei sorpassi
  let iAmReady = false;
  let iHaveLeftMatch = false;
  // Chi deve premere "Pronto" in questa pausa, secondo il server. null = ancora non lo sappiamo
  // (prima domanda): in quel caso si assume di essere in gara.
  let readyRequiredIds = null;
  let hasConnectedOnce = false;
  let bfWinningScore = 3; // punti per vincere il brainfighting, arrivano col suo inizio // distingue il primo collegamento della pagina da una riconnessione
  let inBrainfight = false; // siamo nella fase finale "brainfighting"?
  let bfCanAnswer = false; // sono io il giocatore che si è prenotato in questo momento?
  let room = null; // ultima notizia sulla stanza: gioco scelto, chi c'è, chi conduce
  let lastProgress = null; // ultima notizia sulla partita vista da fuori
  let changingFrom = null; // schermata da cui si sta cambiando gioco; null = si sta creando una stanza

  // ---- Helpers UI ------------------------------------------------------
  function showScreen(id) {
    const changed = document.body.dataset.screen !== id;
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    document.body.dataset.screen = id; // il CSS adatta lo sfondo e i margini alla schermata
    if (changed) window.scrollTo(0, 0); // una schermata nuova si comincia a leggere dall'inizio
  }

  // I nickname e le parole consegnate sono testo scritto dai giocatori: prima di finire in
  // innerHTML vanno neutralizzati, altrimenti basta chiamarsi "<img onerror=...>" per fare danni.
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Nomi delle modalità, in versione corta (elenco stanze) e lunga (lobby). Un solo posto da
  // aggiornare quando se ne aggiunge una: con i ternari sparsi, l'impostore era finito a
  // "Classica" senza che nessuno se ne accorgesse.
  const MODE_LABELS = {
    rush: { short: 'Rush', long: 'Rush' },
    classic: { short: 'Classica', long: 'Classica' },
    brainfight: { short: 'Brainfighting', long: 'Brainfighting' },
    impostor: { short: 'Impostore', long: 'Impostore' },
    taboo: { short: 'Tabù', long: 'Tabù' },
    telepatia: { short: 'Telepatia', long: 'Telepatia' },
    duel: { short: 'Duello', long: 'Duello' },
  };
  const modeLabel = (mode, kind = 'long') => (MODE_LABELS[mode] || MODE_LABELS.classic)[kind];

  // Icone: un foglio solo (icons.svg), richiamate per nome.
  const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="icons.svg#${name}"></use></svg>`;
  const TOPIC_ICONS = {
    Storia: 'storia', Geografia: 'geografia', 'Scienza e Natura': 'scienza', Sport: 'sport',
    'Cinema e TV': 'cinema', Musica: 'musica', Cucina: 'cucina', Letteratura: 'letteratura',
    Arte: 'arte', Tecnologia: 'tecnologia', Fisica: 'fisica', Matematica: 'matematica',
    'Cultura generale': 'cultura', 'Automobili e Motori': 'motori', 'Formula 1': 'f1',
    'Ingegneria del Veicolo': 'veicolo', Calcio: 'calcio', 'Serie TV': 'serie',
  };
  const topicIcon = (name) => icon(TOPIC_ICONS[name] || 'altro'); // 'altro': discipline aggiunte da voi

  // Una targhetta col nome della modalità, dello stesso colore del tasto con cui si sceglie.
  const modePlate = (mode) => {
    const m = MODE_LABELS[mode] ? mode : 'classic';
    return `<span class="mode-plate mode-${m}">${icon(m)}${modeLabel(m)}</span>`;
  };

  function setError(id, msg) {
    const el = document.getElementById(id);
    if (el) el.textContent = msg || '';
  }

  // ---- Pausa tra una domanda e l'altra ---------------------------------
  // Il pulsante "Pronto" riguarda solo chi è ancora in gara. Gli spettatori (eliminati, usciti
  // dalla partita, o non partecipanti alla fase in corso) vedono la pausa ma non devono premere
  // niente: la partita riparte da sola quando i giocatori sono pronti.
  function iMustPressReady() {
    if (iHaveLeftMatch) return false;
    if (!Array.isArray(readyRequiredIds)) return true; // ancora nessuna indicazione dal server
    return readyRequiredIds.includes(myId);
  }

  function applyReadyVisibility() {
    const btnReady = document.getElementById('btn-ready');
    const note = document.getElementById('ready-spectator-note');
    const mustPress = iMustPressReady();
    btnReady.classList.toggle('hidden', !mustPress);
    if (note) note.classList.toggle('hidden', mustPress);
    if (mustPress && !iAmReady) {
      btnReady.disabled = false;
      btnReady.textContent = 'Pronto!';
    }
  }

  function showReadyPanel() {
    // Nel Duello il presentatore resta piccolo: in grande coprirebbe le barre della vita.
    document.getElementById('host-bubble').classList.toggle('spotlight', !duel);
    document.getElementById('screen-game').classList.add('with-ready-panel');
    document.getElementById('ready-panel').classList.remove('hidden');
    iAmReady = false;
    applyReadyVisibility();
  }

  // ---- Presentatore: pupazzetto parlante --------------------------------
  const MASCOT_MOUTHS = {
    neutral: 'M40 76 q20 10 40 0 q-20 18 -40 0 Z',
    happy: 'M36 74 q24 22 48 0 q-24 30 -48 0 Z',
    evil: 'M38 80 q10 -8 20 -3 q14 5 24 9 q-18 16 -44 -6 Z',
    laugh: 'M34 72 q26 28 52 0 q-26 34 -52 0 Z',
    shock: 'M52 76 a8 8 0 1 0 16 0 a8 8 0 1 0 -16 0 Z',
    hype: 'M36 74 q24 20 48 0 q-24 26 -48 0 Z',
    celebrate: 'M34 72 q26 26 52 0 q-26 32 -52 0 Z',
  };
  const MASCOT_BROWS = {
    neutral: { l: 'M32 40 q10 -10 22 -2', r: 'M66 38 q12 -8 22 2' },
    happy: { l: 'M30 36 q12 -14 24 -4', r: 'M66 32 q14 -12 24 4' },
    evil: { l: 'M30 44 q12 4 24 -6', r: 'M66 38 q12 -10 24 6' },
    laugh: { l: 'M30 38 q12 -10 24 -2', r: 'M66 36 q12 -8 24 2' },
    shock: { l: 'M28 32 q14 -16 26 -6', r: 'M66 26 q14 -14 26 6' },
    hype: { l: 'M30 36 q12 -14 24 -4', r: 'M66 32 q14 -12 24 4' },
    celebrate: { l: 'M30 34 q12 -15 24 -5', r: 'M66 30 q14 -13 24 5' },
  };
  const MOOD_KEYS = Object.keys(MASCOT_MOUTHS);

  function setMascotMood(mood) {
    const mascot = document.getElementById('mascot');
    const mouth = document.getElementById('mascot-mouth');
    const browL = mascot.querySelector('.eyebrow-l');
    const browR = mascot.querySelector('.eyebrow-r');
    const useMood = MOOD_KEYS.includes(mood) ? mood : 'neutral';
    MOOD_KEYS.forEach((m) => mascot.classList.remove('mood-' + m));
    mascot.classList.add('mood-' + useMood);
    if (mouth) mouth.setAttribute('d', MASCOT_MOUTHS[useMood]);
    if (browL) browL.setAttribute('d', MASCOT_BROWS[useMood].l);
    if (browR) browR.setAttribute('d', MASCOT_BROWS[useMood].r);
  }

  // Arriva una battuta. Senza voce si mostra e basta. Con la voce accesa, se il presentatore sta
  // ancora parlando la battuta aspetta il suo turno: il fumetto cambia quando comincia a dirla.
  function showHostLine(data) {
    const line = typeof data === 'string' ? { text: data } : data || {};
    if (!line.text) return;
    if (line.party) spawnConfetti(70);
    if (!speaking) return presentLine(line);
    if (line.filler) nextLine = null; // la domanda è già qui: finisce la frase e tace
    else nextLine = line; // ne aspetta una sola, la più recente
  }

  function presentLine(line) {
    const bubble = document.getElementById('host-bubble');
    const mascot = document.getElementById('mascot');
    document.getElementById('host-text').textContent = line.text;
    setMascotMood(line.mood);
    bubble.classList.remove('hidden');
    mascot.classList.add('talking');
    clearTimeout(hostBubbleTimeout);
    clearTimeout(talkingTimeout);
    if (voiceOn() && sayAloud(line)) return; // bocca e fumetto seguono la voce (vedi lineSpoken)
    onlyBubble(line);
  }
  function onlyBubble(line) {
    clearTimeout(talkingTimeout);
    talkingTimeout = setTimeout(() => document.getElementById('mascot').classList.remove('talking'), Math.max(1200, Math.min(4500, line.text.length * 55)));
    hideBubbleIn(5200);
  }

  // In modalità "spotlight" (pausa tra una domanda e l'altra) il fumetto resta visibile finché
  // non si passa alla domanda successiva (gestito altrove), non sparisce da solo.
  function hideBubbleIn(ms) {
    const bubble = document.getElementById('host-bubble');
    clearTimeout(hostBubbleTimeout);
    if (!bubble.classList.contains('spotlight')) hostBubbleTimeout = setTimeout(() => bubble.classList.add('hidden'), ms);
  }

  // ---- La voce del presentatore ---------------------------------------------
  // Ogni battuta è già registrata (public/voce): il server dice quali file mettere in fila, il nome
  // e poi il resto. Nella stessa stanza deve parlare un telefono solo, quindi di base la voce è
  // accesa per chi conduce e spenta per gli altri; ognuno può cambiarla per il suo. La scelta vale
  // per questa stanza e questa scheda.
  const VOICE_KEY = 'quizparty:voce';
  const VOICE_BYTES_PER_MS = 7; // i file sono tutti a 56 kbit al secondo
  // Un attimo di silenzio, per farsi dare il permesso di suonare (vedi unlockVoice).
  const SILENCE = 'data:audio/wav;base64,UklGRtUEAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YbEEAACA' + 'gICA'.repeat(400);
  const speaker = new Audio();
  let speaking = null; // la battuta che sta dicendo adesso: { line, url }
  let nextLine = null; // quella che aspetta
  let speechGuard = null;
  let unlocked = false;

  function voiceChoice() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(VOICE_KEY));
      return saved && saved.code === currentRoomCode ? saved.on : null;
    } catch (err) { return null; }
  }
  function voiceOn() {
    const choice = voiceChoice();
    return choice === null ? isHost : choice;
  }

  const voiceFile = (id) => fetch(`/voce/${id}.mp3`).then((res) => {
    if (!res.ok) throw new Error('manca ' + id);
    return res.arrayBuffer();
  });

  // Dice la battuta. Restituisce false se non può, e allora resta il fumetto. I file si uniscono in
  // uno solo: due suoni di fila, sull'iPhone, lascerebbero un buco tra il nome e la frase.
  function sayAloud(line) {
    if (!line.voice || !line.voice.length) return false;
    if (taboo && taboo.phase === 'play') return false; // sta parlando chi spiega
    const now = { line, url: null };
    speaking = now;
    giveUpAfter(now, 5000);
    Promise.all(line.voice.map(voiceFile)).then((parts) => {
      if (speaking !== now) return null;
      now.url = URL.createObjectURL(new Blob(parts, { type: 'audio/mpeg' }));
      speaker.src = now.url;
      giveUpAfter(now, 3000 + parts.reduce((sum, p) => sum + p.byteLength, 0) / VOICE_BYTES_PER_MS);
      return speaker.play();
    }).catch(() => {
      if (speaking !== now) return;
      unlocked = false; // magari mancava solo il permesso: ci si riprova al prossimo tocco
      lineSpoken(now, { heard: false });
    });
    return true;
  }
  // Certi telefoni non dicono mai di aver finito: oltre il tempo ragionevole si va avanti.
  function giveUpAfter(now, ms) {
    clearTimeout(speechGuard);
    speechGuard = setTimeout(() => { if (speaking === now) { speaker.pause(); lineSpoken(now); } }, ms);
  }
  speaker.addEventListener('ended', () => { if (speaking && speaking.url && speaker.currentSrc === speaking.url) lineSpoken(speaking); });

  function lineSpoken(now, { heard = true } = {}) {
    if (speaking !== now) return; // era già stata interrotta
    speaking = null;
    clearTimeout(speechGuard);
    if (now.url) URL.revokeObjectURL(now.url);
    const line = nextLine;
    nextLine = null;
    if (!line && !heard) return onlyBubble(now.line);
    document.getElementById('mascot').classList.remove('talking');
    if (line) presentLine(line);
    else hideBubbleIn(1400);
  }

  // Zitto subito: si esce, ci si ferma, o tocca a qualcun altro parlare.
  function hush() {
    nextLine = null;
    if (!speaking) return;
    if (speaking.url) URL.revokeObjectURL(speaking.url);
    speaking = null;
    clearTimeout(speechGuard);
    speaker.pause();
    document.getElementById('mascot').classList.remove('talking');
    hideBubbleIn(1400);
  }

  function renderVoice() {
    const on = voiceOn();
    document.querySelectorAll('[data-voice]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(on));
      btn.querySelector('span').textContent = on ? 'Il presentatore parla da qui' : 'Presentatore muto su questo telefono';
    });
  }
  document.querySelectorAll('[data-voice]').forEach((btn) => btn.addEventListener('click', () => {
    const on = !voiceOn();
    try { sessionStorage.setItem(VOICE_KEY, JSON.stringify({ code: currentRoomCode, on })); } catch (err) { /* modalità privata */ }
    if (on) {
      unlockVoice();
      showHostLine({ text: 'Eccomi! Da adesso mi sentite da questo telefono.', mood: 'happy', voice: ['x-eccomi'] });
    } else {
      hush();
      toast('Presentatore muto su questo telefono');
    }
    document.getElementById('exit-menu').classList.add('hidden');
    renderVoice();
  }));
  // Il browser fa suonare solo ciò che è partito da un tocco: al primo si suona un silenzio, e da
  // lì in poi lo stesso elemento può parlare quando vuole. Solo dove la voce serve, perché su
  // alcuni telefoni mette in pausa la musica.
  function unlockVoice() {
    if (unlocked || speaking) return;
    unlocked = true;
    speaker.src = SILENCE;
    speaker.play().catch(() => { if (!speaking) unlocked = false; });
  }
  document.addEventListener('click', () => { if (voiceOn()) unlockVoice(); }, true);
  // Chi crea la stanza la voce ce l'ha accesa, ma la stanza ancora non c'è.
  document.getElementById('btn-create-confirm').addEventListener('click', unlockVoice);

  // Copia il pupazzo del presentatore dove serve (home, scelta del presentatore, scopa), con
  // l'espressione voluta: è sempre lui, disegnato una volta sola in index.html.
  function cloneMascot(target, mood) {
    const original = document.querySelector('#mascot .mascot-svg');
    if (!target || !original) return;
    const copy = original.cloneNode(true);
    copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    copy.querySelector('.mouth').setAttribute('d', MASCOT_MOUTHS[mood]);
    copy.querySelector('.eyebrow-l').setAttribute('d', MASCOT_BROWS[mood].l);
    copy.querySelector('.eyebrow-r').setAttribute('d', MASCOT_BROWS[mood].r);
    target.classList.add('mascot', 'mood-' + mood);
    target.appendChild(copy);
  }
  cloneMascot(document.getElementById('home-host'), 'happy');
  document.querySelectorAll('.host-face').forEach((el) => cloneMascot(el, el.dataset.mood));

  // ---- Coriandoli e presentatore con la scopa -----------------------------
  // I coriandoli cadono DAVANTI a tutto e si posano sul fondo dello schermo; poco dopo entra
  // il presentatore con una scopa e li spazza via mentre passa. I tocchi attraversano i
  // coriandoli (pointer-events: none), quindi niente resta mai bloccato sotto il mucchio.
  //
  // Ogni festa comincia dal pavimento pulito. Se ne arriva una mentre a terra ci sono ancora i
  // coriandoli di prima, quelli spariscono sotto al bordo prima che i nuovi arrivino in fondo:
  // altrimenti si vedrebbe il mucchio già fatto mentre in alto stanno ancora cadendo.
  const CONFETTI_COLORS = ['#ffd21a', '#1677ee', '#ff7a1a', '#2fd162', '#ff2b3a', '#ffffff'];
  const BROOM_SVG = `<svg class="sweeper-broom" viewBox="0 0 90 86" aria-hidden="true">
    <line x1="8" y1="5" x2="50" y2="56" stroke="#090b33" stroke-width="10" stroke-linecap="round"/>
    <line x1="8" y1="5" x2="50" y2="56" stroke="#c98a4b" stroke-width="5" stroke-linecap="round"/>
    <path d="M38 54 L62 46 L88 76 L52 84 Z" fill="#ffc629" stroke="#090b33" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M38 54 L62 46 L66 52 L43 60 Z" fill="#ff2b3a" stroke="#090b33" stroke-width="3" stroke-linejoin="round"/>
    <path d="M55 62 L63 80 M63 59 L72 77 M71 57 L80 73" stroke="#b07c00" stroke-width="2.5" stroke-linecap="round"/>
  </svg>`;
  let confettiShow = null; // la festa in corso: { pieces, sweepTimer, sweeper }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function clearConfetti() {
    const show = confettiShow;
    if (!show) return;
    confettiShow = null;
    clearTimeout(show.sweepTimer);
    show.pieces.forEach((p) => {
      if (p.swept) return;
      p.swept = true;
      const out = p.el.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 60px' }],
        { duration: 260, easing: 'ease-in', fill: 'forwards' });
      out.onfinish = () => p.el.remove();
    });
    if (show.sweeper) show.sweeper.remove();
  }

  function spawnConfetti(count) {
    if (prefersReducedMotion()) return;
    const layer = document.getElementById('confetti-layer');
    if (!layer || typeof layer.animate !== 'function') return;
    clearConfetti();
    const show = { pieces: [], sweepTimer: null, sweeper: null };
    confettiShow = show;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const n = Math.round((count || 70) * (vw < 600 ? 1 : 1.5));
    let lastLanding = 0;

    for (let i = 0; i < n; i++) {
      const el = document.createElement('div');
      el.className = 'confetti-piece' + (Math.random() < 0.3 ? ' strip' : '');
      el.style.background = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
      layer.appendChild(el);

      const startX = Math.random() * vw;
      const landX = Math.min(vw - 14, Math.max(4, startX + (Math.random() - 0.5) * 120));
      const landY = vh - 14 - Math.pow(Math.random(), 1.6) * 46; // il mucchio, più fitto in basso
      const sway = 14 + Math.random() * 26;
      const phase = Math.random() * Math.PI * 2;
      const turns = (Math.random() < 0.5 ? -1 : 1) * (200 + Math.random() * 400);
      const flips = 360 * (1 + Math.floor(Math.random() * 3)); // si gira su se stesso, come carta vera
      const rest = Math.random() * 180 - 90;
      const delay = Math.random() * 900; // non tutti insieme: una pioggia, non un blocco
      const duration = 1500 + Math.random() * 900;

      const STEPS = 7;
      const frames = [];
      for (let k = 0; k <= STEPS; k++) {
        const t = k / STEPS;
        const x = startX + (landX - startX) * t + Math.sin(phase + t * 7) * sway * (1 - t);
        const y = -40 + (landY + 40) * t;
        frames.push({ transform: `translate(${x}px, ${y}px) rotate(${rest + turns * (1 - t)}deg) rotateX(${flips * (1 - t)}deg)` });
      }
      // fill 'both': finché non tocca a lui, ogni pezzo aspetta sopra lo schermo (senza,
      // quelli in ritardo restavano visibili ammucchiati nell'angolo in alto a sinistra).
      el.animate(frames, { duration, delay, easing: 'linear', fill: 'both' });

      show.pieces.push({ el, x: landX, y: landY, angle: rest, swept: false });
      lastLanding = Math.max(lastLanding, delay + duration);
    }

    // La scopa parte poco dopo che l'ultimo coriandolo si è posato.
    show.sweepTimer = setTimeout(sweepConfetti, lastLanding + 700);
  }

  function sweepConfetti() {
    const show = confettiShow;
    const layer = document.getElementById('confetti-layer');
    if (!show || !layer) return;

    // Il presentatore è lo stesso pupazzo del fumetto, copiato, con la faccia contenta.
    const sweeper = document.createElement('div');
    sweeper.className = 'sweeper';
    const host = document.createElement('div');
    host.className = 'sweeper-host';
    cloneMascot(host, 'happy');
    sweeper.appendChild(host);
    sweeper.insertAdjacentHTML('beforeend', BROOM_SVG);
    layer.appendChild(sweeper);
    show.sweeper = sweeper;
    const broom = sweeper.querySelector('.sweeper-broom');

    const vw = window.innerWidth;
    // Abbastanza lento da godersi la scena: circa tre secondi su telefono, poco di più su tablet.
    const crossMs = Math.max(3000, Math.min(4800, vw * 7));
    const walk = sweeper.animate(
      [{ transform: 'translateX(-150px)' }, { transform: `translateX(${vw + 30}px)` }],
      { duration: crossMs, easing: 'linear', fill: 'forwards' },
    );

    // A ogni fotogramma: i coriandoli che la scopa ha raggiunto vengono spazzati in avanti.
    const tick = () => {
      const r = broom.getBoundingClientRect();
      const front = r.right - r.width * 0.2;
      for (const p of show.pieces) {
        if (p.swept || p.x > front) continue;
        p.swept = true;
        const kick = 50 + Math.random() * 100;
        const out = p.el.animate([
          { transform: `translate(${p.x}px, ${p.y}px) rotate(${p.angle}deg)`, opacity: 1 },
          { transform: `translate(${p.x + kick}px, ${p.y - 14 - Math.random() * 30}px) rotate(${p.angle + 220}deg)`, opacity: 0 },
        ], { duration: 380 + Math.random() * 220, easing: 'ease-out', fill: 'forwards' });
        out.onfinish = () => p.el.remove();
      }
      if (confettiShow === show && walk.playState !== 'finished') requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    walk.onfinish = () => {
      show.pieces.forEach((p) => { if (!p.swept) p.el.remove(); });
      sweeper.remove();
      if (confettiShow === show) confettiShow = null;
    };
  }

  // "Ada", "Ada e Bruno", "Ada, Bruno e Carla"
  function listNames(names) {
    return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
  }

  function toast(msg) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.display = 'block';
    clearTimeout(el._hideTimeout);
    el._hideTimeout = setTimeout(() => { el.style.display = 'none'; }, 4000);
  }

  function requireNickname() {
    const val = document.getElementById('input-nickname').value.trim();
    if (!val) {
      setError('home-error', 'Inserisci prima il tuo nome');
      showScreen('screen-home');
      return null;
    }
    myNickname = val;
    return val;
  }

  // ---- Discipline: il tabellone -----------------------------------------
  // Una casella accesa è una disciplina in gioco. "Tutte" è accesa quando non se ne è scelta
  // nessuna in particolare; toccandone una si gioca solo su quelle toccate.
  let topicData = { categories: [], niche: new Set(), brainfight: new Set() };

  function loadCategories() {
    fetch('/api/categories')
      .then((r) => r.json())
      .then((data) => {
        topicData = {
          categories: data.categories || [],
          niche: new Set(data.nicheCategories || []),
          brainfight: new Set(data.brainfightCategories || []),
        };
        const datalist = document.getElementById('nq-category-list');
        datalist.innerHTML = '';
        topicData.categories.forEach((c) => {
          const dopt = document.createElement('option');
          dopt.value = c;
          datalist.appendChild(dopt);
        });
        renderTopicBoard();
      })
      .catch(() => {});
  }

  // Le discipline che hanno senso nella modalità scelta: la sfida finale ha problemi e griglie
  // solo per alcune, proporre le altre vorrebbe dire far scegliere una cosa e giocarne un'altra.
  function availableTopics() {
    if (createSettings.mode !== 'brainfight') return topicData.categories;
    return topicData.categories.filter((c) => topicData.brainfight.has(c));
  }

  function renderTopicBoard() {
    const board = document.getElementById('category-picker');
    const special = document.getElementById('topic-special');
    board.querySelectorAll('.topic:not(#cat-chip-tutte)').forEach((el) => el.remove());
    special.innerHTML = '';

    const topics = availableTopics();
    createSettings.categories = createSettings.categories.filter((c) => topics.includes(c));
    topics.forEach((c) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'topic';
      tile.dataset.value = c;
      tile.innerHTML = `${topicIcon(c)}<span>${escapeHtml(c)}</span>`;
      tile.addEventListener('click', () => toggleTopic(c));
      (topicData.niche.has(c) ? special : board).appendChild(tile);
    });
    document.getElementById('topic-special-wrap').classList.toggle('hidden', !special.children.length);
    refreshTopics();
  }

  function toggleTopic(value) {
    const list = createSettings.categories;
    const idx = list.indexOf(value);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(value);
    refreshTopics();
  }

  function refreshTopics() {
    const chosen = new Set(createSettings.categories);
    document.querySelectorAll('#screen-create .topic').forEach((tile) => {
      const on = tile.id === 'cat-chip-tutte' ? chosen.size === 0 : chosen.has(tile.dataset.value);
      tile.classList.toggle('active', on);
      tile.setAttribute('aria-pressed', String(on));
    });
    // Con "Tutte" accesa anche le caselle comprese si illuminano appena: si vede cosa c'è dentro.
    document.getElementById('category-picker').classList.toggle('all-on', chosen.size === 0);
    refreshCreateBar();
  }

  document.getElementById('cat-chip-tutte').addEventListener('click', () => {
    createSettings.categories = [];
    refreshTopics();
  });

  // ---- Crea partita: i passi --------------------------------------------
  let createStep = 'mode';

  // Questi si giocano con le parole, non con le domande: niente discipline da scegliere.
  const wordGame = (mode) => ['impostor', 'taboo', 'telepatia'].includes(mode);
  const createSteps = () => (wordGame(createSettings.mode) ? ['mode', 'details'] : ['mode', 'topics', 'details']);

  function goToCreateStep(step) {
    createStep = step;
    const steps = createSteps();
    document.getElementById('screen-create').dataset.step = step;
    document.querySelectorAll('.create-step').forEach((el) => el.classList.toggle('hidden', el.dataset.step !== step));

    // Le spie in alto: quante sono i passi, e a quale siamo. Al primo la modalità non c'è ancora.
    const lamps = document.querySelectorAll('#create-lamps i');
    lamps.forEach((lamp, i) => {
      lamp.classList.toggle('hidden', step !== 'mode' && i >= steps.length);
      lamp.classList.toggle('on', i <= steps.indexOf(step));
    });

    if (step === 'topics') renderTopicBoard();
    if (step === 'details') {
      document.getElementById('detail-room').classList.toggle('hidden', Boolean(changingFrom)); // la stanza resta la stessa
      document.getElementById('btn-create-confirm').textContent = changingFrom ? 'Giochiamo a questo' : 'Crea la partita';
      refreshLevel();
      // Il tempo per rispondere riguarda le domande a quattro risposte: la sfida finale ha i suoi tempi.
      showCreateDetails();
    }
    setError('create-error', '');
    refreshCreateBar();
    window.scrollTo(0, 0);
  }

  // Di ogni scelta si vede solo quello che riguarda il gioco scelto.
  function showCreateDetails() {
    const { mode, impostorPace } = createSettings;
    const shown = {
      impostor: mode === 'impostor',
      rapida: mode === 'impostor' && impostorPace === 'rapida',
      taboo: mode === 'taboo',
      telepatia: mode === 'telepatia',
      duel: mode === 'duel',
      domande: !wordGame(mode), // livello
      finale: ['rush', 'classic', 'brainfight'].includes(mode), // punti della sfida finale
      torneo: ['rush', 'classic', 'duel'].includes(mode), // secondi per rispondere
    };
    document.querySelectorAll('.detail[data-for]').forEach((el) => el.classList.toggle('hidden', !shown[el.dataset.for]));
  }

  function describeTopics(categories, max = 2) {
    const list = categories || [];
    if (!list.length) return 'Tutte le discipline';
    if (list.length === 1) return `Solo ${list[0]}`;
    if (list.length <= max) return list.join(', ');
    return `${list.length} discipline`;
  }

  function refreshCreateBar() {
    const onTopics = createStep === 'topics';
    const onDetails = createStep === 'details';
    document.getElementById('create-bar').classList.toggle('hidden', !onTopics && !onDetails);
    document.getElementById('btn-create-next').classList.toggle('hidden', !onTopics);
    document.getElementById('btn-create-confirm').classList.toggle('hidden', !onDetails);
    const topics = describeTopics(createSettings.categories);
    document.getElementById('create-recap').textContent = onTopics || wordGame(createSettings.mode)
      ? (onTopics ? topics : modeLabel(createSettings.mode))
      : `${modeLabel(createSettings.mode)}, ${topics.charAt(0).toLowerCase()}${topics.slice(1)}`;
  }

  document.querySelectorAll('#opt-mode .key').forEach((key) => {
    key.addEventListener('click', () => {
      createSettings.mode = key.dataset.value;
      document.querySelectorAll('#opt-mode .key').forEach((k) => k.classList.toggle('selected', k === key));
      // Un attimo per vedere il tasto andare giù, poi si passa oltre.
      setTimeout(() => goToCreateStep(createSteps()[1]), prefersReducedMotion() ? 0 : 160);
    });
  });
  document.getElementById('btn-create-next').addEventListener('click', () => goToCreateStep('details'));

  // ---- Livello ------------------------------------------------------------
  // Cosa vuol dire davvero il livello: nella prima fase resta quello scelto, poi si sale di un
  // gradino a ogni turno di eliminazione (o a ogni sfida, nel Brainfighting).
  const LEVEL_NAMES = { facile: 'Facile', medio: 'Medio', difficile: 'Difficile', superdifficile: 'Super difficile', impossibile: 'Impossibile' };
  function levelHint(level, mode) {
    const bf = mode === 'brainfight';
    if (mode === 'duel') return level === 'misto' ? "Di tutto un po'." : `${LEVEL_NAMES[level]}, dall'inizio alla fine.`;
    if (level === 'misto') return bf ? 'Si parte facile e si sale a ogni sfida.' : "Di tutto un po'. Nell'eliminazione si parte facile e si sale.";
    if (level === 'impossibile') return 'Impossibile, dall\'inizio alla fine.';
    return `${LEVEL_NAMES[level]}, e ${bf ? 'si sale a ogni sfida' : "nell'eliminazione si sale ancora"}.`;
  }
  function refreshLevel() {
    const bars = [...document.querySelectorAll('#opt-difficulty .level-bar')];
    const at = bars.findIndex((b) => b.dataset.value === createSettings.difficulty);
    bars.forEach((b, i) => {
      b.classList.toggle('lit', at >= 0 && i <= at);
      b.setAttribute('aria-pressed', String(i === at));
    });
    document.getElementById('opt-difficulty').classList.toggle('is-mix', at < 0);
    document.getElementById('level-hint').textContent = levelHint(createSettings.difficulty, createSettings.mode);
  }

  // ---- Segmented controls generiche ------------------------------------
  function wireSegmented(containerId, onChange) {
    const container = document.getElementById(containerId);
    container.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        container.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        onChange(btn.dataset.value);
      });
    });
  }

  wireSegmented('opt-visibility', (v) => (createSettings.visibility = v));
  wireSegmented('opt-difficulty', (v) => { createSettings.difficulty = v; refreshLevel(); });
  wireSegmented('opt-hostmode', (v) => (createSettings.hostMode = v));
  wireSegmented('opt-winningscore', (v) => (createSettings.winningScore = parseInt(v, 10)));
  wireSegmented('opt-seconds', (v) => (createSettings.answerSeconds = parseInt(v, 10)));
  wireSegmented('opt-manches', (v) => (createSettings.impostorManches = parseInt(v, 10)));
  wireSegmented('opt-taboo-seconds', (v) => (createSettings.tabooSeconds = parseInt(v, 10)));
  wireSegmented('opt-taboo-turns', (v) => (createSettings.tabooTurns = parseInt(v, 10)));
  wireSegmented('opt-tele-seconds', (v) => (createSettings.telepatiaSeconds = parseInt(v, 10)));
  wireSegmented('opt-tele-manches', (v) => (createSettings.telepatiaManches = parseInt(v, 10)));
  wireSegmented('opt-duel-life', (v) => (createSettings.duelLife = parseInt(v, 10)));
  wireSegmented('opt-giri', (v) => (createSettings.impostorGiri = parseInt(v, 10)));
  wireSegmented('opt-pace', (v) => { createSettings.impostorPace = v; showCreateDetails(); });
  wireSegmented('opt-imp-seconds', (v) => (createSettings.impostorSeconds = parseInt(v, 10)));
  wireSegmented('nq-difficulty', (v) => (newQuestionState.difficulty = v));
  wireSegmented('nq-correct', (v) => (newQuestionState.correct = parseInt(v, 10)));

  // ---- Navigazione -------------------------------------------------------
  document.getElementById('btn-goto-create').addEventListener('click', () => {
    if (!requireNickname()) return;
    changingFrom = null;
    showScreen('screen-create');
    goToCreateStep('mode');
  });
  // Cambiare gioco usa le stesse schermate, già pronte sulle scelte della partita di prima.
  function openChangeGame() {
    if (!room) return;
    changingFrom = document.body.dataset.screen;
    ['mode', 'difficulty', 'hostMode', 'winningScore', 'answerSeconds', 'impostorManches', 'impostorGiri', 'impostorPace', 'impostorSeconds', 'tabooSeconds', 'tabooTurns', 'telepatiaSeconds', 'telepatiaManches', 'duelLife'].forEach((k) => { createSettings[k] = room[k]; });
    createSettings.categories = [...room.categories];
    const light = (id, value) => document.querySelectorAll(`#${id} .seg-btn`).forEach((b) => b.classList.toggle('active', b.dataset.value === String(value)));
    light('opt-difficulty', createSettings.difficulty);
    light('opt-hostmode', createSettings.hostMode);
    light('opt-winningscore', createSettings.winningScore);
    light('opt-seconds', createSettings.answerSeconds);
    light('opt-manches', createSettings.impostorManches);
    light('opt-giri', createSettings.impostorGiri);
    light('opt-pace', createSettings.impostorPace);
    light('opt-imp-seconds', createSettings.impostorSeconds);
    light('opt-taboo-seconds', createSettings.tabooSeconds);
    light('opt-taboo-turns', createSettings.tabooTurns);
    light('opt-tele-seconds', createSettings.telepatiaSeconds);
    light('opt-tele-manches', createSettings.telepatiaManches);
    light('opt-duel-life', createSettings.duelLife);
    document.querySelectorAll('#opt-mode .key').forEach((k) => k.classList.remove('selected'));
    showScreen('screen-create');
    goToCreateStep('mode');
  }
  ['btn-change-lobby', 'btn-change-final', 'btn-change-pause'].forEach((id) => {
    document.getElementById(id).addEventListener('click', openChangeGame);
  });
  // Indietro torna al passo prima, e dal primo passo alla schermata da cui si era partiti.
  document.getElementById('btn-create-back').addEventListener('click', () => {
    const steps = createSteps();
    const at = steps.indexOf(createStep);
    if (at <= 0) return showScreen(changingFrom || 'screen-home');
    goToCreateStep(steps[at - 1]);
  });

  document.getElementById('btn-goto-public').addEventListener('click', () => {
    if (!requireNickname()) return;
    showScreen('screen-public');
    refreshPublicList();
  });
  document.getElementById('btn-public-back').addEventListener('click', () => showScreen('screen-home'));

  document.getElementById('btn-goto-join').addEventListener('click', () => {
    if (!requireNickname()) return;
    setError('join-error', '');
    showScreen('screen-join');
  });
  document.getElementById('btn-join-back').addEventListener('click', () => showScreen('screen-home'));

  document.getElementById('btn-goto-newquestion').addEventListener('click', () => {
    setError('nq-error', '');
    document.getElementById('nq-success').textContent = '';
    showScreen('screen-newquestion');
  });
  document.getElementById('btn-nq-back').addEventListener('click', () => showScreen('screen-home'));

  // ---- Creazione partita ---------------------------------------------
  // La sessione (codice stanza + nickname) va conservata nel browser: se la scheda viene
  // chiusa — per rispondere a un messaggio, per un aggiornamento, per sbaglio — al ritorno
  // il gioco deve poter chiedere da solo di rientrare, senza far ridigitare niente.
  // La sessione (codice stanza + nickname) è salvata in DUE posti, e la differenza conta:
  //
  // - sessionStorage è della singola scheda e sopravvive al refresh. È la fonte principale:
  //   ogni scheda sa chi è lei, anche se nello stesso browser ce ne sono due con giocatori
  //   diversi (caso tipico delle prove: "Fabio" in una scheda, "Luca" nell'altra).
  // - localStorage è condiviso da tutte le schede del browser e sopravvive alla chiusura.
  //   È solo una riserva per chi chiude la scheda e la riapre, e il server la accetta solo se
  //   quel posto è davvero libero: altrimenti una seconda scheda entrerebbe come un doppione
  //   del giocatore della prima.
  const SESSION_KEY = 'quizparty:session';
  const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000; // dopo ore la stanza quasi certamente non c'è più

  function saveSession() {
    const data = JSON.stringify({ code: currentRoomCode, nickname: myNickname, token: myToken, ts: Date.now() });
    try { sessionStorage.setItem(SESSION_KEY, data); } catch (err) { /* modalità privata: si continua senza */ }
    try { localStorage.setItem(SESSION_KEY, data); } catch (err) { /* idem */ }
  }

  function parseSession(raw) {
    try {
      const s = JSON.parse(raw || 'null');
      if (!s || !s.code || !s.nickname) return null;
      if (Date.now() - (s.ts || 0) > SESSION_MAX_AGE_MS) return null;
      return s;
    } catch (err) { return null; }
  }

  // Restituisce la sessione e da dove viene: 'tab' (questa scheda) o 'browser' (la riserva).
  function loadSession() {
    let tab = null;
    let browser = null;
    try { tab = parseSession(sessionStorage.getItem(SESSION_KEY)); } catch (err) { /* niente */ }
    if (tab) return { ...tab, source: 'tab' };
    try { browser = parseSession(localStorage.getItem(SESSION_KEY)); } catch (err) { /* niente */ }
    if (browser) return { ...browser, source: 'browser' };
    return null;
  }

  function clearSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (err) { /* niente da fare */ }
    try { localStorage.removeItem(SESSION_KEY); } catch (err) { /* niente da fare */ }
  }

  // ---- Memoria della serata -----------------------------------------------
  // Il telefono ricorda i codici di tutto ciò che è stato chiesto mentre giocava (domande,
  // problemi, caselle delle griglie, parole dell'Impostore) e li porta nella stanza successiva:
  // è così che niente si ripete anche se si crea una stanza nuova o il server si riavvia.
  const SEEN_KEY = 'quizparty:seen';
  const SEEN_MAX = 6000; // ben oltre il mazzo intero
  const SEEN_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000; // dopo due mesi si può dimenticare

  function loadSeen() {
    try {
      const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch (err) { return {}; }
  }

  function rememberSeen(keys) {
    if (!Array.isArray(keys) || !keys.length) return;
    // Si rilegge ogni volta: con due schede aperte ognuna aggiunge le sue senza cancellare.
    const seen = loadSeen();
    const now = Date.now();
    keys.forEach((k) => { seen[k] = now; });
    let entries = Object.entries(seen).filter(([, ts]) => now - ts < SEEN_MAX_AGE_MS);
    if (entries.length > SEEN_MAX) entries = entries.sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(entries))); } catch (err) { /* modalità privata: resta la memoria della stanza */ }
  }

  // Si mandano i minuti trascorsi e non l'ora: gli orologi dei telefoni non vanno d'accordo.
  function seenForServer() {
    const now = Date.now();
    return Object.fromEntries(Object.entries(loadSeen()).map(([k, ts]) => [k, Math.max(0, Math.round((now - ts) / 60000))]));
  }

  socket.on('session:seen', ({ keys }) => rememberSeen(keys));

  function enterRoom() {
    document.getElementById('exit-menu-wrap').classList.remove('hidden');
    saveSession();
    holdSeat(myToken);
  }

  // Il server dice chi sono: l'id con cui compaio negli eventi e il gettone del mio posto.
  function takeSeat(res) {
    myId = res.you.id;
    myToken = res.you.token;
    currentRoomCode = res.code;
    enterRoom();
    applyRoom(res.summary);
    vouchForSiblings();
  }

  // Finché questa scheda è aperta tiene un "lucchetto" col nome del suo posto. Serve quando nello
  // stesso browser ce ne sono altre: una scheda nuova trova nella memoria condivisa l'ultima
  // partita, ma se il lucchetto è preso sa che lì c'è già seduto qualcuno, anche se in quel
  // momento la scheda dorme e per il server risulta disconnessa.
  let heldSeat = null;
  const seatLock = (token) => `quizparty:posto:${token}`;
  function holdSeat(token) {
    if (!token || !navigator.locks || (heldSeat && heldSeat.token === token)) return;
    if (heldSeat) heldSeat.release();
    const seat = { token, release: () => {} };
    heldSeat = seat;
    navigator.locks.request(seatLock(token), () => new Promise((resolve) => { seat.release = resolve; })).catch(() => {});
  }
  function releaseSeat() {
    if (heldSeat) heldSeat.release();
    heldSeat = null;
  }
  // Elenco delle schede di questo browser sedute in una stanza. Un tablet addormenta quelle in
  // secondo piano, e per il server sarebbero cadute: la scheda che si sta guardando garantisce
  // per loro, così provando da soli con più schede i turni di quelle dietro non saltano.
  const TABS_KEY = 'quizparty:schede';
  const TAB_MAX_AGE_MS = 15 * 60 * 1000; // una scheda che nessuno tocca da un quarto d'ora non conta più
  function readTabs() {
    try { return JSON.parse(localStorage.getItem(TABS_KEY) || '{}') || {}; } catch (err) { return {}; }
  }
  function writeTabs(tabs) {
    try { localStorage.setItem(TABS_KEY, JSON.stringify(tabs)); } catch (err) { /* modalità privata */ }
  }
  function forgetTab() {
    const tabs = readTabs();
    delete tabs[myToken];
    writeTabs(tabs);
  }
  function vouchForSiblings() {
    if (document.hidden || !currentRoomCode || !myToken) return;
    const now = Date.now();
    const tabs = Object.fromEntries(Object.entries(readTabs()).filter(([, t]) => now - t.ts < TAB_MAX_AGE_MS));
    tabs[myToken] = { code: currentRoomCode, ts: now };
    writeTabs(tabs);
    const tokens = Object.keys(tabs).filter((k) => k !== myToken && tabs[k].code === currentRoomCode);
    if (tokens.length && socket.connected) socket.emit('presence:siblings', { tokens });
  }
  setInterval(vouchForSiblings, 8000);
  // Chiusa o ricaricata: si toglie dall'elenco (ricaricando ci si rimette subito). Una scheda
  // addormentata invece non passa di qui, ed è proprio quella per cui bisogna garantire.
  window.addEventListener('pagehide', (e) => { if (!e.persisted && myToken) forgetTab(); });

  async function seatIsOpenElsewhere(token) {
    if (!token || !navigator.locks) return false;
    try {
      const { held } = await navigator.locks.query();
      return held.some((l) => l.name === seatLock(token));
    } catch (err) { return false; }
  }

  document.getElementById('btn-create-confirm').addEventListener('click', () => {
    if (changingFrom) {
      // In sala d'attesa porta tutti, chi sceglie compreso, l'evento lobby:open.
      socket.emit('room:changeGame', createSettings, (res) => { if (res && res.error) setError('create-error', res.error); });
      return;
    }
    socket.emit('lobby:create', { ...createSettings, nickname: myNickname, seen: seenForServer() }, (res) => {
      if (res.error) return setError('create-error', res.error);
      takeSeat(res);
      showScreen('screen-lobby');
    });
  });

  // ---- Unione con codice ------------------------------------------------
  document.getElementById('btn-join-confirm').addEventListener('click', () => {
    const code = document.getElementById('input-code').value.trim().toUpperCase();
    if (!code) return setError('join-error', 'Inserisci un codice valido');
    joinRoom(code, (error) => setError('join-error', error));
  });

  // Entra in una stanza, oppure ci rientra: se c'eri già, con lo stesso nome ritrovi il tuo posto
  // anche a partita cominciata, e sullo schermo il momento in cui sono gli altri.
  function joinRoom(code, onError) {
    socket.emit('lobby:join', { code, nickname: myNickname, seen: seenForServer() }, (res) => {
      if (res.error) return onError(res.error);
      onError('');
      myNickname = res.you.nickname;
      takeSeat(res);
      showWhereIAm(res);
      if (res.state !== 'lobby' && !res.you.leftMatch) toast('Sei rientrato nella partita');
    });
  }

  // ---- Partite pubbliche --------------------------------------------
  function refreshPublicList() {
    socket.emit('lobby:list', { nickname: myNickname }, (res) => renderPublicList(res.rooms || []));
  }

  // Prima le partite in cui c'eri anche tu e il tuo posto è rimasto vuoto, anche se sono già
  // cominciate; poi quelle in sala d'attesa, dove può entrare chiunque.
  function renderPublicList(rooms) {
    const el = document.getElementById('public-list');
    el.innerHTML = '';
    if (!rooms.length) {
      el.innerHTML = `<p class="muted">Nessuna partita aperta in questo momento.</p>
        <p class="muted small">Se ne stavi giocando una, controlla il nome: ora sei ${escapeHtml(myNickname)}, e per rientrare serve lo stesso di prima. Se la partita era con il codice, si rientra da "Ho un codice".</p>`;
      return;
    }
    const mine = rooms.filter((r) => r.mine);
    const others = rooms.filter((r) => !r.mine);
    const title = (text) => { const h = document.createElement('h3'); h.textContent = text; el.appendChild(h); };
    if (mine.length) title(`Qui c'era ${myNickname}`);
    mine.forEach((r) => el.appendChild(roomItem(r)));
    if (mine.length && others.length) title('In sala d\'attesa');
    others.forEach((r) => el.appendChild(roomItem(r)));
  }

  function roomItem(r) {
    const div = document.createElement('div');
    div.className = r.mine ? 'lobby-item mine' : 'lobby-item';
    const quanti = r.players === 0 ? 'Nessuno collegato' : (r.players === 1 ? '1 giocatore' : `${r.players} giocatori`);
    const dove = wordGame(r.mode) ? '' : `<br/>${escapeHtml(describeTopics(r.categories))}`;
    const punto = r.where ? `<p class="lobby-item-where">${escapeHtml(r.where)}</p>` : '';
    div.innerHTML = `<div>${modePlate(r.mode)}${punto}<p class="lobby-item-info">${quanti}${dove}</p></div>`;
    const btn = document.createElement('button');
    btn.textContent = r.mine ? 'Rientra' : 'Unisciti';
    btn.addEventListener('click', () => joinRoom(r.code, (error) => { if (error) { toast(error); refreshPublicList(); } }));
    div.appendChild(btn);
    return div;
  }

  socket.on('lobby:listChanged', () => {
    if (document.body.dataset.screen === 'screen-public') refreshPublicList();
  });

  // Il server chiede se da questa parte c'è ancora qualcuno: basta rispondere (vedi isAnswering).
  socket.on('seat:check', (cb) => { if (typeof cb === 'function') cb(); });

  // ---- Creazione domanda ------------------------------------------------
  document.getElementById('btn-nq-submit').addEventListener('click', () => {
    const category = document.getElementById('nq-category').value.trim();
    const text = document.getElementById('nq-text').value.trim();
    const answers = [0, 1, 2, 3].map((i) => document.getElementById('nq-a' + i).value.trim());
    if (!category || !text || answers.some((a) => !a)) {
      return setError('nq-error', 'Compila tutti i campi');
    }
    fetch('/api/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, difficulty: newQuestionState.difficulty, text, answers, correctIndex: newQuestionState.correct }),
    })
      .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) return setError('nq-error', data.error || 'Errore');
        setError('nq-error', '');
        document.getElementById('nq-success').textContent = 'Domanda salvata, grazie!';
        document.getElementById('nq-text').value = '';
        [0, 1, 2, 3].forEach((i) => (document.getElementById('nq-a' + i).value = ''));
        loadCategories();
      })
      .catch(() => setError('nq-error', 'Errore di connessione'));
  });

  // ---- Lobby --------------------------------------------------------
  // Tutto ciò che dipende da chi può avviare la partita si ridisegna qui, a ogni notizia dal
  // server: prima il pulsante si decideva una volta sola all'ingresso, e restava in mano a chi
  // non poteva più usarlo mentre chi avrebbe potuto non lo vedeva.
  function applyRoom(summary) {
    room = summary;
    const me = summary.players.find((p) => p.id === myId);
    const starter = summary.players.find((p) => p.isHost);
    isHost = Boolean(me && me.isHost);
    const who = starter ? starter.nickname : 'chi ha creato la stanza';
    ['btn-start-game', 'btn-change-lobby', 'btn-play-again', 'btn-change-final']
      .forEach((id) => document.getElementById(id).classList.toggle('hidden', !isHost));
    document.getElementById('game-match-label').textContent = `Partita ${summary.matchNumber || 1}`;
    const lobbyWait = document.getElementById('lobby-wait-msg');
    const finalWait = document.getElementById('final-wait-msg');
    lobbyWait.classList.toggle('hidden', isHost);
    finalWait.classList.toggle('hidden', isHost);
    lobbyWait.textContent = `Si comincia quando ${who} avvia la partita.`;
    finalWait.textContent = `Ora ${who} sceglie: rigiocare o cambiare gioco.`;
    setError('lobby-error', '');
    renderLobby(summary);
    renderVoice();
    if (iHaveLeftMatch && lastProgress) renderOutside(lastProgress); // può essere cambiato chi decide
    // È appena caduto qualcuno: se è una scheda di questo browser lo si dice subito.
    if (summary.players.some((p) => !p.connected && !p.asleep)) vouchForSiblings();
  }

  // La classifica della serata, in sala d'attesa e a fine partita. Pari punti, pari posto.
  function renderSessionBoard(listId, board) {
    const list = document.getElementById(listId);
    list.innerHTML = '';
    board.forEach((p) => {
      const li = document.createElement('li');
      const rank = board.findIndex((x) => x.sessionScore === p.sessionScore) + 1;
      if (rank === 1 && p.sessionScore > 0) li.className = 'top';
      li.innerHTML = `<span class="sb-rank">${rank}</span><span class="sb-name">${escapeHtml(p.nickname)}</span><span class="sb-pts">${p.sessionScore}</span>`;
      list.appendChild(li);
    });
  }

  function renderLobby(summary) {
    const board = summary.sessionBoard || [];
    document.getElementById('lobby-session').classList.toggle('hidden', !board.length);
    renderSessionBoard('lobby-session-standings', board);
    const codeWrap = document.getElementById('lobby-code-wrap');
    if (summary.visibility === 'private') {
      codeWrap.classList.remove('hidden');
      document.getElementById('lobby-code').textContent = summary.code;
    } else {
      codeWrap.classList.add('hidden');
    }
    // Cosa si gioca: la targhetta della modalità, e una frase con il resto.
    const host = summary.hostMode === 'unfiltered' ? 'Presentatore sboccato' : 'Presentatore educato';
    const ingresso = summary.visibility === 'public' ? ' Può entrare chiunque.' : '';
    let frase;
    if (summary.mode === 'impostor') {
      const giri = summary.impostorGiri === 1 ? 'Un giro' : `${summary.impostorGiri || 3} giri`;
      const manche = summary.impostorManches > 0 ? `${summary.impostorManches} manche` : 'una manche a testa';
      const rapida = summary.impostorPace === 'rapida' ? ` Rapida: scrivete tutti insieme, ${summary.impostorSeconds} secondi a giro.` : '';
      frase = `${giri} di parole prima di ogni voto, ${manche}.${rapida} Si parte in almeno 5 giocatori. ${host}.${ingresso}`;
    } else if (summary.mode === 'taboo') {
      const turni = summary.tabooTurns > 0 ? `${summary.tabooTurns} turni per squadra` : 'un turno a testa';
      frase = `A voce, in due squadre: ${turni}, ${summary.tabooSeconds} secondi l'uno. Si parte in almeno 4 giocatori. ${host}.${ingresso}`;
    } else if (summary.mode === 'telepatia') {
      const chi = summary.players.filter((p) => p.connected).length > 3 ? ' Si gioca a coppie, che cambiano a ogni manche.' : '';
      frase = `Due parole a caso, e dovete scrivere tutti la stessa che le unisce. ${summary.telepatiaManches} manche, ${summary.telepatiaSeconds} secondi a tentativo.${chi} ${host}.${ingresso}`;
    } else {
      const LEVELS = { superdifficile: 'super difficile' };
      const livello = LEVELS[summary.difficulty] || summary.difficulty;
      const punti = `${summary.winningScore || 3} ${summary.winningScore === 1 ? 'punto' : 'punti'}`;
      const tempo = summary.mode === 'brainfight' ? '' : `${summary.answerSeconds || 10} secondi a domanda, `;
      const guarda = summary.players.filter((p) => p.connected).length > 2 ? ' Si sfidano in due e gli altri guardano: chi vince resta.' : '';
      if (summary.mode === 'duel') frase = `Uno contro uno, ${summary.duelLife} di vita a testa. ${describeTopics(summary.categories, 3)}, livello ${livello}, ${summary.answerSeconds || 10} secondi a domanda.${guarda} ${host}.${ingresso}`;
      else frase = `${describeTopics(summary.categories, 3)}, livello ${livello}, ${tempo}sfida finale a ${punti}. ${host}.${ingresso}`;
    }
    document.getElementById('lobby-settings').innerHTML = `${modePlate(summary.mode)}<p>${escapeHtml(frase)}</p>`;

    const list = document.getElementById('lobby-players');
    list.innerHTML = '';
    // Nel Tabù l'elenco è diviso nelle due squadre, che si possono ancora cambiare.
    const teams = summary.mode === 'taboo';
    const me = summary.players.find((p) => p.id === myId);
    document.getElementById('lobby-teams').classList.toggle('hidden', !teams);
    document.getElementById('btn-shuffle-teams').classList.toggle('hidden', !isHost);
    if (me) document.getElementById('btn-switch-team').textContent = me.team === 'blu' ? 'Passo agli Arancioni' : 'Passo ai Blu';
    const shown = teams ? [...summary.players].sort((a, b) => a.team.localeCompare(b.team)) : summary.players;
    let head = null;
    shown.forEach((p) => {
      if (teams && p.team !== head) {
        head = p.team;
        const title = document.createElement('li');
        title.className = `team-head team-${head}`;
        title.textContent = head === 'blu' ? 'Blu' : 'Arancioni';
        list.appendChild(title);
      }
      const li = document.createElement('li');
      if (teams) li.className = `of-${p.team}`;
      const tag = p.isOwner ? 'ha creato la stanza' : (p.isHost ? 'può avviare' : '');
      li.innerHTML = `<span class="pl-name">${escapeHtml(p.nickname)}${p.connected ? '' : ` <span class="pl-off">${p.asleep ? 'scheda in pausa' : 'disconnesso'}</span>`}</span>${tag ? `<span class="host-tag">${tag}</span>` : ''}`;
      if (isHost && !p.connected && !p.asleep) {
        const btn = document.createElement('button');
        btn.className = 'pl-remove';
        btn.textContent = 'Togli';
        btn.setAttribute('aria-label', `Togli ${p.nickname}`);
        btn.addEventListener('click', () => socket.emit('lobby:remove', { id: p.id }, (res) => { if (res && res.error) toast(res.error); }));
        li.appendChild(btn);
      }
      list.appendChild(li);
    });
  }

  socket.on('lobby:update', (summary) => {
    if (summary.code !== currentRoomCode) return;
    applyRoom(summary);
  });

  // Si cambia gioco: tutti di nuovo in sala d'attesa, da qualunque schermata, con i punti presi.
  socket.on('lobby:open', (summary) => {
    if (summary.code !== currentRoomCode) return;
    openLobby();
    applyRoom(summary);
    if (!isHost) toast(`Si cambia: ora si gioca a ${modeLabel(summary.mode)}`);
  });

  function openLobby() {
    iHaveLeftMatch = false;
    lastProgress = null;
    changingFrom = null;
    clearGame();
    showScreen('screen-lobby');
  }

  document.getElementById('btn-switch-team').addEventListener('click', () => {
    socket.emit('lobby:switchTeam', (res) => { if (res && res.error) toast(res.error); });
  });
  document.getElementById('btn-shuffle-teams').addEventListener('click', () => {
    socket.emit('lobby:shuffleTeams', (res) => { if (res && res.error) toast(res.error); });
  });

  document.getElementById('btn-start-game').addEventListener('click', () => {
    socket.emit('lobby:start', (res) => {
      if (res.error) setError('lobby-error', res.error);
      else setError('lobby-error', '');
    });
  });

  // ---- Presentatore -------------------------------------------------
  socket.on('host:say', (data) => showHostLine(data));

  // ---- Domande / gameplay --------------------------------------------
  function stopTimer() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = null;
    const fill = document.getElementById('timer-fill');
    fill.classList.remove('urgent');
  }

  function startTimer(durationMs) {
    stopTimer();
    const endTs = Date.now() + durationMs;
    const fill = document.getElementById('timer-fill');
    fill.style.width = '100%';
    timerInterval = setInterval(() => {
      const remaining = Math.max(0, endTs - Date.now());
      const pct = (remaining / durationMs) * 100;
      fill.style.width = pct + '%';
      fill.classList.toggle('urgent', remaining > 0 && remaining <= 3000);
      if (remaining <= 0) stopTimer();
    }, 100);
  }

  // Toglie dalla schermata di gioco tutto quello che ci ha lasciato la partita di prima: la
  // prossima può essere un gioco diverso.
  function clearGame() {
    stopTimer();
    hideResultPause();
    hidePausePanel();
    inBrainfight = false;
    bfCanAnswer = false;
    gridLive = false;
    impostorRole = null;
    readyRequiredIds = null;
    lastScoreboardOrder = [];
    eliminationRoster = new Map();
    hush();
    clearTimeout(hostBubbleTimeout);
    ['host-bubble', 'buzz-wrap', 'brainfight-scores', 'grid-wrap', 'impostor-wrap', 'telepatia-wrap', 'elimination-chips', 'spectator-banner', 'exit-menu']
      .forEach((id) => document.getElementById(id).classList.add('hidden'));
    ['mini-scoreboard', 'impostor-board', 'impostor-role', 'question-text', 'game-progress', 'game-category', 'game-phase-label']
      .forEach((id) => { document.getElementById(id).textContent = ''; });
    impostorHidePanels();
    leaveTaboo();
    leaveDuel();
    document.querySelector('.answers-grid').style.display = '';
    hidePass();
  }

  // ---- "Non la so" ----------------------------------------------------------
  // Chi non vuole rispondere lo dice, e nessuno aspetta la fine del tempo per lui.
  const PASSED_HERE = 'Hai passato: questo problema lo lasci agli altri.';
  function offerPass(note = '', done = false) {
    const btn = document.getElementById('btn-pass');
    btn.classList.remove('hidden');
    btn.disabled = done;
    btn.textContent = done ? 'Hai passato' : 'Non la so';
    passNote(note);
  }
  function passNote(text) {
    const el = document.getElementById('pass-note');
    el.textContent = text;
    el.classList.toggle('hidden', !text);
  }
  function hidePass() {
    document.getElementById('btn-pass').classList.add('hidden');
    passNote('');
  }
  document.getElementById('btn-pass').addEventListener('click', () => {
    if (answered) return;
    if (duel) return duelAnswer(null);
    socket.emit('game:pass');
    offerPass('', true);
    if (inBrainfight) {
      document.getElementById('btn-buzz').disabled = true;
      document.getElementById('buzz-status').textContent = PASSED_HERE;
      return;
    }
    answered = true;
    document.querySelectorAll('.answer-btn').forEach((b) => { b.disabled = true; b.classList.remove('waiting'); });
  });
  // Nella sfida finale il tempo è lungo: si vede quanti hanno già rinunciato.
  socket.on('brainfight:passStatus', (data) => {
    if (inBrainfight && data.passed < data.total) passNote(`${data.passed === 1 ? 'Ha passato uno' : `Hanno passato in ${data.passed}`} su ${data.total}`);
  });

  function hideResultPause() {
    document.getElementById('host-bubble').classList.remove('spotlight');
    document.getElementById('ready-panel').classList.add('hidden');
    document.getElementById('screen-game').classList.remove('with-ready-panel');
    iAmReady = false;
  }

  socket.on('game:question', (q) => {
    showScreen('screen-game');
    answered = false;
    currentEligibleIds = q.eligibleIds;
    currentPhase = q.phase;

    // Se arriva una domanda "normale", non siamo (più) nel brainfighting: ripristina l'interfaccia.
    inBrainfight = false;
    bfCanAnswer = false;
    document.getElementById('buzz-wrap').classList.add('hidden');
    document.querySelector('.answers-grid').style.display = '';
    document.getElementById('brainfight-scores').classList.add('hidden');
    document.getElementById('grid-wrap').classList.add('hidden');
    document.getElementById('mini-scoreboard').classList.remove('hidden');
    document.getElementById('impostor-wrap').classList.add('hidden');
    document.querySelectorAll('.answer-btn').forEach((b) => { b.classList.remove('fume'); b.style.display = ''; });

    // Fine della pausa: si torna al presentatore in formato compatto e si nasconde "Pronto".
    hideResultPause();

    if (q.phase === 'phase1' && q.index === 0) {
      lastScoreboardOrder = []; // nuova partita: nessuna animazione di sorpasso sulla prima domanda
      iHaveLeftMatch = false; // nuova partita: si riparte tutti dentro, anche chi era uscito prima
    }

    document.getElementById('game-match-label').textContent = `Partita ${q.matchNumber || 1}`;
    if (q.phase === 'elimination') {
      document.getElementById('game-phase-label').textContent = 'Eliminazione';
      document.getElementById('game-progress').textContent = `Round ${q.index + 1} · ${q.remainingCount || (currentEligibleIds ? currentEligibleIds.length : '?')} in gara`;
    } else {
      document.getElementById('game-phase-label').textContent = 'Fase 1';
      document.getElementById('game-progress').textContent = `Domanda ${q.index + 1}/${q.total}`;
    }
    document.getElementById('game-category').textContent = `${q.category} · ${q.difficulty}`;
    document.getElementById('question-text').textContent = q.text;

    const spectatorBanner = document.getElementById('spectator-banner');
    const iAmEligible = !currentEligibleIds || currentEligibleIds.includes(myId);

    if (!iAmEligible) {
      spectatorBanner.classList.remove('hidden');
    } else {
      spectatorBanner.classList.add('hidden');
    }

    const miniScoreboard = document.getElementById('mini-scoreboard');
    const elimChips = document.getElementById('elimination-chips');
    if (q.phase === 'elimination') {
      miniScoreboard.classList.add('hidden');
      elimChips.classList.remove('hidden');
      renderEliminationChips();
    } else {
      miniScoreboard.classList.remove('hidden');
      elimChips.classList.add('hidden');
    }

    const buttons = document.querySelectorAll('.answer-btn');
    buttons.forEach((btn, i) => {
      btn.querySelector('.answer-label-text').textContent = q.answers[i];
      btn.classList.remove('correct', 'wrong-pick', 'selected');
      btn.disabled = !iAmEligible;
      btn.classList.toggle('waiting', iAmEligible);
    });

    // Nell'eliminazione passare vuol dire uscire, a meno che non la sappia nessuno.
    if (iAmEligible) offerPass(q.phase === 'elimination' ? 'Qui vale come una risposta sbagliata' : '');
    else hidePass();

    // Rientro dopo una disconnessione: se avevamo già risposto la scelta va rimessa in evidenza,
    // e se nel frattempo la domanda si è chiusa non si riparte con un timer che non esiste più.
    if (q.resumed && q.yourAnswerIndex !== null && q.yourAnswerIndex !== undefined) {
      answered = true;
      buttons.forEach((btn, i) => {
        btn.classList.toggle('selected', i === q.yourAnswerIndex);
        btn.classList.remove('waiting');
        btn.disabled = true;
      });
      hidePass();
    }
    if (q.resumed && q.yourPass) {
      answered = true;
      buttons.forEach((btn) => { btn.classList.remove('waiting'); btn.disabled = true; });
      offerPass('', true);
    }
    if (q.frozen) {
      answered = true;
      hidePass();
      stopTimer();
      buttons.forEach((btn) => { btn.disabled = true; btn.classList.remove('waiting'); });
      return;
    }

    startTimer(q.timeLimitMs);
  });

  document.querySelectorAll('.answer-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (answered) return;
      if (duel) return duelAnswer(parseInt(btn.dataset.idx, 10));
      if (inBrainfight) {
        if (!bfCanAnswer) return;
        answered = true;
        bfCanAnswer = false;
        const idx = parseInt(btn.dataset.idx, 10);
        socket.emit('game:brainfightAnswer', { answerIndex: idx });
        document.querySelectorAll('.answer-btn').forEach((b) => { b.disabled = true; b.classList.remove('waiting'); });
        btn.classList.add('selected');
        return;
      }
      const iAmEligible = !currentEligibleIds || currentEligibleIds.includes(myId);
      if (!iAmEligible) return;
      answered = true;
      const idx = parseInt(btn.dataset.idx, 10);
      socket.emit('game:answer', { answerIndex: idx });
      hidePass();
      document.querySelectorAll('.answer-btn').forEach((b) => { b.disabled = true; b.classList.remove('waiting'); });
      btn.classList.add('selected');
    });
  });

  // ---- Sfida a griglia 2x2 ---------------------------------------------
  let gridSuggestions = [];
  let gridActiveCell = null;
  let gridFilled = new Set();
  // La griglia accetta input solo mentre è in corso: a fine sfida restano a schermo le soluzioni,
  // e toccarle non deve aprire niente.
  let gridLive = false;

  function normalizeStr(s) {
    return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').trim();
  }

  function closeGridInput() {
    gridActiveCell = null;
    document.getElementById('grid-input-wrap').classList.add('hidden');
    document.getElementById('grid-input').value = '';
    document.getElementById('grid-suggestions').innerHTML = '';
  }

  function renderGridSuggestions() {
    const q = normalizeStr(document.getElementById('grid-input').value);
    const box = document.getElementById('grid-suggestions');
    box.innerHTML = '';
    if (!q) return;
    const matches = gridSuggestions.filter((n) => normalizeStr(n).includes(q)).slice(0, 8);
    matches.forEach((name) => {
      const div = document.createElement('div');
      div.className = 'grid-suggestion';
      div.textContent = name;
      // Serve cliccare il suggerimento per confermare: nessun inserimento "alla cieca".
      div.addEventListener('click', () => submitGridCell(name));
      box.appendChild(div);
    });
  }

  function submitGridCell(name) {
    if (gridActiveCell === null) return;
    const cellIndex = gridActiveCell;
    socket.emit('grid:answer', { cellIndex, answer: name }, (res) => {
      if (!res || res.error) return toast(res && res.error ? res.error : 'Errore');
      const cellEl = document.getElementById('grid-cell-' + cellIndex);
      if (res.ok) {
        cellEl.textContent = res.canonical;
        cellEl.classList.add('filled');
        gridFilled.add(cellIndex);
        closeGridInput();
        document.getElementById('grid-status').textContent = `${gridFilled.size}/4 caselle completate`;
      } else if (res.reason === 'duplicato') {
        // Il nome è giusto ma è già in un'altra casella: la si evidenzia, perché la via
        // d'uscita è liberarla e metterci un altro nome.
        const other = document.getElementById('grid-cell-' + res.usedIn);
        if (other) {
          other.classList.add('shake', 'duplicate-source');
          setTimeout(() => other.classList.remove('shake'), 400);
          setTimeout(() => other.classList.remove('duplicate-source'), 2500);
        }
        toast(`${res.canonical} è già in un'altra casella: toccala per liberarla`);
      } else {
        cellEl.classList.add('shake');
        setTimeout(() => cellEl.classList.remove('shake'), 400);
        toast('Non valido per questa casella');
      }
    });
  }

  document.querySelectorAll('.grid-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      const idx = parseInt(cell.dataset.cell, 10);
      if (!gridLive) return;
      // Casella già riempita: si può liberare, per usare quel nome dove serve davvero.
      if (gridFilled.has(idx)) {
        const name = cell.textContent;
        if (!confirm(`Liberare la casella? "${name}" tornerà disponibile per le altre.`)) return;
        socket.emit('grid:clear', { cellIndex: idx }, (res) => {
          if (!res || res.error) return toast(res && res.error ? res.error : 'Errore');
          gridFilled.delete(idx);
          cell.textContent = '+';
          cell.classList.remove('filled', 'duplicate-source');
          document.getElementById('grid-status').textContent = `${gridFilled.size}/4 caselle completate`;
        });
        return;
      }
      gridActiveCell = idx;
      const rowLabel = document.getElementById('grid-row-' + Math.floor(idx / 2)).textContent;
      const colLabel = document.getElementById('grid-col-' + (idx % 2)).textContent;
      document.getElementById('grid-input-label').textContent = `${rowLabel}  ×  ${colLabel}`;
      document.getElementById('grid-input-wrap').classList.remove('hidden');
      document.getElementById('grid-input').value = '';
      document.getElementById('grid-suggestions').innerHTML = '';
      document.getElementById('grid-input').focus();
    });
  });

  document.getElementById('grid-input').addEventListener('input', renderGridSuggestions);
  document.getElementById('grid-cancel').addEventListener('click', closeGridInput);

  socket.on('grid:start', (data) => {
    gridLive = true;
    showScreen('screen-game');
    hideResultPause();
    document.getElementById('impostor-wrap').classList.add('hidden');
    inBrainfight = true;
    gridSuggestions = data.suggestions || [];
    gridFilled = new Set();
    closeGridInput();

    document.getElementById('game-phase-label').textContent = 'Brainfighting';
    document.getElementById('game-category').textContent = data.category;
    document.getElementById('game-progress').textContent = 'Sfida a griglia';
    document.getElementById('question-text').textContent = 'Il punto va a chi completa più caselle';
    document.getElementById('spectator-banner').classList.add('hidden');
    document.getElementById('buzz-wrap').classList.add('hidden');
    document.querySelector('.answers-grid').style.display = 'none';
    hidePass();
    document.getElementById('mini-scoreboard').classList.add('hidden');
    document.getElementById('elimination-chips').classList.add('hidden');
    document.getElementById('grid-wrap').classList.remove('hidden');

    data.rows.forEach((label, i) => (document.getElementById('grid-row-' + i).textContent = label));
    data.cols.forEach((label, i) => (document.getElementById('grid-col-' + i).textContent = label));
    [0, 1, 2, 3].forEach((i) => {
      const c = document.getElementById('grid-cell-' + i);
      c.textContent = '+';
      c.classList.remove('filled', 'revealed');
    });
    document.getElementById('grid-status').textContent = '0/4 caselle completate';

    // Nuova griglia: il pulsante per arrendersi torna disponibile.
    const giveUpBtn = document.getElementById('btn-grid-giveup');
    giveUpBtn.classList.remove('hidden');
    giveUpBtn.disabled = false;
    giveUpBtn.textContent = 'Mi arrendo';
    document.getElementById('grid-giveup-status').classList.add('hidden');

    // Rientro durante una griglia: le caselle già indovinate prima della disconnessione
    // tornano al loro posto, non si ricomincia da zero.
    if (data.resumed && Array.isArray(data.yourFilled)) {
      data.yourFilled.forEach(([cellIndex, name]) => {
        const cell = document.getElementById('grid-cell-' + cellIndex);
        if (!cell) return;
        cell.textContent = name;
        cell.classList.add('filled');
        gridFilled.add(cellIndex);
      });
      document.getElementById('grid-status').textContent = `${gridFilled.size}/4 caselle completate`;
      if (data.yourGaveUp) {
        gridLive = false;
        giveUpBtn.disabled = true;
        giveUpBtn.textContent = 'Ti sei arreso';
      }
    }

    renderBrainfightScores(data.scores);
    startTimer(data.timeLimitMs);
  });

  socket.on('grid:end', (data) => {
    gridLive = false;
    stopTimer();
    closeGridInput();
    document.getElementById('btn-grid-giveup').classList.add('hidden');
    document.getElementById('grid-giveup-status').classList.add('hidden');
    renderBrainfightScores(data.scores);

    // La griglia resta a schermo: nelle caselle che nessuno ha completato compare una risposta
    // che sarebbe stata valida, così si scopre com'era. Sono in stile diverso dalle proprie,
    // per non confonderle con quelle indovinate.
    (data.solutions || []).forEach((names, i) => {
      const cell = document.getElementById('grid-cell-' + i);
      if (!cell || gridFilled.has(i)) return;
      cell.textContent = names && names.length ? names[0] : '—';
      cell.classList.add('revealed');
    });

    const label = document.getElementById('question-text');
    if (!data.winners || data.winners.length === 0) {
      label.textContent = 'Nessuna casella completata: il punto non lo prende nessuno';
    } else if (data.winners.length === 1) {
      label.textContent = `${data.winners[0].nickname} vince il punto con ${data.best}/4`;
    } else {
      const names = data.winners.map((w) => w.nickname).join(' e ');
      label.textContent = `Parità a ${data.best}/4: il punto va a ${names}`;
    }

    document.getElementById('grid-status').textContent = (data.results || [])
      .map((r) => `${r.nickname} ${r.filled}/4${r.gaveUp ? ' (arreso)' : ''}`)
      .join(' · ');

    showReadyPanel();
  });

  // ---- Resa sulla griglia -----------------------------------------------
  // Chi ha esaurito le idee non deve restare a fissare il timer, né far aspettare gli altri:
  // si arrende, tiene le caselle già completate, e se lo fanno tutti si passa oltre subito.
  document.getElementById('btn-grid-giveup').addEventListener('click', () => {
    const btn = document.getElementById('btn-grid-giveup');
    if (btn.disabled) return;
    if (gridFilled.size < 4 && !confirm('Sicuro? Tieni le caselle già completate, ma non potrai aggiungerne altre.')) return;
    btn.disabled = true;
    btn.textContent = 'Ti sei arreso';
    gridLive = false;
    closeGridInput();
    socket.emit('grid:giveUp', {}, (res) => {
      if (res && res.error) {
        btn.disabled = false;
        btn.textContent = 'Mi arrendo';
        toast(res.error);
      }
    });
  });

  socket.on('grid:gaveUp', (data) => {
    const el = document.getElementById('grid-giveup-status');
    el.classList.remove('hidden');
    el.textContent = `${data.nickname} si è arreso — ${data.gaveUp}/${data.total} fuori`;
  });

  // ---- Calcolatrice della fase brainfighting ----------------------------
  // Valutatore sicuro (niente eval): tokenizza e applica shunting-yard.
  function safeEvaluate(expr) {
    const tokens = expr.match(/\d+\.?\d*|[+\-*/()]/g);
    if (!tokens) return null;
    const prec = { '+': 1, '-': 1, '*': 2, '/': 2 };
    const output = [];
    const ops = [];
    for (const t of tokens) {
      if (/^\d/.test(t)) {
        output.push(parseFloat(t));
      } else if (t === '(') {
        ops.push(t);
      } else if (t === ')') {
        while (ops.length && ops[ops.length - 1] !== '(') output.push(ops.pop());
        if (!ops.length) return null;
        ops.pop();
      } else {
        while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[t]) {
          output.push(ops.pop());
        }
        ops.push(t);
      }
    }
    while (ops.length) {
      const op = ops.pop();
      if (op === '(') return null;
      output.push(op);
    }
    const stack = [];
    for (const tok of output) {
      if (typeof tok === 'number') {
        stack.push(tok);
      } else {
        const b = stack.pop();
        const a = stack.pop();
        if (a === undefined || b === undefined) return null;
        if (tok === '+') stack.push(a + b);
        else if (tok === '-') stack.push(a - b);
        else if (tok === '*') stack.push(a * b);
        else if (tok === '/') { if (b === 0) return null; stack.push(a / b); }
      }
    }
    if (stack.length !== 1 || !isFinite(stack[0])) return null;
    return Math.round(stack[0] * 1e6) / 1e6;
  }

  let calcExpr = '';
  function updateCalcDisplay() {
    document.getElementById('calc-display').textContent = calcExpr || '0';
  }
  document.querySelectorAll('.calc-key').forEach((key) => {
    key.addEventListener('click', () => {
      const v = key.dataset.calc;
      if (v === 'C') calcExpr = '';
      else if (v === '←') calcExpr = calcExpr.slice(0, -1);
      else if (v === '=') {
        const result = safeEvaluate(calcExpr);
        calcExpr = result === null ? '' : String(result);
      } else {
        calcExpr += v;
      }
      updateCalcDisplay();
    });
  });

  document.getElementById('btn-buzz').addEventListener('click', () => {
    const btn = document.getElementById('btn-buzz');
    if (btn.disabled) return;
    btn.disabled = true;
    document.getElementById('buzz-status').textContent = 'Prenotazione inviata...';
    socket.emit('game:buzz');
  });

  function renderBrainfightScores(scores) {
    const el = document.getElementById('brainfight-scores');
    el.classList.remove('hidden');
    el.innerHTML = '';
    scores.forEach((p) => {
      playersById.set(p.id, p.nickname);
      const div = document.createElement('div');
      div.className = 'bf-score' + (p.id === myId ? ' me' : '');
      // Un pallino per ogni punto del traguardo scelto per la stanza (prima erano sempre tre,
      // anche con il traguardo a 5 o a 7).
      const target = Math.max(bfWinningScore, p.score);
      const dots = Array.from({ length: target }, (_, k) => `<i class="${k < p.score ? 'on' : ''}"></i>`).join('');
      div.innerHTML = `<span class="bf-name">${escapeHtml(p.nickname)}</span><span class="bf-dots">${dots}</span>`;
      el.appendChild(div);
    });
  }

  socket.on('brainfight:start', (data) => {
    inBrainfight = true;
    bfWinningScore = data.winningScore || 3;
    const traguardo = data.winningScore || 3;
    if (!data.resumed) toast(`Fase finale: brainfighting! Vince chi arriva a ${traguardo} ${traguardo === 1 ? 'punto' : 'punti'}.`);
    renderBrainfightScores(data.participants.map((p) => ({ id: p.id, nickname: p.nickname, score: 0 })));
  });

  socket.on('brainfight:waitBuzz', (data) => {
    showScreen('screen-game');
    hideResultPause();
    document.getElementById('grid-wrap').classList.add('hidden');
    document.getElementById('impostor-wrap').classList.add('hidden');
    answered = false;
    bfCanAnswer = false;
    document.getElementById('game-phase-label').textContent = 'Brainfighting';
    document.getElementById('game-progress').textContent = `${data.optionsRemaining} opzioni possibili`;
    document.getElementById('game-category').textContent = `${data.category} · ${data.difficulty}`;
    document.getElementById('question-text').textContent = data.text;
    document.getElementById('spectator-banner').classList.add('hidden');
    document.getElementById('mini-scoreboard').classList.add('hidden');
    document.getElementById('elimination-chips').classList.add('hidden');

    const iCanBuzz = data.eligibleIds.includes(myId);
    const buzzWrap = document.getElementById('buzz-wrap');
    buzzWrap.classList.remove('hidden');
    document.querySelector('.answers-grid').style.display = 'none';
    hidePass();
    const btnBuzz = document.getElementById('btn-buzz');
    btnBuzz.disabled = !iCanBuzz;
    document.getElementById('buzz-status').textContent = iCanBuzz
      ? 'Premi per prenotarti a rispondere'
      : 'Non puoi prenotarti su questo problema: hai già sbagliato qui.';
    const passed = Boolean(data.yourPass) || (data.passedIds || []).includes(myId);
    if (passed) {
      btnBuzz.disabled = true;
      document.getElementById('buzz-status').textContent = PASSED_HERE;
    }
    if (iCanBuzz || passed) offerPass('', passed); else hidePass();

    // La calcolatrice compare solo nei problemi che richiedono calcoli.
    const calcWrap = document.getElementById('calc-wrap');
    calcWrap.classList.toggle('hidden', !data.needsCalculator);
    if (data.needsCalculator) { calcExpr = ''; updateCalcDisplay(); }

    renderBrainfightScores(data.scores);
    startTimer(data.timeLimitMs);
  });

  socket.on('brainfight:buzzed', (data) => {
    stopTimer();
    hidePass();
    document.getElementById('buzz-wrap').classList.add('hidden');
    const grid = document.querySelector('.answers-grid');
    grid.style.display = '';
    bfCanAnswer = data.playerId === myId;
    answered = false;

    const buttons = document.querySelectorAll('.answer-btn');
    buttons.forEach((btn, i) => {
      const label = btn.querySelector('.answer-label-text');
      if (i < data.answers.length) {
        label.textContent = data.answers[i];
        btn.style.display = '';
      } else {
        btn.style.display = 'none';
      }
      btn.classList.remove('correct', 'wrong-pick', 'selected', 'fume');
      btn.disabled = !bfCanAnswer;
      btn.classList.toggle('waiting', bfCanAnswer);
      if (!bfCanAnswer) btn.classList.add('fume');
    });

    document.getElementById('game-progress').textContent = bfCanAnswer
      ? 'Tocca a te: scegli, hai pochi secondi!'
      : `${data.nickname} si è prenotato/a...`;

    // Countdown breve: dopo il buzz si hanno solo pochi secondi per rispondere.
    const left = data.resumed ? data.timeLimitMs : data.answerTimeMs;
    if (left) startTimer(left);
  });

  // Nessuno l'ha presa: si vede solo la risposta giusta.
  socket.on('brainfight:skipped', (data) => {
    stopTimer();
    hidePass();
    document.getElementById('buzz-wrap').classList.add('hidden');
    document.querySelector('.answers-grid').style.display = '';
    document.getElementById('game-progress').textContent = 'La risposta era';
    document.querySelectorAll('.answer-btn').forEach((btn, i) => {
      btn.style.display = i ? 'none' : '';
      btn.disabled = true;
      btn.classList.remove('wrong-pick', 'selected', 'fume', 'waiting');
      btn.classList.toggle('correct', !i);
      if (!i) btn.querySelector('.answer-label-text').textContent = data.correctText;
    });
    renderBrainfightScores(data.scores);
    showReadyPanel();
  });

  socket.on('brainfight:result', (data) => {
    stopTimer();
    const buttons = document.querySelectorAll('.answer-btn');
    buttons.forEach((btn) => {
      const text = btn.querySelector('.answer-label-text').textContent;
      btn.classList.remove('fume');
      btn.disabled = true;
      if (data.correct && text === data.correctText) btn.classList.add('correct');
      if (!data.correct && text === data.pickedText) btn.classList.add('wrong-pick');
    });
    renderBrainfightScores(data.scores);

    // Il presentatore commenta; dopo la sua battuta arriverà un nuovo brainfight:waitBuzz
    // (stesso problema con un'opzione in meno, o uno nuovo) oppure game:final se c'è un vincitore.
    showReadyPanel();
  });

  function renderMiniScoreboard(scoreboard, deltas) {
    scoreboard.forEach((p) => playersById.set(p.id, p.nickname));
    const el = document.getElementById('mini-scoreboard');

    // FLIP: cattura la posizione attuale di ogni riga prima di ridisegnare, per poter animare
    // lo spostamento verso la nuova posizione (sorpassi in classifica).
    const firstRects = new Map();
    el.querySelectorAll('.row').forEach((row) => {
      firstRects.set(row.dataset.playerId, row.getBoundingClientRect());
    });
    const oldOrder = lastScoreboardOrder;

    el.innerHTML = '';
    scoreboard.forEach((p, i) => {
      const oldRank = oldOrder.indexOf(p.id);
      const row = document.createElement('div');
      row.dataset.playerId = p.id;
      let arrow = '';
      let moveClass = '';
      if (oldRank !== -1 && oldRank !== i) {
        if (oldRank > i) {
          arrow = '<span class="rank-arrow rank-up">▲</span>';
          moveClass = ' rank-improved';
        } else {
          arrow = '<span class="rank-arrow rank-down">▼</span>';
          moveClass = ' rank-worsened';
        }
      }
      row.className = 'row' + (p.id === myId ? ' me' : '') + moveClass;
      // Punti guadagnati (o persi) proprio in questa domanda, così si vede subito il perché
      // del movimento in classifica invece del solo totale.
      let deltaHtml = '';
      if (deltas && Object.prototype.hasOwnProperty.call(deltas, p.id)) {
        const d = deltas[p.id];
        const txt = d > 0 ? `+${pts(d)}` : pts(d);
        deltaHtml = `<span class="pts-delta${d === 0 ? ' zero' : d < 0 ? ' down' : ''}">${txt}</span>`;
      }
      const stato = p.eliminated ? '<span class="sb-tag">fuori</span>' : (p.leftMatch ? '<span class="sb-tag">uscito</span>' : '');
      row.innerHTML = `<span class="sb-rank">${i + 1}</span><span class="sb-name">${arrow}${escapeHtml(p.nickname)}${stato}</span><span class="sb-pts">${pts(p.score)}${deltaHtml}</span>`;
      el.appendChild(row);
    });

    // FLIP: applica la vecchia posizione e la anima verso quella nuova (appena calcolata).
    el.querySelectorAll('.row').forEach((row) => {
      const first = firstRects.get(row.dataset.playerId);
      if (!first) return;
      const last = row.getBoundingClientRect();
      const deltaY = first.top - last.top;
      if (deltaY) {
        row.style.transition = 'none';
        row.style.transform = `translateY(${deltaY}px)`;
        requestAnimationFrame(() => {
          row.style.transition = 'transform 0.5s ease';
          row.style.transform = '';
        });
      }
    });

    lastScoreboardOrder = scoreboard.map((p) => p.id);
  }

  socket.on('game:questionResult', (data) => {
    stopTimer();
    hidePass();
    const buttons = document.querySelectorAll('.answer-btn');
    buttons.forEach((btn) => btn.classList.remove('waiting'));
    buttons.forEach((btn, i) => {
      if (i === data.correctIndex) btn.classList.add('correct');
    });
    const mine = data.results.find((r) => r.id === myId);
    if (mine && mine.answerIndex !== null && mine.answerIndex !== data.correctIndex) {
      buttons[mine.answerIndex].classList.add('wrong-pick');
    }
    // Punti guadagnati da ciascuno in QUESTA domanda, per mostrarli accanto al totale.
    const deltas = {};
    (data.results || []).forEach((r) => { deltas[r.id] = r.points; });
    if (data.scoreboard) renderMiniScoreboard(data.scoreboard, deltas);

    showReadyPanel();
  });

  document.getElementById('btn-ready').addEventListener('click', () => {
    if (iAmReady) return;
    iAmReady = true;
    socket.emit('game:ready');
    const btn = document.getElementById('btn-ready');
    btn.disabled = true;
    btn.textContent = 'In attesa degli altri...';
  });

  socket.on('game:readyStatus', (data) => {
    document.getElementById('ready-count').textContent = data.ready;
    document.getElementById('ready-total').textContent = data.total;
    // Senza nessuno da aspettare il conteggio "0/0" non dice niente: lo si nasconde.
    document.getElementById('ready-status').classList.toggle('hidden', !data.total);
    if (Array.isArray(data.requiredIds)) readyRequiredIds = data.requiredIds;
    applyReadyVisibility();
  });

  // ---- Menu di uscita: dalla partita (resti in sessione) o dalla sessione intera --------
  document.getElementById('btn-exit-toggle').addEventListener('click', () => {
    document.getElementById('exit-menu').classList.toggle('hidden');
  });
  document.getElementById('btn-exit-cancel').addEventListener('click', () => {
    document.getElementById('exit-menu').classList.add('hidden');
  });
  function leaveMatch() {
    document.getElementById('exit-menu').classList.add('hidden');
    socket.emit('match:leave', (res) => {
      if (res && res.error) return toast(res.error);
      showOutside(res.progress);
    });
  }
  document.getElementById('btn-leave-match').addEventListener('click', leaveMatch);

  // ---- Partita ferma ------------------------------------------------------
  // Dentro è rimasto un solo giocatore in gara e gli altri sono usciti: tutto si ferma finché uno
  // rientra, escono tutti, o chi è rimasto decide di continuare da solo.
  socket.on('match:paused', (data) => {
    if (iHaveLeftMatch) return;
    stopTimer();
    hush();
    const canGoOn = data.canGoOn.includes(myId);
    // Uscito e caduto non sono la stessa cosa: il primo l'ha voluto, il secondo sta cercando di tornare.
    const missing = [...data.out, ...data.lost];
    const one = missing.length === 1;
    const who = [];
    if (data.out.length) who.push(`${listNames(data.out)} ${data.out.length === 1 ? 'è uscito' : 'sono usciti'} dalla partita.`);
    if (data.lost.length) who.push(data.lost.length === 1 ? `${data.lost[0]} si è disconnesso: può rientrare con lo stesso nome.` : `${listNames(data.lost)} si sono disconnessi: possono rientrare con lo stesso nome.`);
    if (!who.length) who.push('Gli altri sono usciti dalla partita.');
    document.getElementById('pause-text').textContent = `${who.join(' ')} Se esci anche tu potete riprendere più tardi, o cambiare gioco tenendo i punti della serata.`;
    const goOn = document.getElementById('btn-pause-goon');
    goOn.classList.toggle('hidden', !canGoOn);
    goOn.textContent = one ? `Continua senza ${missing[0]}` : 'Continua senza di loro';
    document.getElementById('pause-panel').classList.remove('hidden');
  });
  function hidePausePanel() {
    document.getElementById('pause-panel').classList.add('hidden');
  }
  document.getElementById('btn-pause-leave').addEventListener('click', leaveMatch);
  document.getElementById('btn-pause-goon').addEventListener('click', () => {
    socket.emit('match:goOn', (res) => { if (res && res.error) toast(res.error); });
  });

  // Uscita voluta dalla stanza: la sessione salvata va cancellata, altrimenti alla riapertura il
  // gioco proverebbe a rimetterci dentro una stanza che abbiamo scelto di lasciare. Si ricarica
  // solo dopo che il server l'ha saputo, o il posto resterebbe occupato da un fantasma.
  function leaveRoom() {
    clearSession();
    forgetTab();
    releaseSeat();
    const home = () => location.reload();
    socket.timeout(1500).emit('session:leave', home);
  }
  document.getElementById('btn-leave-session').addEventListener('click', () => {
    document.getElementById('exit-menu').classList.add('hidden');
    const comeTornare = room && room.visibility === 'public' ? 'da "Partite aperte"' : `con il codice ${currentRoomCode}`;
    if (!confirm(`Uscire dalla stanza? Potrai rientrare ${comeTornare}, usando lo stesso nome: ${myNickname}.`)) return;
    leaveRoom();
  });

  // ---- Fuori dalla partita ------------------------------------------------
  // Chi esce dalla partita passa in questa sala: vede a che punto è, chi è in gara e i punti, e
  // da qui rientra. Il server gli manda solo l'andamento, niente domande né parole segrete.
  function showOutside(progress) {
    iHaveLeftMatch = true;
    hidePausePanel();
    hideResultPause();
    stopTimer();
    hush();
    document.getElementById('host-bubble').classList.add('hidden');
    renderOutside(progress);
    showScreen('screen-outside');
  }

  function renderOutside(data) {
    lastProgress = data;
    document.getElementById('outside-plate').innerHTML = modePlate(data.mode);
    document.getElementById('outside-match').textContent = `Partita ${data.matchNumber || 1}`;
    document.getElementById('outside-phase').textContent = data.phase;
    document.getElementById('outside-where').textContent = data.where;

    const list = document.getElementById('outside-players');
    list.innerHTML = '';
    data.players.forEach((p) => {
      const li = document.createElement('li');
      const mine = p.id === myId;
      li.className = (mine ? 'me' : '') + (p.canPlay && p.status !== 'andato via' ? '' : ' out');
      const status = mine ? 'tu' : p.status;
      li.innerHTML = `<span class="pl-name">${escapeHtml(p.nickname)} <span class="pl-status">${status}</span></span><span class="sb-pts">${pts(p.points)}</span>`;
      list.appendChild(li);
    });

    const me = data.players.find((p) => p.id === myId);
    const canPlay = Boolean(me && me.canPlay);
    const show = (id, on) => document.getElementById(id).classList.toggle('hidden', !on);
    const note = document.getElementById('outside-note');
    const hint = document.getElementById('outside-hint');
    document.getElementById('btn-return-match').textContent = canPlay ? 'Rientra in partita' : 'Torna a guardare';

    // Usciti tutti: la partita è ferma, e chi conduce sceglie se riprenderla o cambiare gioco.
    const everyoneOut = data.paused === 'tutti';
    document.getElementById('outside-title').textContent = everyoneOut ? 'Partita in pausa' : 'Fuori dalla partita';
    show('btn-return-match', !everyoneOut);
    show('btn-resume-match', everyoneOut && isHost);
    show('btn-change-pause', everyoneOut && isHost);
    if (everyoneOut) {
      const starter = room && room.players.find((p) => p.isHost);
      note.textContent = isHost
        ? 'Siete usciti tutti. Riprendendo si riparte da dove eravate.'
        : `Siete usciti tutti. Ora ${starter ? starter.nickname : 'chi ha creato la stanza'} sceglie: riprendere la partita o cambiare gioco.`;
      hint.textContent = isHost ? 'Cambiando gioco questa partita si chiude senza punti serata. Quelli già presi restano.' : '';
      return;
    }
    const inside = data.inside || [];
    if (data.paused) note.textContent = inside.length === 1 ? `Partita ferma: dentro è rimasto solo ${inside[0]}.` : 'Partita ferma: chi era in gara è uscito.';
    else note.textContent = canPlay ? data.note : 'Sei stato eliminato: puoi guardare come va a finire.';
    hint.textContent = inside.length ? `Per cambiare gioco dovete uscire tutti: ${inside.length === 1 ? 'manca' : 'mancano'} ${listNames(inside)}.` : '';
  }

  function returnToMatch() {
    socket.emit('match:return', (res) => {
      if (res && res.error) return toast(res.error);
      iHaveLeftMatch = false; // la schermata la ridisegna game:resume, che arriva subito dopo
    });
  }
  document.getElementById('btn-return-match').addEventListener('click', returnToMatch);
  document.getElementById('btn-resume-match').addEventListener('click', () => {
    socket.emit('match:resume', (res) => { if (res && res.error) toast(res.error); });
  });

  socket.on('match:progress', (data) => {
    if (!iHaveLeftMatch) return;
    // Finita: si va alla classifica finale con tutti gli altri.
    if (data.finished) return returnToMatch();
    renderOutside(data);
  });

  // ---- Fine fase 1 -----------------------------------------------------
  socket.on('phase1:end', (data) => {
    hideResultPause();
    showScreen('screen-phase1end');
    const list = document.getElementById('phase1-standings');
    list.innerHTML = '';
    data.standings.forEach((p) => {
      playersById.set(p.id, p.nickname);
      const li = document.createElement('li');
      const qualified = data.qualifiers.includes(p.id);
      li.className = qualified ? 'qualified' : 'out';
      li.innerHTML = `<span>${escapeHtml(p.nickname)}</span><span class="p1-pts"><b>${pts(p.score)} pt, ${qualified ? 'passa' : 'fuori'}</b>${p.bonus ? `<small>+${p.bonus} serata</small>` : ''}</span>`;
      list.appendChild(li);
    });
  });

  // ---- Fase a eliminazione (ad oltranza) --------------------------------
  socket.on('elimination:start', (data) => {
    hideResultPause();
    eliminationRoster = new Map();
    (data.qualifiers || []).forEach((q) => eliminationRoster.set(q.id, { nickname: q.nickname, out: Boolean(q.out) }));
    const list = document.getElementById('elimination-qualifiers');
    list.innerHTML = '';
    eliminationRoster.forEach((p) => {
      const li = document.createElement('li');
      li.textContent = p.nickname;
      list.appendChild(li);
    });
    showScreen('screen-elimination-intro');
  });

  socket.on('elimination:status', (data) => {
    const eliminatedIds = new Set((data.eliminatedNow || []).map((p) => p.id));
    const backIds = new Set((data.back || []).map((p) => p.id)); // usciti per la pausa, di nuovo in gara
    eliminationRoster.forEach((p, id) => {
      if (eliminatedIds.has(id)) p.out = true;
      if (backIds.has(id)) p.out = false;
    });
    renderEliminationChips(eliminatedIds);
  });

  function renderEliminationChips(justEliminatedIds) {
    justEliminatedIds = justEliminatedIds || new Set();
    const el = document.getElementById('elimination-chips');
    el.innerHTML = '';
    eliminationRoster.forEach((p, id) => {
      const span = document.createElement('span');
      span.className = 'elim-chip' + (p.out ? ' out' : '') + (justEliminatedIds.has(id) ? ' out-now' : '');
      span.textContent = p.nickname;
      el.appendChild(span);
    });
  }

  // ---- Finale -----------------------------------------------------------
  // Il podio segue il piazzamento, non la riga: due primi stanno alla stessa altezza. Se con i pari
  // merito non ci si sta più, si lascia fuori il gradino più basso; se sono in troppi già al
  // primo posto il podio sparisce, e parlano il titolo e la classifica.
  function renderPodium(standings) {
    const el = document.getElementById('podium');
    el.innerHTML = '';
    let onStage = standings.filter((p) => p.placement <= 3 && p.sessionPointsAwarded > 0);
    while (onStage.length > 5 && onStage[onStage.length - 1].placement > 1) {
      const lowest = onStage[onStage.length - 1].placement;
      onStage = onStage.filter((p) => p.placement !== lowest);
    }
    el.classList.toggle('hidden', !onStage.length || onStage.length > 5);
    if (onStage.length > 5) return;
    const sides = [1, 3, 0, 4]; // i primi al centro, gli altri ai lati: sinistra, destra, poi più fuori
    onStage.forEach((p) => {
      const div = document.createElement('div');
      div.className = `step step-${p.placement}`;
      div.style.order = p.placement === 1 ? 2 : sides.shift();
      div.innerHTML = `<span class="name">${escapeHtml(p.nickname)}</span><span class="block"><span class="place">${p.placement}</span></span>`;
      el.appendChild(div);
    });
  }

  // "Vince Ada", "Vincono Ada e Bruno"; in tanti, il numero dice più dell'elenco.
  function winnersTitle(names) {
    if (!names || !names.length) return 'Nessun vincitore';
    if (names.length === 1) return `Vince ${names[0]}`;
    if (names.length > 3) return `Pareggio in ${names.length}`;
    return `Vincono ${listNames(names)}`;
  }

  socket.on('game:final', (data) => {
    hideResultPause();
    hidePausePanel();
    inBrainfight = false;
    bfCanAnswer = false;
    document.getElementById('buzz-wrap').classList.add('hidden');
    document.getElementById('brainfight-scores').classList.add('hidden');
    document.getElementById('grid-wrap').classList.add('hidden');
    document.getElementById('impostor-wrap').classList.add('hidden');
    document.getElementById('telepatia-wrap').classList.add('hidden');
    document.querySelector('.answers-grid').style.display = '';
    showScreen('screen-final');
    leaveTaboo();
    leaveDuel();
    document.getElementById('final-winner').textContent = data.title || winnersTitle(data.championNames);
    document.getElementById('final-note').textContent = data.note || '';

    renderPodium(data.standings);

    const list = document.getElementById('final-standings');
    list.innerHTML = '';
    data.standings.forEach((p) => {
      const li = document.createElement('li');
      if (p.placement === 1) li.className = 'top';
      const bonus = p.sessionPointsAwarded ? `<span class="sb-bonus">+${p.sessionPointsAwarded} serata</span>` : '';
      li.innerHTML = `<span class="sb-rank">${p.placement || '–'}</span><span class="sb-name">${escapeHtml(p.nickname)}${p.team ? `<span class="sb-team">${p.team}</span>` : ''}${bonus}</span><span class="sb-pts">${pts(p.score)}</span>`;
      list.appendChild(li);
    });

    renderSessionBoard('session-standings', data.sessionBoard || []);

    // Statistiche della serata: i "premi" calcolati sull'intera sessione.
    const awardsWrap = document.getElementById('session-awards-wrap');
    const awardsEl = document.getElementById('session-awards');
    const awards = data.sessionAwards || [];
    awardsEl.innerHTML = '';
    if (awards.length === 0) {
      awardsWrap.classList.add('hidden');
    } else {
      awardsWrap.classList.remove('hidden');
      awards.forEach((a) => {
        const card = document.createElement('div');
        card.className = 'stat-card';
        card.innerHTML = `<div class="stat-title">${a.title}</div><div class="stat-value">${escapeHtml(a.nickname)}</div><div class="stat-detail">${a.detail}</div>`;
        awardsEl.appendChild(card);
      });
    }

    // Rientrando a partita finita si ritrova la classifica, non un'altra festa.
    if (!data.resumed) spawnConfetti(120);
  });

  document.getElementById('btn-play-again').addEventListener('click', () => {
    socket.emit('match:next', (res) => {
      if (res && res.error) toast(res.error);
    });
  });
  document.getElementById('btn-exit-session').addEventListener('click', leaveRoom);

  socket.on('error', (data) => toast(data.message || 'Errore'));

  // Ricostruisce la schermata di gioco per chi rientra. Gli eventi veri (domanda, pausa,
  // griglia, buzz, classifica) arrivano subito dopo dal server e li gestiscono gli handler
  // normali: qui ci limitiamo a portare il giocatore sullo schermo giusto e a ripulire lo
  // stato locale rimasto dalla sessione precedente.
  socket.on('game:resume', (data) => {
    hidePausePanel();
    showScreen('screen-game');
    enterRoom();
    answered = false;
    iAmReady = false;
    inBrainfight = false;
    bfCanAnswer = false;
    iHaveLeftMatch = Boolean(data.leftMatch);
    lastScoreboardOrder = [];
    document.getElementById('game-match-label').textContent = `Partita ${data.matchNumber || 1}`;
  });

  // Porta sulla schermata giusta chi è appena rientrato. In partita la disegna il server (vedi
  // game:resume), qui restano la sala d'attesa e quella di chi era uscito dalla partita.
  function showWhereIAm(res) {
    if (changingFrom && document.body.dataset.screen === 'screen-create') return; // sta scegliendo il prossimo gioco
    if (res.state === 'lobby') openLobby();
    else if (res.you.leftMatch && res.progress) showOutside(res.progress);
  }

  // Tenta il rientro con i dati salvati nel browser. Vale sia dopo una caduta di rete (stessa
  // pagina) sia dopo aver chiuso e riaperto: in entrambi i casi il server ci ridà il posto.
  async function tryResumeSession({ silent = false } = {}) {
    const saved = loadSession();
    if (!saved) return;
    // La riserva del browser può solo riprendere un posto rimasto libero, mai crearne uno:
    // così una seconda scheda non diventa un doppione del giocatore della prima.
    const onlyIfFree = saved.source === 'browser';
    if (onlyIfFree && await seatIsOpenElsewhere(saved.token)) return;
    socket.emit('lobby:reconnect', { code: saved.code, nickname: saved.nickname, token: saved.token, onlyIfFree, seen: seenForServer() }, (res) => {
      if (res && res.ok) {
        myNickname = res.you.nickname;
        takeSeat(res);
        showWhereIAm(res);
        if (!res.you.leftMatch) toast(res.state === 'lobby' ? 'Sei di nuovo in sala d\'attesa' : 'Sei rientrato nella partita');
      } else {
        // Se il posto è occupato da un'altra scheda di questo browser, la riserva NON va
        // cancellata: serve ancora a quella scheda. Si resta semplicemente sulla schermata
        // iniziale, liberi di entrare con un altro nome.
        if (res && res.reason === 'seatTaken' && onlyIfFree) return;
        // La stanza non c'è più (o il nome non corrisponde): si riparte dalla schermata
        // iniziale invece di lasciare l'utente davanti a un gioco fermo.
        backToHome();
        clearSession();
        if (!silent) toast((res && res.error) || 'La partita precedente non è più attiva');
      }
    });
  }

  function backToHome() {
    releaseSeat();
    currentRoomCode = null;
    myToken = null;
    iHaveLeftMatch = false;
    room = null;
    lastProgress = null;
    changingFrom = null;
    clearGame();
    document.getElementById('host-bubble').classList.add('hidden');
    document.getElementById('exit-menu-wrap').classList.add('hidden');
    showScreen('screen-home');
  }

  socket.on('connect', () => {
    // Se abbiamo una sessione salvata e non siamo (più) seduti al tavolo, proviamo a rientrare.
    // Al primo caricamento della pagina è silenzioso: se la stanza non esiste più, l'utente non
    // deve vedere un errore per una partita di ieri sera.
    const firstConnect = !hasConnectedOnce;
    hasConnectedOnce = true;
    tryResumeSession({ silent: firstConnect });
  });

  socket.on('disconnect', () => {
    if (currentRoomCode && !document.hidden) toast('Connessione persa, sto provando a rientrare...');
  });

  // Lo stesso posto è stato aperto in un'altra scheda (tipico: "Duplica scheda"): qui si lascia,
  // senza contenderselo a vicenda.
  socket.on('session:replaced', () => {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (err) { /* niente */ }
    const name = myNickname;
    backToHome();
    toast(`${name} sta giocando da un'altra scheda`);
    setTimeout(() => socket.connect(), 300);
  });

  // La scheda torna in primo piano. Mentre era dietro alle altre il browser può averla
  // addormentata: si chiede subito al server se il posto c'è ancora e com'è messa la stanza. Se
  // non risponde, la connessione è morta anche se qui sembra aperta, e la si rifà.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !currentRoomCode) return;
    if (!socket.connected) { socket.connect(); return; }
    socket.timeout(2500).emit('lobby:sync', (err, res) => {
      if (err) { if (socket.io.engine) socket.io.engine.close(); return; }
      if (!res || !res.ok) return tryResumeSession();
      applyRoom(res.summary);
      if (res.you.leftMatch && res.progress && !res.progress.finished) renderOutside(res.progress);
    });
  });

  loadCategories();

  // ======================= DUELLO ==========================================
  // Uno stato solo (duel:state), diverso per ognuno. Le barre della vita restano le stesse per tutto
  // il duello, così si vedono scendere; il resto si ridisegna a ogni passaggio.
  //
  // I minigiochi girano qui, sul telefono: è lui a misurare i tempi, dal momento in cui la cosa
  // compare sul SUO schermo. Al server va solo il risultato.
  let duel = null; // ultimo stato arrivato
  let duelOrder = [0, 1, 2, 3]; // quale risposta sta su quale tasto (cambia col sabotaggio)
  let duelShownAt = null; // quando la domanda è comparsa, sull'orologio di questo telefono
  let duelSabotage = null; // quello acceso mentre si sceglie l'argomento
  let duelTimers = [];
  const dl = (id) => document.getElementById(`duel-${id}`);

  const SABOTAGE_INFO = {
    tempo: { name: 'Metà tempo', how: (chi) => `${chi} avrà metà del tempo.`, me: 'Sabotaggio: hai metà del tempo', them: (chi) => `${chi} ha metà del tempo` },
    mescola: { name: 'Risposte ballerine', how: (chi) => `A ${chi} le risposte cambieranno posto di continuo.`, me: 'Sabotaggio: le risposte non stanno ferme', them: (chi) => `A ${chi} le risposte non stanno ferme` },
    nascondi: { name: 'Risposta coperta', how: (chi) => `A ${chi} mancherà una risposta, giusta o sbagliata.`, me: 'Sabotaggio: una risposta è coperta', them: (chi) => `A ${chi} manca una risposta` },
  };
  const PRIZE_INFO = {
    scelta: { name: 'Scegli tra tre domande', how: 'La prossima la scegli tu: ne leggi tre, e quella che prendi vale per tutti e due.', them: 'La prossima la sceglie leggendone tre, e vale per tutti e due.' },
    doppio: { name: 'Colpo doppio', how: 'Il tuo prossimo colpo toglie il doppio.', them: 'Il suo prossimo colpo toglie il doppio.' },
    scudo: { name: 'Scudo', how: 'Para il prossimo colpo che prendi.', them: 'Para il prossimo colpo che prende.' },
    vita: { name: 'Più vita', how: 'Recuperi 25 di vita.', them: 'Recupera 25 di vita.' },
    sabotaggio: { name: 'Un sabotaggio in più', how: 'Lo usi quando scegli tu l\'argomento.', them: 'Lo usa quando sceglie l\'argomento.' },
  };
  const GAME_INFO = {
    riflessi: { name: 'Riflessi', how: 'Appena il pulsante diventa verde, premilo. Se lo premi prima hai perso.' },
    cronometro: { name: 'Cronometro cieco', how: 'Ferma il tempo a 7 secondi esatti. Dopo 2 secondi i numeri spariscono, e conti tu.' },
    sequenza: { name: 'Sequenza', how: 'Guarda i tasti che si accendono e ripetili nello stesso ordine. Se ci riuscite tutti e due, si allunga.' },
    colore: { name: 'Colore bugiardo', how: 'Leggi il nome di un colore, scritto però con un altro colore. Premi quello che vedi, non quello che leggi. Ogni errore costa un secondo.' },
  };
  const COLORS = [{ cls: 'yellow', name: 'Giallo' }, { cls: 'blue', name: 'Blu' }, { cls: 'orange', name: 'Arancione' }, { cls: 'green', name: 'Verde' }];
  const seconds = (ms) => (Math.round(ms / 10) / 100).toFixed(2).replace('.', ',');

  // Tutto ciò che è programmato su questo telefono: al passaggio dopo non deve restare niente.
  const later = (fn, ms) => { const t = setTimeout(fn, ms); duelTimers.push(() => clearTimeout(t)); };
  const every = (fn, ms) => { const t = setInterval(fn, ms); duelTimers.push(() => clearInterval(t)); return () => clearInterval(t); };
  const frame = (fn) => { const t = requestAnimationFrame(fn); duelTimers.push(() => cancelAnimationFrame(t)); };
  // L'istante vero del tocco, non quello in cui il codice se ne accorge.
  const touchTime = (e) => (e && e.timeStamp && Math.abs(e.timeStamp - performance.now()) < 1000 ? e.timeStamp : performance.now());
  // Si reagisce al dito che scende, non a quando si alza. Da tastiera vale anche Invio o la barra.
  function onPress(el, fn) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); fn(e); });
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); fn(e); } });
  }

  function stopDuelTimers() {
    duelTimers.forEach((stop) => stop());
    duelTimers = [];
  }
  function leaveDuel() {
    stopDuelTimers();
    duel = null;
    document.getElementById('screen-game').classList.remove('duel', 'untimed');
    ['bars', 'note', 'stage'].forEach((id) => { dl(id).classList.add('hidden'); dl(id).innerHTML = ''; });
    document.querySelectorAll('.answer-btn .pick-tag').forEach((t) => t.remove());
    document.getElementById('question-text').classList.remove('duel-clock', 'duel-ink', 'short');
    document.getElementById('question-text').style.color = '';
  }

  // Le due barre: io a sinistra. Chi guarda le vede nell'ordine in cui arrivano.
  function renderDuelBars({ sides, maxLife, round, outcome, phase, resumed }) {
    const box = dl('bars');
    const ordered = [...sides].sort((a, b) => Number(b.id === myId) - Number(a.id === myId));
    const key = ordered.map((s) => s.id).join();
    if (box.dataset.key !== key || !box.children.length) {
      box.dataset.key = key;
      const side = (s) => `<div class="duel-side${s.id === myId ? ' me' : ''}" data-side="${s.id}"><div class="ds-top"><span class="ds-name">${escapeHtml(s.nickname)}</span><span class="ds-life"></span></div><div class="ds-bar"><u></u><i></i></div><div class="ds-icons"></div><span class="ds-hit" aria-hidden="true"></span></div>`;
      box.innerHTML = `${side(ordered[0])}<div class="duel-round"><b></b><span>domanda</span></div>${side(ordered[1])}`;
    }
    box.querySelector('.duel-round b').textContent = round;
    for (const s of ordered) {
      const el = box.querySelector(`[data-side="${s.id}"]`);
      const pct = Math.max(0, Math.min(100, (s.life / maxLife) * 100));
      el.querySelector('.ds-life').textContent = s.life;
      el.querySelector('i').style.width = el.querySelector('u').style.width = `${pct}%`;
      el.classList.toggle('mid', pct <= 60 && pct > 30);
      el.classList.toggle('low', pct <= 30);
      const mark = (name, label, cls = '') => `<span class="${cls}" title="${label}">${icon(name)}</span>`;
      el.querySelector('.ds-icons').innerHTML = (s.shield ? mark('premio-scudo', 'Scudo', 'won') : '') + (s.double ? mark('premio-doppio', 'Colpo doppio', 'won') : '') + s.sabotages.map((x) => mark(`sab-${x}`, SABOTAGE_INFO[x].name)).join('');
      const hit = phase === 'hit' && outcome.hit && outcome.hit.on === s.id ? outcome.hit : null;
      el.classList.remove('hurt', 'saved', 'done');
      if (hit && !resumed) {
        void el.offsetWidth; // fa ripartire l'animazione
        el.classList.add(hit.blocked ? 'saved' : 'hurt');
        el.querySelector('.ds-hit').textContent = hit.blocked ? 'Parato' : outcome.ko ? 'K.O.' : `−${hit.amount}`;
        if (s.id === myId && !hit.blocked && navigator.vibrate) navigator.vibrate(120);
      }
    }
  }

  const duelName = (id) => (duel.sides.find((s) => s.id === id) || {}).nickname || '';
  const duelRival = () => duel.sides.find((s) => s.id !== myId).nickname;
  const inDuel = () => duel.sides.some((s) => s.id === myId);
  function duelNote(html, cls = '') {
    dl('note').innerHTML = html;
    dl('note').className = `duel-note ${cls}${html ? '' : ' hidden'}`;
  }
  const prizePlate = (prize, title = PRIZE_INFO[prize].name, how = PRIZE_INFO[prize].how) => `<div class="duel-prize">${icon(`premio-${prize}`)}<p><b>${title}</b><span>${how}</span></p></div>`;

  socket.on('duel:state', (data) => {
    const first = !duel;
    const samePhase = duel && duel.phase === data.phase && duel.round === data.round;
    stopDuelTimers();
    duel = data;
    showScreen('screen-game');
    hideResultPause();
    if (first) {
      leaveTaboo();
      ['buzz-wrap', 'grid-wrap', 'impostor-wrap', 'telepatia-wrap', 'elimination-chips', 'brainfight-scores', 'mini-scoreboard']
        .forEach((id) => document.getElementById(id).classList.add('hidden'));
      document.getElementById('screen-game').classList.add('duel');
      document.getElementById('game-phase-label').textContent = 'Duello';
    }
    ['bars', 'stage'].forEach((id) => dl(id).classList.remove('hidden'));
    document.getElementById('spectator-banner').classList.add('hidden');
    document.getElementById('game-category').textContent = data.question ? `${data.question.category} · ${data.question.difficulty}` : '';
    const title = document.getElementById('question-text');
    title.classList.remove('duel-clock', 'duel-ink');
    title.classList.toggle('short', data.phase !== 'question' && data.phase !== 'hit' && data.phase !== 'play');
    title.style.color = '';
    renderDuelBars(data);
    const asking = data.phase === 'question' || data.phase === 'hit';
    document.querySelector('.answers-grid').style.display = asking ? '' : 'none';
    if (!asking) { hidePass(); document.querySelectorAll('.answer-btn .pick-tag').forEach((t) => t.remove()); }
    dl('stage').innerHTML = '';
    duelNote(inDuel() ? '' : 'Stavolta guardi: chi vince resta, e lo sfida un altro.');
    if (data.timeLimitMs) startTimer(data.timeLimitMs); else stopTimer();
    document.getElementById('screen-game').classList.toggle('untimed', !data.timeLimitMs);
    ({ pick: showDuelPick, question: showDuelQuestion, hit: showDuelHit, brief: showDuelBrief, play: showDuelPlay, again: showDuelAgain, prize: showDuelPrize })[data.phase](data, title);
    if (!samePhase && !data.resumed) window.scrollTo(0, 0);
  });

  // ---- L'argomento, o le tre domande in premio -----------------------------------
  function showDuelPick(data, title) {
    const mine = data.pickerId === myId;
    const who = duelName(data.pickerId);
    const stage = dl('stage');
    duelSabotage = null;
    if (!mine) {
      title.textContent = data.pickKind === 'questions' ? `${who} sta leggendo tre domande` : `${who} sceglie l'argomento`;
      duelNote(data.pickKind === 'questions' ? 'Ne prenderà una, e risponderete tutti e due.' : inDuel() ? 'Spera che non sia il tuo peggiore.' : 'Stavolta guardi: chi vince resta, e lo sfida un altro.');
    } else {
      title.textContent = data.pickKind === 'questions' ? 'Scegli quella che sai' : 'Scegli l\'argomento';
      if (data.pickKind === 'topics') duelNote(`Rispondete tutti e due: prendi quello che ${escapeHtml(duelRival())} non sa.`);
    }
    if (mine) {
      const have = data.sides.find((s) => s.id === myId).sabotages;
      const kinds = Object.keys(SABOTAGE_INFO).filter((k) => have.includes(k));
      if (kinds.length) {
        const wrap = document.createElement('div');
        wrap.className = `duel-sabotage${data.options ? ' slim' : ''}`; // con tre domande da leggere lo spazio serve a loro
        const idle = data.options ? '' : 'Facoltativo. Ognuno si usa una volta sola.';
        wrap.innerHTML = `<h3>Vuoi sabotare ${escapeHtml(duelRival())}?</h3><div class="ds-row">${kinds.map((k) => { const n = have.filter((x) => x === k).length; return `<button class="seg-btn" data-sab="${k}" aria-pressed="false">${icon(`sab-${k}`)}<span>${SABOTAGE_INFO[k].name}${n > 1 ? ` (${n})` : ''}</span></button>`; }).join('')}</div><p class="ds-how">${idle}</p>`;
        wrap.querySelectorAll('[data-sab]').forEach((btn) => btn.addEventListener('click', () => {
          duelSabotage = duelSabotage === btn.dataset.sab ? null : btn.dataset.sab;
          wrap.querySelectorAll('[data-sab]').forEach((b) => { const on = b.dataset.sab === duelSabotage; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
          wrap.querySelector('.ds-how').textContent = duelSabotage ? `${SABOTAGE_INFO[duelSabotage].how(duelRival())} Adesso scegli ${data.options ? 'la domanda' : 'l\'argomento'}.` : idle;
        }));
        stage.appendChild(wrap);
      }
    }
    const list = data.options || data.topics || [];
    const board = document.createElement('div');
    board.className = data.options ? 'duel-options' : 'duel-topics';
    list.forEach((item, i) => {
      const btn = document.createElement('button');
      btn.className = `duel-key key-${COLORS[i].cls}`;
      btn.disabled = !mine;
      btn.innerHTML = data.options ? `<b>${escapeHtml(item.text)}</b><span>${escapeHtml(item.category)}, ${escapeHtml(item.difficulty)}</span>` : `${topicIcon(item)}<b>${escapeHtml(item)}</b>`;
      btn.addEventListener('click', () => {
        board.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        btn.classList.add('selected');
        socket.emit('duel:pick', { choice: i, sabotage: duelSabotage }, (res) => {
          if (res && res.error) { toast(res.error); board.querySelectorAll('button').forEach((b) => { b.disabled = false; }); btn.classList.remove('selected'); }
        });
      });
      board.appendChild(btn);
    });
    stage.appendChild(board);
  }

  // ---- La domanda, uguale per tutti e due ----------------------------------------------
  function paintDuelAnswers(answers) {
    document.querySelectorAll('.answer-btn').forEach((btn, i) => {
      const text = answers[duelOrder[i]];
      btn.querySelector('.answer-label-text').textContent = text === null ? 'Coperta' : text;
      btn.classList.toggle('covered', text === null);
    });
  }

  function showDuelQuestion(data, title) {
    const buttons = document.querySelectorAll('.answer-btn');
    const onMe = data.sabotage && data.sabotage.on === myId;
    const done = data.yourAnswer !== null || data.yourPass;
    const playing = inDuel() && !done && !data.frozen;
    title.textContent = data.question.text;
    answered = !playing;
    duelOrder = [0, 1, 2, 3];
    document.querySelectorAll('.answer-btn .pick-tag').forEach((t) => t.remove());
    buttons.forEach((btn, i) => {
      btn.style.display = '';
      btn.classList.remove('correct', 'wrong-pick', 'fume');
      btn.classList.toggle('selected', data.yourAnswer === i);
      btn.classList.toggle('waiting', playing);
      btn.disabled = !playing;
    });
    paintDuelAnswers(data.question.answers);
    if (playing) offerPass(); else if (data.yourPass) offerPass('', true); else hidePass();
    if (data.sabotage) {
      const info = SABOTAGE_INFO[data.sabotage.type];
      duelNote(`${icon(`sab-${data.sabotage.type}`)}${onMe ? info.me : escapeHtml(info.them(duelName(data.sabotage.on)))}`, onMe ? 'bad' : '');
    }
    if (onMe && data.sabotage.type === 'tempo') {
      const left = data.timeLimitMs - data.fullMs / 2;
      if (left > 0) {
        startTimer(left);
        later(() => { if (!answered) { closeDuelAnswers(); duelNote('Tempo finito: il resto se lo tiene l\'altro.', 'bad'); } }, left);
      } else closeDuelAnswers();
    }
    if (onMe && data.sabotage.type === 'mescola' && playing) {
      const stop = every(() => {
        if (answered) return stop();
        const before = duelOrder.join();
        do { duelOrder.sort(() => Math.random() - 0.5); } while (duelOrder.join() === before);
        paintDuelAnswers(data.question.answers);
        buttons.forEach((b) => { b.classList.remove('jump'); void b.offsetWidth; b.classList.add('jump'); });
        return null;
      }, 1700);
    }
    // Il cronometro parte quando la domanda si vede davvero. Rientrando a metà, conta il server.
    duelShownAt = null;
    if (!data.resumed) frame(() => frame(() => { duelShownAt = performance.now(); }));
    duelWaiting(data.answeredIds);
  }

  function closeDuelAnswers() {
    answered = true;
    document.querySelectorAll('.answer-btn').forEach((b) => { b.disabled = true; b.classList.remove('waiting', 'jump'); });
    hidePass();
  }

  function duelAnswer(position) {
    const ms = duelShownAt === null ? null : performance.now() - duelShownAt;
    const answerIndex = position === null ? null : duelOrder[position];
    closeDuelAnswers();
    if (position === null) offerPass('', true);
    else document.querySelectorAll('.answer-btn')[position].classList.add('selected');
    socket.emit('duel:answer', { answerIndex, ms }, (res) => { if (res && res.error) toast(res.error); });
  }

  // Chi ha già risposto, capito o finito.
  function duelWaiting(ids = []) {
    if (!duel) return;
    const rival = duel.sides.find((s) => s.id !== myId);
    const me = ids.includes(myId);
    const them = ids.includes(rival.id);
    dl('bars').querySelectorAll('.duel-side').forEach((el) => el.classList.toggle('done', ids.includes(el.dataset.side)));
    if (duel.phase === 'question') {
      passNote(!inDuel() ? '' : them && !me ? `${rival.nickname} ha già risposto` : me && !them ? `Si aspetta ${rival.nickname}` : '');
    } else if (duel.phase === 'brief') {
      const status = dl('stage').querySelector('.duel-status');
      if (status) status.textContent = !inDuel() ? 'Si comincia quando hanno capito tutti e due.' : them && !me ? `${rival.nickname} ha capito, manchi tu.` : me && !them ? `Si aspetta ${rival.nickname}.` : 'Si comincia quando avete capito tutti e due.';
    } else if (duel.phase === 'play' && me && !them) {
      duelNote(`Si aspetta ${escapeHtml(rival.nickname)}`);
    }
  }
  socket.on('duel:status', ({ ids }) => duelWaiting(ids));

  // ---- Il colpo ----------------------------------------------------------------------------
  function showDuelHit(data, title) {
    const { outcome } = data;
    title.textContent = data.question.text;
    closeDuelAnswers();
    duelOrder = [0, 1, 2, 3];
    paintDuelAnswers(data.question.answers);
    document.querySelectorAll('.answer-btn .pick-tag').forEach((t) => t.remove());
    document.querySelectorAll('.answer-btn').forEach((btn, i) => {
      btn.style.display = '';
      const mine = outcome.results.find((r) => r.id === myId);
      btn.classList.remove('selected');
      btn.classList.toggle('correct', i === outcome.correctIndex);
      btn.classList.toggle('wrong-pick', Boolean(mine) && mine.answerIndex === i && i !== outcome.correctIndex);
      const names = outcome.results.filter((r) => r.answerIndex === i).sort((x, y) => Number(y.id === myId) - Number(x.id === myId)).map((r) => (r.id === myId ? 'Tu' : duelName(r.id)));
      if (names.length) btn.insertAdjacentHTML('beforeend', `<span class="pick-tag">${escapeHtml(names.join(' e '))}</span>`);
    });
    const { hit } = outcome;
    if (!outcome.ko) showReadyPanel();
    if (!hit) { duelNote(outcome.results.some((r) => r.correct) ? 'Pari al centesimo: nessun colpo.' : 'Non la sapeva nessuno: niente colpi.'); return; }
    const me = hit.on === myId;
    const who = escapeHtml(duelName(hit.on));
    const [a, b] = outcome.results.map((r) => r.ms);
    let text;
    if (hit.blocked) text = me ? 'Il tuo scudo para il colpo.' : `Lo scudo di ${who} para il colpo.`;
    else {
      const loses = `${me ? 'perdi' : 'perde'} <b>${hit.amount}</b> di vita`;
      if (hit.why === 'slow') text = `La sapevate tutti e due. ${me ? 'Ci hai messo' : `${who} ci ha messo`} ${seconds(Math.max(10, Math.abs(a - b)))} secondi in più e ${loses}.`;
      else text = `${me ? 'Perdi' : `${who} perde`} <b>${hit.amount}</b> di vita.`;
      if (hit.doubled) text = `Colpo doppio! ${text}`;
      if (outcome.ko) text = me ? 'Sei al tappeto.' : `${who} è al tappeto.`;
    }
    duelNote(text, me && !hit.blocked ? 'bad' : 'good');
  }

  // ---- Il minigioco: prima si spiega, e si parte quando hanno capito tutti -------------------------
  function showDuelBrief(data, title) {
    const { name, prize, understoodIds } = data.game;
    title.textContent = GAME_INFO[name].name;
    const stage = dl('stage');
    stage.innerHTML = `<div class="duel-brief"><div class="db-how">${icon(`gioco-${name}`)}<p>${GAME_INFO[name].how}</p></div><h3>Chi vince prende</h3>${prizePlate(prize)}${inDuel() ? '<button class="btn btn-primary" id="duel-ok">Capito</button>' : ''}<p class="duel-status"></p></div>`;
    const btn = document.getElementById('duel-ok');
    if (btn) {
      const sent = () => { btn.disabled = true; btn.textContent = 'Capito!'; };
      if (understoodIds.includes(myId)) sent();
      btn.addEventListener('click', () => { sent(); socket.emit('duel:understood'); });
    }
    duelWaiting(understoodIds);
  }

  function showDuelPlay(data, title) {
    const { name, setup, doneIds } = data.game;
    if (!inDuel()) {
      title.textContent = GAME_INFO[name].name;
      duelNote(`${escapeHtml(data.sides[0].nickname)} e ${escapeHtml(data.sides[1].nickname)} stanno giocando.`);
      return;
    }
    if (doneIds.includes(myId)) { title.textContent = 'Fatto'; duelWaiting(doneIds); return; }
    let sent = false;
    const finish = (result) => {
      if (sent) return;
      sent = true;
      socket.emit('duel:result', { take: data.game.take, ...result });
    };
    const go = { riflessi: playReflex, cronometro: playClock, sequenza: playSequence, colore: playColor }[name];
    if (name === 'riflessi') return go(setup, title, finish); // l'attesa del verde fa già da via
    const step = data.game.countdownMs / 3;
    dl('stage').innerHTML = '';
    [3, 2, 1].forEach((n, i) => (i ? later(() => { title.textContent = n; }, step * i) : (title.textContent = n)));
    later(() => go(setup, title, finish), step * 3);
  }

  const bigButton = (label) => {
    dl('stage').innerHTML = `<button class="buzz-button duel-buzz"><span class="buzz-label">${label}</span></button>`;
    return dl('stage').querySelector('button');
  };

  function playReflex({ delayMs }, title, finish) {
    title.textContent = 'Aspetta il verde';
    const btn = bigButton('Aspetta');
    const label = btn.querySelector('.buzz-label');
    let greenAt = null;
    later(() => frame(() => {
      btn.classList.add('go');
      label.textContent = 'Ora!';
      title.textContent = 'Ora!';
      frame(() => { greenAt = performance.now(); }); // il verde è appena comparso sullo schermo
      later(() => { btn.disabled = true; title.textContent = 'Troppo tardi'; finish({ ms: null }); }, 4000);
    }), delayMs);
    onPress(btn, (e) => {
      if (btn.disabled) return;
      const at = touchTime(e);
      stopDuelTimers();
      btn.disabled = true;
      if (greenAt === null || at < greenAt) {
        title.textContent = 'Troppo presto';
        finish({ early: true });
      } else {
        const ms = Math.round(at - greenAt);
        title.textContent = `${ms} millesimi`;
        finish({ ms });
      }
    });
  }

  function playClock({ targetMs, hideMs }, title, finish) {
    const btn = bigButton('Ferma');
    const start = performance.now();
    title.classList.add('duel-clock');
    const tick = () => {
      const t = performance.now() - start;
      title.textContent = t < hideMs ? seconds(t) : '?,??';
      if (t < hideMs) frame(tick);
    };
    tick();
    duelNote(`Fermalo a ${seconds(targetMs)}`);
    later(() => { btn.disabled = true; title.textContent = 'Tempo scaduto'; finish({ ms: null }); }, targetMs + 9000);
    onPress(btn, (e) => {
      if (btn.disabled) return;
      const ms = touchTime(e) - start;
      stopDuelTimers();
      btn.disabled = true;
      title.textContent = seconds(ms);
      finish({ ms });
    });
  }

  // I quattro tasti del controller, senza scritte: servono a due minigiochi.
  function colorPads(onTap) {
    dl('stage').innerHTML = `<div class="duel-pads">${COLORS.map((c, i) => `<button class="duel-pad key-${c.cls}" data-pad="${i}" aria-label="${c.name}"></button>`).join('')}</div><div class="duel-dots"></div>`;
    const pads = [...dl('stage').querySelectorAll('.duel-pad')];
    pads.forEach((pad, i) => onPress(pad, (e) => onTap(i, pad, e)));
    return { pads, dots: dl('stage').querySelector('.duel-dots') };
  }
  const drawDots = (el, n, marks) => { el.innerHTML = Array.from({ length: n }, (_, i) => `<i class="${marks[i] || ''}"></i>`).join(''); };

  function playSequence({ seq, stepMs }, title, finish) {
    const taps = [];
    let start = null; // finché è null si sta ancora guardando
    const { pads, dots } = colorPads((i, pad, e) => {
      if (start === null) return;
      pad.classList.remove('lit'); void pad.offsetWidth; pad.classList.add('lit');
      setTimeout(() => pad.classList.remove('lit'), 170);
      taps.push(i);
      const ok = i === seq[taps.length - 1];
      drawDots(dots, seq.length, taps.map((x, k) => (x === seq[k] ? 'ok' : 'no')));
      if (ok && taps.length < seq.length) return;
      const ms = touchTime(e) - start;
      start = null;
      stopDuelTimers();
      title.textContent = ok ? 'Giusta!' : 'Sbagliata';
      dl('stage').querySelector('.duel-pads').classList.add('off');
      finish({ taps, ms });
    });
    title.textContent = 'Guarda';
    drawDots(dots, seq.length, []);
    dl('stage').querySelector('.duel-pads').classList.add('watch');
    seq.forEach((c, i) => {
      later(() => pads[c].classList.add('lit'), 250 + i * stepMs);
      later(() => pads[c].classList.remove('lit'), 250 + i * stepMs + stepMs * 0.62);
    });
    later(() => {
      title.textContent = 'Ripeti';
      dl('stage').querySelector('.duel-pads').classList.remove('watch');
      start = performance.now();
      later(() => { start = null; title.textContent = 'Tempo scaduto'; finish({ taps, ms: null }); }, seq.length * 1500 + 3000);
    }, 250 + seq.length * stepMs);
  }

  function playColor({ cards }, title, finish) {
    const taps = [];
    const marks = [];
    const start = performance.now();
    const show = () => {
      const card = cards[taps.length];
      title.classList.add('duel-ink');
      title.textContent = COLORS[card.word].name;
      title.style.color = `var(--k-${COLORS[card.ink].cls})`;
    };
    const { dots } = colorPads((i, pad, e) => {
      if (taps.length >= cards.length) return;
      marks.push(i === cards[taps.length].ink ? 'ok' : 'no');
      taps.push(i);
      drawDots(dots, cards.length, marks);
      if (taps.length < cards.length) return show();
      const ms = touchTime(e) - start;
      stopDuelTimers();
      title.classList.remove('duel-ink');
      title.style.color = '';
      title.textContent = `${seconds(ms)} secondi`;
      dl('stage').querySelector('.duel-pads').classList.add('off');
      return finish({ taps, ms });
    });
    drawDots(dots, cards.length, []);
    duelNote('Il colore che vedi, non quello che leggi');
    show();
    later(() => finish({ taps, ms: null }), 40000);
  }

  // ---- Com'è andata ------------------------------------------------------------------------------
  function duelScoreText(name, r) {
    if (name === 'riflessi') return r.early ? 'partenza falsa' : r.ms === null ? 'non ha premuto' : `${r.ms} millesimi`;
    if (name === 'cronometro') return r.ms === null ? 'non ha premuto' : `${seconds(r.ms)} secondi`;
    if (name === 'sequenza') return `${r.right} su ${r.of}`;
    if (r.ms === null) return 'non ha finito';
    return `${seconds(r.ms + r.errors * 1000)} secondi${r.errors ? `, ${r.errors === 1 ? 'un errore' : `${r.errors} errori`}` : ''}`;
  }
  const duelResults = ({ name, shown, winnerId }) => `<ul class="duel-results">${[...shown].sort((a, b) => Number(b.id === winnerId) - Number(a.id === winnerId)).map((r) => `<li class="${r.id === winnerId ? 'won' : ''}"><b>${escapeHtml(duelName(r.id))}</b><span>${duelScoreText(name, r)}</span></li>`).join('')}</ul>`;

  function showDuelAgain(data, title) {
    title.textContent = data.game.why === 'longer' ? 'Giusta per entrambi: si allunga' : 'Pari: si rifà';
    if (data.game.why !== 'longer') dl('stage').innerHTML = duelResults(data.game);
  }

  function showDuelPrize(data, title) {
    const { game } = data;
    title.textContent = game.winnerId ? (game.winnerId === myId ? 'Hai vinto il premio' : `Vince ${duelName(game.winnerId)}`) : 'Niente premio';
    dl('stage').innerHTML = `${duelResults(game)}${game.winnerId ? prizePlate(game.prize, `${PRIZE_INFO[game.prize].name}, per ${escapeHtml(game.winnerId === myId ? 'te' : duelName(game.winnerId))}`, PRIZE_INFO[game.prize][game.winnerId === myId ? 'how' : 'them']) : ''}`;
    if (game.winnerId === myId && !data.resumed) spawnConfetti(30);
    showReadyPanel();
  }

  // ======================= MODALITÀ TELEPATIA =============================
  // Tutto quello che si vede arriva in un evento solo (telepatia:state): le parole da unire, i
  // tentativi fatti, a che punto sono le altre coppie. La propria parola, finché non si scopre, la
  // sa solo questo telefono.
  const tele = (id) => document.getElementById(`tele-${id}`);
  let teleNames = new Map(); // id -> nome di chi gioca la manche

  function teleSent(sent) {
    tele('input').disabled = sent;
    tele('send').classList.toggle('hidden', sent);
    tele('send').disabled = false;
    tele('edit').classList.toggle('hidden', !sent);
    tele('label').textContent = sent ? 'Sei pronto' : 'Una parola sola';
    if (!sent) tele('input').focus({ preventScroll: true });
  }

  function teleStatus({ readyIds = [], waitingIds = [] }) {
    const missing = waitingIds.filter((id) => id !== myId).map((id) => teleNames.get(id)).filter(Boolean);
    const el = tele('status');
    el.textContent = missing.length > 3 ? `Pronti ${readyIds.length} su ${readyIds.length + waitingIds.length}` : missing.length ? `Si aspetta ${listNames(missing)}` : '';
    el.classList.toggle('hidden', !el.textContent);
  }
  socket.on('telepatia:status', teleStatus);

  // Una parola sul suo cartello; sotto, chi l'ha scritta.
  const teleCard = (word, who, cls = '') => `<div class="tele-card ${cls}"><span class="tele-word${word && word.length > 11 ? ' lunga' : ''}">${word ? escapeHtml(word) : '…'}</span>${who ? `<span class="tele-who">${escapeHtml(who)}</span>` : ''}</div>`;
  const teleTries = (n) => (n === 1 ? 'al primo tentativo' : `in ${n} tentativi`);
  const teleTeam = (g) => listNames(g.members.map((m) => (m.id === myId ? 'tu' : m.nickname)));

  socket.on('telepatia:state', (data) => {
    showScreen('screen-game');
    hideResultPause();
    leaveTaboo();
    document.querySelector('.answers-grid').style.display = 'none';
    hidePass();
    ['buzz-wrap', 'grid-wrap', 'impostor-wrap', 'spectator-banner', 'elimination-chips', 'brainfight-scores']
      .forEach((id) => document.getElementById(id).classList.add('hidden'));
    document.getElementById('telepatia-wrap').classList.remove('hidden');
    document.getElementById('mini-scoreboard').classList.remove('hidden');
    document.getElementById('game-phase-label').textContent = 'Telepatia';
    document.getElementById('game-category').textContent = '';

    const { phase, groups } = data;
    teleNames = new Map(groups.flatMap((g) => g.members).map((m) => [m.id, m.nickname]));
    const mine = groups.find((g) => g.members.some((m) => m.id === myId));
    const group = mine || groups[0]; // chi guarda da fuori segue la prima coppia
    if (!group) return;
    const last = group.tries[group.tries.length - 1];
    const solvedNow = group.solvedAt && group.solvedAt === data.tryNo;
    const writing = phase === 'write' && mine && !mine.solvedAt && mine.members.filter((m) => m.playing).length > 1;
    document.getElementById('game-progress').textContent = `Manche ${data.manche}/${data.total}${phase === 'result' ? '' : ` · tentativo ${data.tryNo}/${data.maxTries}`}`;

    // ---- Il titolo, nello schermo grande
    const title = document.getElementById('question-text');
    const plus = group.words.length > 2 ? 'Che parola unisce queste tre?' : 'Che parola le unisce?';
    if (phase === 'write') title.textContent = group.solvedAt ? 'Voi ci siete già arrivati' : plus;
    else if (phase === 'reveal') title.textContent = solvedNow ? 'Telepatia!' : group.solvedAt ? 'Voi ci siete già arrivati' : data.tryNo === data.maxTries ? 'Tentativi finiti' : 'Niente da fare';
    else title.textContent = group.solvedAt ? `Trovata ${teleTries(group.solvedAt)}` : 'Non vi siete trovati';

    // ---- Le parole grandi: da unire, appena scoperte, oppure quella trovata
    const duo = tele('duo');
    if (group.solvedAt && !(phase === 'reveal' && solvedNow)) {
      duo.innerHTML = teleCard(group.word, listNames(group.winners.map((id) => teleNames.get(id))), 'found');
    } else if (phase === 'write') {
      duo.innerHTML = group.words.map((w) => teleCard(w, '')).join('<span class="tele-plus">+</span>');
    } else if (last) {
      duo.innerHTML = last.map((e) => teleCard(e.word, teleNames.get(e.id), group.winners.includes(e.id) ? 'found' : 'missed')).join('');
    }
    duo.className = `tele-duo n${duo.querySelectorAll('.tele-card').length}${data.resumed || phase === 'result' ? '' : ` ${phase}`}`;

    // ---- La riga sotto: quanto vale, o cosa si aspetta
    const partner = mine && mine.members.filter((m) => m.id !== myId);
    let hint = '';
    if (phase === 'write' && !group.solvedAt) {
      if (mine && !writing) hint = `${listNames(partner.map((m) => m.nickname))} non c'è: si aspetta che torni.`;
      else hint = `${mine && groups.length > 1 ? `Sei in coppia con ${listNames(partner.map((m) => m.nickname))}. ` : ''}Trovarla adesso vale ${data.worth === 1 ? 'un punto' : `${data.worth} punti`}.`;
    } else if (phase === 'result' && group.solvedAt) hint = `${group.points === 1 ? 'Un punto' : `${group.points} punti`} a ${listNames(group.winners.map((id) => teleNames.get(id)))}`;
    else if (group.solvedAt && phase === 'write') hint = 'Gli altri ci stanno ancora provando.';
    tele('hint').textContent = hint;

    // ---- La casella
    tele('turn').classList.toggle('hidden', !writing);
    if (writing) {
      tele('error').textContent = '';
      tele('input').value = '';
      teleSent(false);
    }
    teleStatus(data);

    // ---- Come ci si è arrivati: dall'ultimo tentativo al primo
    const storia = phase === 'write' || !last ? group.tries : group.tries.slice(0, phase === 'reveal' ? -1 : undefined);
    const righe = storia.map((t, i) => `<li><span class="n">${i + 1}</span>${t.map((e) => `<b${group.winners.includes(e.id) && i + 1 === group.solvedAt ? ' class="found"' : ''}>${e.word ? escapeHtml(e.word) : '—'}</b>`).join('')}</li>`);
    if (storia.length) righe.unshift(`<li class="start"><span class="n"></span>${data.start.map((w) => `<b>${escapeHtml(w)}</b>`).join('')}</li>`);
    tele('history').innerHTML = righe.reverse().join('');

    // ---- Le altre coppie
    const others = groups.filter((g) => g !== group);
    tele('others').innerHTML = others.length ? `<h3>Gli altri</h3>${others.map((g) => {
      const ultime = g.tries[g.tries.length - 1];
      const parole = g.solvedAt ? `<b class="found">${escapeHtml(g.word)}</b>, ${teleTries(g.solvedAt)}` : ultime ? ultime.map((e) => `<b>${e.word ? escapeHtml(e.word) : '—'}</b>`).join(' ') : 'Partono dalle stesse due parole';
      return `<div class="tele-other${g.solvedAt ? ' ok' : ''}"><span>${escapeHtml(teleTeam(g))}</span><p>${parole}</p></div>`;
    }).join('')}` : '';

    if (data.timeLimitMs) startTimer(data.timeLimitMs); else stopTimer();
    if (phase === 'result') {
      const presi = Object.fromEntries((data.scoreboard || []).map((p) => [p.id, 0]));
      groups.forEach((g) => g.winners.forEach((id) => { presi[id] = g.points; }));
      renderMiniScoreboard(data.scoreboard, data.resumed ? undefined : presi);
      showReadyPanel();
    } else {
      renderMiniScoreboard(data.scoreboard);
      if (phase === 'write' && !data.resumed) window.scrollTo(0, 0);
    }
    if (solvedNow && phase === 'reveal' && !data.resumed && mine && mine.winners.includes(myId)) spawnConfetti(40);
  });

  // Ricaricando la pagina a metà tentativo: la parola che avevo già scritto.
  socket.on('telepatia:draft', (draft) => {
    tele('input').value = draft.word;
    teleSent(draft.ready);
  });

  function teleSend() {
    const word = tele('input').value.trim();
    if (!word) return;
    tele('send').disabled = true;
    tele('error').textContent = '';
    socket.emit('telepatia:word', { word }, (res) => {
      if (res && res.error) {
        tele('error').textContent = res.error;
        tele('send').disabled = false;
        return;
      }
      teleSent(true);
    });
  }
  tele('send').addEventListener('click', teleSend);
  tele('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') teleSend(); });
  tele('edit').addEventListener('click', () => {
    socket.emit('telepatia:edit', {}, (res) => {
      if (res && res.error) return toast(res.error);
      teleSent(false);
    });
  });

  // ======================= MODALITÀ TABÙ ==================================
  // Tre schermi diversi per lo stesso momento: chi spiega ha la carta e i tasti, gli avversari la
  // carta e il pulsante, i compagni niente carta (il server non gliela manda proprio).
  let taboo = null; // ultimo stato arrivato
  let tabooCard = null; // la carta che ho davanti, se posso vederla
  let screenLock = null;
  let audio = null;

  const tb = (id) => document.getElementById(id);
  const tbShow = (id, on) => tb(id).classList.toggle('hidden', !on);
  const myTeam = () => taboo && taboo.teams.find((t) => t.players.some((p) => p.id === myId));

  // Chi indovina non tocca il telefono per un minuto intero: senza questo si spegnerebbe.
  async function keepAwake(on) {
    try {
      if (on && !screenLock && navigator.wakeLock) {
        screenLock = await navigator.wakeLock.request('screen');
        screenLock.addEventListener('release', () => { screenLock = null; });
      } else if (!on && screenLock) await screenLock.release();
    } catch (err) { screenLock = null; }
  }

  // Il cicalino, su tutti i telefoni: deve interrompere chi sta parlando.
  function buzzSound() {
    try {
      if (!audio) return;
      audio.resume();
      const osc = audio.createOscillator();
      const vol = audio.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = 130;
      vol.gain.setValueAtTime(0.35, audio.currentTime);
      vol.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.55);
      osc.connect(vol).connect(audio.destination);
      osc.start();
      osc.stop(audio.currentTime + 0.55);
    } catch (err) { /* senza suono si gioca lo stesso */ }
  }
  // L'iPhone lascia suonare solo ciò che è stato preparato durante un tocco.
  document.addEventListener('click', () => {
    if (audio || !taboo) return;
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (err) { audio = null; }
  });

  function leaveTaboo() {
    taboo = null;
    tabooCard = null;
    tbShow('taboo-wrap', false);
    tb('screen-game').classList.remove('taboo-holding');
    tb('taboo-flash').textContent = '';
    keepAwake(false);
  }

  socket.on('taboo:state', (data) => {
    const sameTurn = taboo && taboo.turn === data.turn && taboo.phase === data.phase;
    taboo = data;
    if (!sameTurn || data.phase !== 'play') tabooCard = null;
    if (!sameTurn) { tb('taboo-flash').textContent = ''; window.scrollTo(0, 0); }
    showScreen('screen-game');
    hideResultPause();
    document.querySelector('.answers-grid').style.display = 'none';
    hidePass();
    ['buzz-wrap', 'grid-wrap', 'impostor-wrap', 'spectator-banner', 'elimination-chips', 'brainfight-scores', 'mini-scoreboard'].forEach((id) => tbShow(id, false));
    tbShow('taboo-wrap', true);
    tb('game-phase-label').textContent = 'Tabù';
    tb('game-category').textContent = '';
    tb('game-progress').textContent = `Turno ${data.turn}/${data.total}`;
    if (data.phase === 'play') hush(); // adesso parla chi spiega
    if (data.phase === 'play' && data.timeLimitMs) startTimer(data.timeLimitMs); else stopTimer();
    if (data.phase !== 'play') tb('timer-fill').style.width = '0%';
    keepAwake(true);
    drawTaboo();
  });

  socket.on('taboo:card', (card) => {
    tabooCard = card;
    drawTaboo();
  });

  function drawTaboo() {
    if (!taboo) return;
    const { phase, explainer, seconds } = taboo;
    const explaining = Boolean(explainer) && explainer.id === myId;
    const playing = phase === 'play';
    const mine = myTeam();
    const active = taboo.teams.find((t) => t.key === taboo.team);
    const withThem = Boolean(mine) && mine.key === taboo.team;
    const holding = playing && Boolean(tabooCard);

    tb('screen-game').classList.toggle('taboo-holding', holding);
    tbShow('taboo-card', holding);
    if (holding) {
      tb('taboo-word').textContent = tabooCard.word;
      tb('taboo-list').innerHTML = tabooCard.taboo.map((w) => `<li>${escapeHtml(w)}</li>`).join('');
    }
    tbShow('btn-taboo-start', phase === 'ready' && explaining);
    tbShow('taboo-explain', holding && tabooCard.explaining);
    tbShow('btn-taboo-buzz', holding && !tabooCard.explaining);
    const pass = tb('btn-taboo-pass');
    pass.textContent = `Passo (${taboo.passes})`;
    pass.disabled = taboo.passes <= 0;

    let title = '';
    let hint = '';
    if (phase === 'ready') {
      title = explaining ? 'Tocca a te!' : `Tocca a ${explainer.nickname}, per ${active.the}`;
      if (explaining) hint = `Fai indovinare le parole ai tuoi compagni senza dire quelle vietate. Hai ${seconds} secondi e ${taboo.passes} passo. Niente gesti, traduzioni o pezzi della parola.`;
      else if (withThem) hint = `Tu indovini: quando comincia, di' tutto quello che ti viene in mente.`;
      else hint = 'Vedrai la sua stessa carta: se dice una parola vietata, o un pezzo di quella da indovinare, premi Tabù!';
    } else if (playing) {
      if (!holding) title = withThem ? `Ascolta ${explainer.nickname} e indovina!` : `Spiega ${explainer.nickname}`;
      else if (!explaining) hint = `Se ${explainer.nickname} dice una di queste, premi!`;
    } else {
      title = 'Tempo scaduto!';
    }
    tb('question-text').textContent = title;
    tb('taboo-hint').textContent = hint;

    tb('taboo-teams').innerHTML = taboo.teams.map((t) => {
      const names = t.players.map((p) => (explainer && p.id === explainer.id && phase !== 'recap' ? `<b>${escapeHtml(p.nickname)}</b>` : escapeHtml(p.nickname))).join(', ');
      return `<div class="taboo-team team-${t.key}${t.key === taboo.team && phase !== 'recap' ? ' turn' : ''}"><div class="tt-top"><span>${t.name}</span><span class="tt-score">${t.score}</span></div><p class="tt-names">${names}</p></div>`;
    }).join('');

    // Com'è andato il turno prima: le parole ora si possono leggere.
    const { last } = taboo;
    tbShow('taboo-last', !playing && Boolean(last) && last.words.length > 0);
    if (last) {
      const RESULT = { giusta: '+1', tabu: 'tabù, −1', passo: 'passo', tempo: 'tempo scaduto' };
      const total = last.gained > 0 ? `+${last.gained}` : String(last.gained).replace('-', '−');
      tb('taboo-last').innerHTML = `<h3>Il turno di ${escapeHtml(last.nickname)}: ${total}</h3><ul>${last.words
        .map((w) => `<li class="${w.result}">${escapeHtml(w.word)}<span>${RESULT[w.result]}</span></li>`).join('')}</ul>`;
    }
  }

  socket.on('taboo:event', (data) => {
    if (!taboo) return;
    taboo.passes = data.passes;
    taboo.teams.find((t) => t.key === data.team).score = data.score;
    const flash = tb('taboo-flash');
    flash.className = `taboo-flash ${data.type}`;
    if (data.type === 'giusta') flash.textContent = `${data.word}: indovinata!`;
    else if (data.type === 'passo') flash.textContent = `Passo. Era ${data.word}.`;
    else flash.textContent = `Tabù! L'ha chiamato ${data.by}. Era ${data.word}.`;
    if (data.type === 'tabu') {
      buzzSound();
      if (navigator.vibrate) navigator.vibrate(250);
    }
    drawTaboo();
  });

  function tabooMove(type) {
    if (!tabooCard) return;
    socket.emit('taboo:move', { type, index: tabooCard.index }, (res) => { if (res && res.error) toast(res.error); });
  }
  tb('btn-taboo-right').addEventListener('click', () => tabooMove('giusta'));
  tb('btn-taboo-pass').addEventListener('click', () => tabooMove('passo'));
  tb('btn-taboo-buzz').addEventListener('click', () => tabooMove('tabu'));
  tb('btn-taboo-start').addEventListener('click', () => {
    socket.emit('taboo:start', {}, (res) => { if (res && res.error) toast(res.error); });
  });

  // ======================= MODALITÀ IMPOSTORE =============================
  // Il client non sa mai chi è l'impostore: lo sa solo chi lo è, perché il server manda il
  // ruolo sul suo socket e basta. Qui si disegna soltanto quello che arriva.

  let impostorRole = null;
  let impostorVoted = null;
  let impostorThrown = null;
  let impostorQuick = false; // scrivono tutti insieme
  let impostorNames = new Map(); // id -> nome di chi gioca la manche

  const impEl = (id) => document.getElementById(id);
  const impShow = (id, on) => impEl(id).classList.toggle('hidden', !on);

  // Mostra la sezione impostore e nasconde tutto ciò che appartiene al quiz a risposte.
  function impostorEnterScreen() {
    showScreen('screen-game');
    hideResultPause();
    leaveTaboo();
    impShow('impostor-wrap', true);
    document.querySelector('.answers-grid').style.display = 'none';
    hidePass();
    impEl('buzz-wrap').classList.add('hidden');
    impEl('grid-wrap').classList.add('hidden');
    impEl('spectator-banner').classList.add('hidden');
    impEl('elimination-chips').classList.add('hidden');
    impEl('brainfight-scores').classList.add('hidden');
    impEl('mini-scoreboard').classList.remove('hidden'); // la sfida finale di prima la nascondeva
    impEl('game-phase-label').textContent = 'Impostore';
  }

  function impostorHidePanels() {
    impEl('impostor-wrap').classList.remove('scrivono');
    ['impostor-turn', 'impostor-vote-wrap', 'impostor-rps-wrap', 'impostor-guess-wrap', 'impostor-result']
      .forEach((id) => impShow(id, false));
  }

  socket.on('impostor:role', (role) => {
    impostorRole = role;
    impostorEnterScreen();
    // Stesso colore e stessa forma per tutti: un riquadro rosso o verde si riconosceva dal riflesso
    // sugli occhiali. Cambia solo il testo.
    const card = impEl('impostor-role');
    card.dataset.role = role.isImpostor ? 'impostore' : 'innocente'; // per le prove
    if (role.isImpostor) {
      card.innerHTML = `<div class="role-label">Sei l'impostore</div>
        <div class="role-word">${escapeHtml(role.clue)}</div>
        <div class="role-note">Questo è solo un indizio. Non sai la parola: fai finta di saperla.</div>`;
    } else {
      card.innerHTML = `<div class="role-label">La parola è</div>
        <div class="role-word">${escapeHtml(role.word)}</div>
        <div class="role-note">Dimostra di conoscerla senza regalarla all'impostore.</div>`;
    }
    impEl('game-category').textContent = role.theme;
    impEl('game-progress').textContent = `Manche ${role.manche}/${role.totalManches}`;
  });

  socket.on('impostor:mancheStart', (data) => {
    impostorEnterScreen();
    impostorHidePanels();
    impostorVoted = null;
    impostorThrown = null;
    impEl('question-text').textContent = `Tema: ${data.theme}`;
  });

  // Il tabellone con tutte le parole di tutti, giro per giro.
  socket.on('impostor:board', (data) => {
    impostorEnterScreen();
    impShow('impostor-result', false);
    impEl('game-progress').textContent = `Manche ${data.manche}/${data.totalManches} · giro ${Math.min(data.giro + 1, data.totalGiri)}/${data.totalGiri}`;

    const board = impEl('impostor-board');
    board.innerHTML = '';
    data.players.forEach((p) => {
      const col = document.createElement('div');
      col.className = 'impostor-col' + (p.id === data.currentPlayerId ? ' turno' : '');
      col.dataset.id = p.id;
      const parole = p.words.map((w) => `<div class="col-word">${escapeHtml(w.word)}</div>`).join('');
      const vuote = Array.from({ length: Math.max(0, data.totalGiri - p.words.length) })
        .map(() => '<div class="col-word vuota">·</div>').join('');
      col.innerHTML = `<div class="col-name">${escapeHtml(p.nickname)}</div>${parole}${vuote}`;
      board.appendChild(col);
    });

    // Rapida: scrivono tutti insieme, e chi è pronto aspetta gli altri.
    impostorQuick = Boolean(data.quick);
    if (impostorQuick) {
      impostorNames = new Map(data.players.map((p) => [p.id, p.nickname]));
      const gioco = data.writing && impostorNames.has(myId);
      impShow('impostor-turn', gioco);
      if (gioco) {
        impEl('impostor-word-send').textContent = 'Pronto';
        impEl('impostor-word-error').textContent = '';
        const mia = data.resumed && impostorRole && impostorRole.draft;
        impEl('impostor-word-input').value = mia ? mia.word : '';
        impostorWordSent(Boolean(mia && mia.ready));
      }
      impEl('impostor-wrap').classList.toggle('scrivono', Boolean(data.writing)); // la casella sale sopra il tabellone
      impEl('question-text').textContent = data.writing ? 'Scrivete tutti insieme' : 'Ecco le parole';
      impostorQuickStatus(data);
      if (data.writing) startTimer(data.timeLimitMs); else stopTimer();
      if (data.scoreboard) renderMiniScoreboard(data.scoreboard);
      return;
    }

    const mioTurno = data.currentPlayerId === myId;
    impShow('impostor-turn', mioTurno);
    if (mioTurno) {
      impEl('question-text').textContent = 'Tocca a te!';
      impEl('impostor-word-send').textContent = 'Consegna';
      impEl('impostor-word-error').textContent = '';
      impEl('impostor-word-input').value = '';
      impostorWordSent(false);
    }
    if (data.currentPlayerId && !mioTurno) {
      const chi = data.players.find((p) => p.id === data.currentPlayerId);
      impEl('question-text').textContent = chi ? `Tocca a ${chi.nickname}...` : '';
    }
    if (data.timeLimitMs) startTimer(data.timeLimitMs);
    if (data.scoreboard) renderMiniScoreboard(data.scoreboard);
  });

  // La casella della parola: da scrivere, oppure già consegnata (e nella rapida si può riprendere).
  function impostorWordSent(sent) {
    const input = impEl('impostor-word-input');
    input.disabled = sent;
    impShow('impostor-word-send', !sent);
    impEl('impostor-word-send').disabled = false;
    impShow('impostor-word-edit', sent);
    impEl('impostor-turn-label').textContent = sent ? 'Sei pronto' : 'Una parola sola';
    if (!sent) input.focus();
  }

  function impostorQuickStatus({ readyIds = [], waitingIds = [] }) {
    document.querySelectorAll('#impostor-board .impostor-col').forEach((col) => col.classList.toggle('pronto', readyIds.includes(col.dataset.id)));
    const missing = waitingIds.filter((id) => id !== myId).map((id) => impostorNames.get(id)).filter(Boolean);
    const status = impEl('impostor-word-status');
    status.textContent = missing.length > 3 ? `Pronti ${readyIds.length} su ${readyIds.length + waitingIds.length}` : missing.length ? `Si aspetta ${missing.join(', ')}` : '';
    status.classList.toggle('hidden', !status.textContent);
  }
  socket.on('impostor:quickStatus', impostorQuickStatus);

  impEl('impostor-word-edit').addEventListener('click', () => {
    socket.emit('impostor:editWord', {}, (res) => {
      if (res && res.error) return toast(res.error);
      impostorWordSent(false);
    });
  });

  function inviaParolaImpostore() {
    const input = impEl('impostor-word-input');
    const parola = input.value.trim();
    if (!parola) return;
    impEl('impostor-word-send').disabled = true;
    socket.emit('impostor:submitWord', { word: parola }, (res) => {
      if (res && res.error) {
        impEl('impostor-word-error').textContent = res.error;
        impEl('impostor-word-send').disabled = false;
        return;
      }
      if (impostorQuick) return impostorWordSent(true);
      impShow('impostor-turn', false);
    });
  }
  impEl('impostor-word-send').addEventListener('click', inviaParolaImpostore);
  impEl('impostor-word-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') inviaParolaImpostore();
  });

  // ---- Voto -------------------------------------------------------------
  socket.on('impostor:vote', (data) => {
    impostorEnterScreen();
    impShow('impostor-turn', false);
    impShow('impostor-vote-wrap', true);
    impostorVoted = null;
    impEl('question-text').textContent = 'Chi bluffava?';
    impEl('impostor-vote-status').textContent = '';

    const wrap = impEl('impostor-vote-buttons');
    wrap.innerHTML = '';
    data.candidates.forEach((c) => {
      const btn = document.createElement('button');
      btn.className = 'btn btn-ghost';
      btn.textContent = c.nickname + (c.id === myId ? ' (tu)' : '');
      btn.addEventListener('click', () => {
        if (impostorVoted) return;
        impostorVoted = c.id;
        [...wrap.children].forEach((b) => { b.disabled = true; });
        btn.classList.add('scelto');
        socket.emit('impostor:vote', { targetId: c.id }, (res) => {
          if (res && res.error) {
            impostorVoted = null;
            [...wrap.children].forEach((b) => { b.disabled = false; });
            btn.classList.remove('scelto');
            toast(res.error);
          }
        });
      });
      wrap.appendChild(btn);
    });
    if (data.timeLimitMs) startTimer(data.timeLimitMs);
  });

  socket.on('impostor:voteStatus', (data) => {
    impEl('impostor-vote-status').textContent = `Hanno votato ${data.voted}/${data.total}`;
  });

  socket.on('impostor:voteResult', (data) => {
    stopTimer();
    impShow('impostor-vote-wrap', false);
    const righe = data.counts
      .sort((a, b) => b.votes - a.votes)
      .map((c) => `${escapeHtml(c.nickname)}: ${c.votes}`)
      .join(' · ');
    impEl('question-text').textContent = data.tied.length
      ? `Parità tra ${data.tied.map((t) => t.nickname).join(' e ')} — ${righe}`
      : righe;
  });

  // ---- Spareggio a sasso-carta-forbice ----------------------------------
  socket.on('impostor:rps', (data) => {
    impostorEnterScreen();
    impShow('impostor-rps-wrap', true);
    impEl('impostor-rps-throws').innerHTML = '';
    impostorThrown = null;

    const inGioco = data.players.some((p) => p.id === myId);
    impEl('impostor-rps-label').textContent = inGioco
      ? `Spareggio, giro ${data.giro}: tira!`
      : `Spareggio tra ${data.players.map((p) => p.nickname).join(' e ')}`;
    impEl('impostor-rps-status').textContent = '';

    document.querySelectorAll('.rps-btn').forEach((btn) => {
      btn.disabled = !inGioco;
      btn.classList.remove('scelto');
    });
    if (data.timeLimitMs) startTimer(data.timeLimitMs);
  });

  document.querySelectorAll('.rps-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (impostorThrown) return;
      impostorThrown = btn.dataset.symbol;
      document.querySelectorAll('.rps-btn').forEach((b) => { b.disabled = true; });
      btn.classList.add('scelto');
      socket.emit('impostor:throw', { symbol: impostorThrown }, (res) => {
        if (res && res.error) {
          impostorThrown = null;
          document.querySelectorAll('.rps-btn').forEach((b) => { b.disabled = false; });
          btn.classList.remove('scelto');
          toast(res.error);
        }
      });
    });
  });

  socket.on('impostor:throwStatus', (data) => {
    // Solo il conteggio: i simboli restano nascosti finché non hanno tirato tutti.
    impEl('impostor-rps-status').textContent = `Hanno tirato ${data.thrown}/${data.total}`;
  });

  socket.on('impostor:rpsResult', (data) => {
    stopTimer();
    const emoji = { sasso: '🪨', carta: '📄', forbice: '✂️' };
    impEl('impostor-rps-throws').innerHTML = data.throws
      .map((t) => `<span class="tiro${data.safeIds.includes(t.id) ? ' salvo' : ''}">${escapeHtml(t.nickname)} ${emoji[t.symbol] || ''}</span>`)
      .join('');
    impEl('impostor-rps-status').textContent = data.decided
      ? `Vince ${emoji[data.winningSymbol] || data.winningSymbol}: si salva chi l'ha tirato`
      : 'Nessuno prevale: si ritira';
  });

  // ---- Tentativo finale dell'impostore ----------------------------------
  socket.on('impostor:guessWait', (data) => {
    impShow('impostor-rps-wrap', false);
    impEl('question-text').textContent = `${data.nickname} è stato smascherato... ma può ancora indovinare la parola`;
    if (data.timeLimitMs) startTimer(data.timeLimitMs);
  });

  socket.on('impostor:guessPrompt', () => {
    impShow('impostor-guess-wrap', true);
    impEl('impostor-guess-label').textContent = 'Ti hanno beccato. Se indovini la parola, il punto è tuo.';
    impEl('impostor-guess-input').value = '';
    impEl('impostor-guess-send').disabled = false;
    impEl('impostor-guess-input').focus();
  });

  function inviaTentativoImpostore() {
    const parola = impEl('impostor-guess-input').value.trim();
    if (!parola) return;
    impEl('impostor-guess-send').disabled = true;
    socket.emit('impostor:guess', { word: parola }, () => impShow('impostor-guess-wrap', false));
  }
  impEl('impostor-guess-send').addEventListener('click', inviaTentativoImpostore);
  impEl('impostor-guess-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') inviaTentativoImpostore();
  });

  // ---- Esito della manche ------------------------------------------------
  socket.on('impostor:mancheResult', (data) => {
    stopTimer();
    impostorHidePanels();
    impShow('impostor-result', true);

    const esiti = {
      impostorCaught: `Beccato: era ${escapeHtml(data.impostorName)}`,
      impostorEscaped: `L'impostore era ${escapeHtml(data.impostorName)}, e vi è sfuggito`,
      impostorGuessed: `${escapeHtml(data.impostorName)} è stato beccato ma ha indovinato la parola`,
    };
    const nomi = data.points.map((p) => p.nickname);
    const elenco = nomi.length > 1 ? `${nomi.slice(0, -1).join(', ')} e ${nomi[nomi.length - 1]}` : nomi[0];
    const punti = !nomi.length ? 'Nessuno prende il punto'
      : data.outcome === 'impostorCaught' ? `Un punto a ${elenco}` : `Un punto a ${elenco}, zero agli altri`;
    impEl('impostor-result').innerHTML = `<div class="esito">${esiti[data.outcome] || ''}</div>
      <div class="parola">La parola era <b>${escapeHtml(data.word)}</b> — indizio: ${escapeHtml(data.clue)}</div>
      ${data.guess ? `<div class="parola">Tentativo: "${escapeHtml(data.guess)}" — ${data.guessCorrect ? 'giusto' : 'sbagliato'}</div>` : ''}
      <div class="punti">${escapeHtml(punti)}</div>`;

    impEl('question-text').textContent = '';
    // Accanto al totale, quello che ognuno ha preso in questa manche.
    const presi = Object.fromEntries((data.scoreboard || []).map((p) => [p.id, 0]));
    data.points.forEach((p) => { presi[p.id] = p.points; });
    if (data.scoreboard) renderMiniScoreboard(data.scoreboard, presi);
    showReadyPanel();
  });

  socket.on('impostor:tooFew', (data) => {
    toast(`Servono almeno ${data.needed} giocatori per la modalità impostore (siete in ${data.current})`);
  });

})();
