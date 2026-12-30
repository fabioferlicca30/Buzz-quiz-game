// Test del presentatore: nella stessa partita non dice mai due volte la stessa battuta, ce n'è per
// tutti, e ogni battuta ha la sua registrazione. `io` è finto e l'orologio corre cento volte più veloce.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { MatchClock } = require('../server/lib/MatchClock');
const { GameRoom } = require('../server/lib/GameRoom');
const { HostScript, LINES, CATEGORY_LINES, MOODS } = require('../server/lib/Host');
const { clipsFor, spokenPart, knownName } = require('../server/lib/HostVoice');
const catalog = require('../server/data/voci.json');

let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
const VOCE = path.join(__dirname, '..', 'public', 'voce');
const MODES = ['family', 'unfiltered'];
const every = (fn) => {
  for (const [group, moments] of [[null, LINES], ...Object.entries(CATEGORY_LINES)]) {
    for (const [key, v] of Object.entries(moments)) for (const mode of MODES) v[mode].forEach((t) => fn(t, key, mode, group));
  }
};

const FAST = 100;
MatchClock.prototype.arm = function arm(timer) {
  timer.since = Date.now();
  timer.handle = setTimeout(() => { this.timers.delete(timer); timer.fn(); }, timer.left / FAST);
};

// Una serata di giocatori a caso: rispondono, si prenotano, votano, e ogni tanto dormono.
async function play(settings, names, matches = 1) {
  const said = [];
  const io = { to: () => io, emit: (name, payload) => { if (name === 'host:say') said[said.length - 1].push(payload); } };
  const r = new GameRoom('TEST', names[0], settings);
  names.forEach((n) => r.addPlayer(n, n));
  r.tabooTimings = { guard: 0 };
  const any = (list) => list[Math.floor(Math.random() * list.length)];
  const nothing = () => {};
  const bots = setInterval(() => {
    for (const n of names) {
      if (Math.random() < 0.08) r.submitAnswer(n, Math.floor(Math.random() * 4));
      if (Math.random() < 0.05) r.buzz(n);
      if (Math.random() < 0.1) r.submitBrainfightAnswer(n, Math.floor(Math.random() * 3));
      if (Math.random() < 0.05) r.markReady(n);
      if (r.state === 'impostor') {
        if (Math.random() < 0.02) r.submitImpostorWord(n, 'parola' + Math.floor(Math.random() * 1e6), nothing);
        if (Math.random() < 0.05) r.submitImpostorVote(n, any(names.filter((x) => x !== n)), nothing);
        if (Math.random() < 0.1) r.submitImpostorThrow(n, any(['sasso', 'carta', 'forbice']), nothing);
      }
      if (r.state === 'taboo') {
        r.startTabooTurn(n, nothing);
        if (r.taboo && r.taboo.card && Math.random() < 0.06) r.tabooMove(io, n, { type: any(['giusta', 'giusta', 'tabu', 'passo']), index: r.taboo.index }, nothing);
      }
      if (r.state === 'telepatia' && Math.random() < 0.05) r.submitTelepatiaWord(n, 'p' + Math.floor(Math.random() * 12), nothing);
      if (r.duel && r.duel.ids.includes(n) && Math.random() < 0.08) {
        r.duelPick(n, { choice: 0, sabotage: any([null, ...r.duelSide(n).sabotages]) }, nothing);
        r.duelAnswer(n, { answerIndex: any([null, 0, 1, 2, 3]), ms: 5 }, nothing);
        r.duelUnderstood(n);
        if (r.duel.game) r.duelResult(n, { take: r.duel.game.take, ms: Math.random() * 9000, early: Math.random() < 0.1, taps: [0, 1, 2, 3] });
      }
    }
  }, 1);
  for (let m = 0; m < matches; m++) {
    said.push([]);
    if (m === 0) await r.run(io); else { r.startNextMatch(io); while (r.state !== 'finished') await new Promise((ok) => setTimeout(ok, 5)); }
    await new Promise((ok) => setTimeout(ok, 60));
  }
  clearInterval(bots);
  r.dropMatch();
  return said;
}

(async () => {
  // ---- 1. Il copione ----------------------------------------------------------
  {
    const script = new HostScript();
    let doppie = 0; let zitto = 0;
    for (const mode of MODES) for (const key of Object.keys(LINES)) {
      const dette = new Set();
      for (let i = 0; i < 80; i++) {
        const l = script.say(key, { name: 'Marco', names: 'Marco e Sara', team: 'i Blu', word: 'x', answer: 'x', punti: '3 punti', giri: '3 giri' }, { mode });
        if (!l) { zitto++; continue; }
        if (dette.has(l.text)) doppie++;
        dette.add(l.text);
      }
    }
    check(doppie === 0 && zitto > 0, 'in una partita ogni battuta esce una volta sola, e finite quelle nuove il presentatore tace');
    script.newMatch();
    check(script.say('welcome', {}, { mode: 'unfiltered' }) !== null, 'alla partita dopo ricomincia');

    let prima = 0;
    for (let i = 0; i < 200; i++) {
      const s = new HostScript();
      const meta = Math.floor(LINES.welcome.unfiltered.length / 2);
      const vecchie = new Set(Array.from({ length: meta }, () => s.say('welcome', {}, { mode: 'unfiltered' }).text));
      s.newMatch();
      for (let k = 0; k < meta; k++) if (vecchie.has(s.say('welcome', {}, { mode: 'unfiltered' }).text)) prima++;
    }
    check(prima === 0, 'e da una partita all\'altra dice prima quelle che non avete ancora sentito');
    check(Object.keys(LINES).every((k) => MOODS[k] || ['tabooMove', 'tabooWaiting', 'impostorWaiting'].includes(k)), 'ogni momento ha la sua faccia');
  }

  // ---- 2. Partite intere, in ogni gioco ------------------------------------------
  const amici = ['Fabio', 'Giulia', 'Marco', 'Sara', 'Luca', 'Zorro99'];
  for (const [nome, settings] of [['Rush', { mode: 'rush' }], ['Classica', { mode: 'classic' }], ['Brainfighting', { mode: 'brainfighting', winningScore: 7 }], ['Impostore', { mode: 'impostor', impostorManches: 5, impostorGiri: 2 }], ['Tabù', { mode: 'taboo', tabooTurns: 8 }], ['Telepatia', { mode: 'telepatia', telepatiaManches: 8 }], ['Duello', { mode: 'duel', duelLife: 150 }]]) {
    const serata = await play({ hostMode: 'unfiltered', ...settings }, amici, 2);
    const bare = serata.map((lines) => lines.map((l) => amici.reduce((t, n) => t.split(n).join('*'), l.text)));
    const ripetute = bare.flatMap((texts) => texts.filter((t, i) => texts.indexOf(t) !== i && !/^Per (la|il) pross/.test(t)));
    const lines = serata.flat();
    check(ripetute.length === 0, `${nome}: due partite, ${bare.map((b) => b.length).join(' e ')} battute, nessuna ripetuta` + (ripetute.length ? ': ' + ripetute.slice(0, 3).join(' | ') : ''));
    check(lines.every((l) => l.text && !/[{}[\]|]|undefined|null/.test(l.text)), `${nome}: nel fumetto niente parti da riempire`);
    check(lines.every((l) => l.voice && l.voice.length && l.voice.every((id) => fs.existsSync(path.join(VOCE, id + '.mp3')))), `${nome}: ogni battuta ha la sua voce`);
  }

  // ---- 3. Ce n'è per tutti ------------------------------------------------------------
  {
    const r = new GameRoom('TEST', 'a', { hostMode: 'unfiltered' });
    amici.forEach((n) => r.addPlayer(n, n));
    const colpi = new Map(amici.map((n) => [n, 0]));
    for (let i = 0; i < 600; i++) {
      const fuori = amici.filter(() => Math.random() < 0.5);
      const v = r.nextVictim(fuori);
      if (v) colpi.set(v.id, colpi.get(v.id) + 1);
    }
    const n = [...colpi.values()];
    check(Math.max(...n) - Math.min(...n) <= 4, `le prese in giro si dividono tra tutti (${n.join(', ')} su 600)`);
  }

  // ---- 4. La voce ------------------------------------------------------------------------
  {
    const mute = [];
    every((t) => {
      for (const name of ['Marco', 'Giulia', 'Zxqwy']) for (const team of t.includes('{team}') ? ['gli Arancioni', 'i Blu'] : ['']) {
        const files = clipsFor(t, { name, team });
        if (!files || !files.every((id) => fs.existsSync(path.join(VOCE, id + '.mp3')))) mute.push(t);
      }
    });
    check(mute.length === 0, 'ogni battuta è registrata, al maschile e al femminile' + (mute.length ? ': ' + mute.slice(0, 3).join(' | ') : ''));
    const attese = JSON.parse(execFileSync('node', [path.join(__dirname, '..', 'strumenti', 'elenco-voci.js')], { maxBuffer: 1e8 }));
    check(Object.keys(attese.lines).every((id) => catalog.lines.includes(id)) && catalog.lines.length === Object.keys(attese.lines).length, 'e il catalogo corrisponde al copione (se no: python3 strumenti/voci.py)');
    const files = fs.readdirSync(VOCE);
    const mb = files.reduce((s, f) => s + fs.statSync(path.join(VOCE, f)).size, 0) / 1e6;
    check(files.every((f) => fs.readFileSync(path.join(VOCE, f)).subarray(0, 1)[0] === 0xff), 'i file non hanno intestazioni: si possono attaccare uno all\'altro');
    check(files.includes('x-eccomi.mp3') && mb < 40, `peso totale ${mb.toFixed(1)} MB in ${files.length} file`);

    check(spokenPart('{name}, sei mut(o|a).', true).text === 'Sei muta.' && spokenPart('{name}, sei mut(o|a).', false).text === 'Sei muto.', 'al femminile parla al femminile');
    check(knownName('fabio F.') === knownName('FABIO') && knownName('giulia99') && knownName('Giulia').f && !knownName('Zxqwy'), 'il nome si riconosce anche scritto a modo proprio');
    const [chi] = clipsFor(LINES.lobbyJoin.unfiltered[0], { name: 'Zxqwy' });
    check(catalog.strangers.call.includes(chi), 'chi ha un nome mai registrato viene chiamato in un altro modo');
  }

  // ---- 5. Limiti ------------------------------------------------------------------------------
  {
    const vietate = /\b(negr|froci|ricchion|finocch|handicapp|mongoloid|down\b|spastic|zingar|terron|ebre|dio (can|porc|bo)|porco dio|madonna (putt|troi)|suicid|ammazzat[ie]|stupr)/i;
    const brutte = [];
    every((t) => { if (vietate.test(t)) brutte.push(t); });
    check(brutte.length === 0, 'insulta chi gioca, non le categorie di persone' + (brutte.length ? ': ' + brutte.join(' | ') : ''));
    const pulite = [];
    every((t, key, mode) => { if (mode === 'family' && /cazz|merd|cul[oi]\b|stronz|cogl|cagar|puttan|vaffan/i.test(t)) pulite.push(t); });
    check(pulite.length === 0, 'quello educato resta educato');
  }

  console.log(failed ? `\n${failed} FALLITI` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
