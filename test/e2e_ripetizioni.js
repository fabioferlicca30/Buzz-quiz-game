// Test end-to-end della memoria della serata: server vero, browser veri, due stanze diverse e
// un riavvio del server in mezzo. Le domande già viste non devono tornare.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_ripetizioni.js

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');
const questionBank = require('../server/lib/QuestionBank');

const ROOT = path.join(__dirname, '..');
const PORT = 3461;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };

let serverLog = '';
function startServer() {
  const s = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } });
  s.stdout.on('data', (d) => { serverLog += d; });
  s.stderr.on('data', (d) => { serverLog += d; });
  return s;
}
const view = (page) => page.evaluate(() => ({
  question: document.getElementById('question-text')?.textContent || '',
  readyPanel: !document.getElementById('ready-panel').classList.contains('hidden'),
  canAnswer: [...document.querySelectorAll('.answer-btn')].some((b) => !b.disabled),
}));
async function waitFor(page, predicate, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) { const v = await view(page); if (predicate(v)) return v; await sleep(150); }
  return view(page);
}
const seenOf = (page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('quizparty:seen') || '{}')));

// Crea una stanza di sola Arte e gioca `n` domande. Restituisce i testi usciti.
async function playRoom(a, b, n) {
  await a.goto(URL);
  await a.fill('#input-nickname', 'Fabio');
  await a.click('#btn-goto-create');
  await a.click('#opt-mode [data-value="classic"]');
  await a.waitForSelector('.topic[data-value="Arte"]:visible');
  await a.click('.topic[data-value="Arte"]');
  await a.click('#btn-create-next');
  await a.click('#btn-create-confirm');
  await a.waitForSelector('#screen-lobby.active');
  const code = (await a.textContent('#lobby-code')).trim();
  await b.goto(URL);
  await b.fill('#input-nickname', 'Luca');
  await b.click('#btn-goto-join');
  await b.fill('#input-code', code);
  await b.click('#btn-join-confirm');
  await b.waitForSelector('#screen-lobby.active');
  await a.click('#btn-start-game');
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = await waitFor(a, (x) => x.canAnswer && x.question && !out.includes(x.question));
    out.push(v.question);
    for (const p of [a, b]) await p.locator('.answer-btn').first().click().catch(() => {});
    for (const p of [a, b]) await waitFor(p, (x) => x.readyPanel);
    if (i < n - 1) for (const p of [a, b]) await p.click('#btn-ready').catch(() => {});
  }
  return out;
}

(async () => {
  let server = startServer();
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const newPlayer = async (name) => {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('dialog', (d) => d.accept());
    return page;
  };
  try {
    const arte = questionBank.poolFor(['Arte']);
    const idOf = (text) => arte.find((q) => q.text === text)?.id;
    let a = await newPlayer('A');
    let b = await newPlayer('B');

    const prima = await playRoom(a, b, 3);
    const idPrima = prima.map(idOf);
    check(idPrima.every(Boolean), 'nella prima stanza escono domande di Arte');
    const [visteA, visteB] = [await seenOf(a), await seenOf(b)];
    check(idPrima.every((id) => visteA.includes(id) && visteB.includes(id)), 'i telefoni di tutti e due le ricordano');
    check(!JSON.stringify([visteA, visteB]).includes(' '), 'e ricordano solo i codici, non testi né risposte');

    // Prova decisiva: Luca (che NON crea la stanza) ha già visto tutta Arte tranne 4 domande.
    // Il server viene riavviato, quindi l'unica memoria rimasta è quella dei telefoni.
    const libere = arte.map((q) => q.id).filter((id) => !idPrima.includes(id)).slice(0, 4);
    await b.evaluate((ids) => {
      const m = {}; ids.forEach((id) => { m[id] = Date.now() - 3600000; });
      localStorage.setItem('quizparty:seen', JSON.stringify(m));
    }, arte.map((q) => q.id).filter((id) => !libere.includes(id)));
    await a.click('body').catch(() => {});
    server.kill('SIGKILL');
    await sleep(500);
    server = startServer();
    await sleep(1500);
    for (const p of [a, b]) await p.evaluate(() => { sessionStorage.clear(); localStorage.removeItem('quizparty:session'); });

    const seconda = (await playRoom(a, b, 4)).map(idOf);
    check(seconda.length === 4 && seconda.every((id) => libere.includes(id)), `stanza nuova dopo un riavvio: escono proprio le 4 domande mai viste (${seconda.join(', ')})`);
    check(new Set([...idPrima, ...seconda]).size === 7, 'sette domande in due stanze, sette diverse');
    check(errors.length === 0, 'nessun errore nel browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
    check(!/Error|Errore/.test(serverLog), 'nessun errore del server' + (/Error|Errore/.test(serverLog) ? ': ' + serverLog.slice(0, 400) : ''));
  } catch (err) {
    check(false, 'la prova si è fermata: ' + err.message.slice(0, 400));
  } finally {
    await browser.close();
    server.kill('SIGKILL');
  }
  console.log(failed ? `\n${failed} FALLITI` : '\nTutto a posto');
  process.exit(failed ? 1 : 0);
})();
