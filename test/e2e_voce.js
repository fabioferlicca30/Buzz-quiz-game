// Test end-to-end della voce del presentatore. Il browser di prova non ha voci, quindi se ne mette
// una finta che annota cosa dice e quando: si controlla chi parla, che non si parli sopra, che
// taccia quando deve. Come suona davvero si può sentire solo su un telefono.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_voce.js        (con FOTO=cartella salva anche le schermate)

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 3469;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await sleep(60); }
  return v;
}

// La voce finta: ogni frase dura `window.__durata` ms. In __detto resta il registro.
const VOCE = (voci) => {
  window.__detto = []; window.__durata = 4000; window.__tagliate = 0;
  let now = null; const coda = [];
  const next = () => {
    if (now || !coda.length) return;
    now = coda.shift();
    const u = now;
    const riga = { text: u.text, volume: u.volume, voice: u.voice && u.voice.name, pitch: u.pitch, from: Date.now(), to: null, fumetto: document.getElementById('host-text').textContent };
    if (u.volume !== 0) window.__detto.push(riga);
    u.__t = setTimeout(() => { riga.to = Date.now(); now = null; if (u.onend) u.onend(); next(); }, u.volume === 0 ? 1 : window.__durata);
  };
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: function U(text) { this.text = text; this.volume = 1; this.rate = 1; this.pitch = 1; this.voice = null; } });
  Object.defineProperty(window, 'speechSynthesis', { value: {
    getVoices: () => voci,
    speak: (u) => { coda.push(u); next(); },
    cancel: () => { coda.length = 0; if (now) { clearTimeout(now.__t); window.__tagliate += now.volume === 0 ? 0 : 1; const u = now; now = null; setTimeout(() => u.onerror && u.onerror({ error: 'canceled' }), 0); } },
  } });
};
const ITALIANE = [{ name: 'Samantha', lang: 'en-US' }, { name: 'Rocko', lang: 'it-IT' }, { name: 'Alice', lang: 'it-IT' }, { name: 'Luca', lang: 'it_IT' }];

(async () => {
  const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const pages = [];
  const phone = async (name, voci = ITALIANE) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    await ctx.addInitScript(VOCE, voci);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(URL);
    await page.fill('#input-nickname', name);
    pages.push(page);
    return page;
  };
  const shot = async (page, name) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png') }); };
  const said = (page) => page.evaluate(() => window.__detto);
  const label = (page) => page.evaluate(() => document.querySelector('#screen-lobby [data-voice]').textContent.trim());
  const all = (screen) => until(async () => { for (const p of pages) if (await p.evaluate(() => document.body.dataset.screen) !== screen) return false; return true; });
  const menu = async (page, id) => { await page.click('#btn-exit-toggle'); await page.click(id); };

  try {
    const a = await phone('Fabio');
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="rush"]');
    await a.click('#btn-create-next');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = (await a.textContent('#lobby-code')).trim();
    for (const [n, v] of [['Giulia'], ['Marco', [{ name: 'Samantha', lang: 'en-US' }]], ['Sara']]) {
      const p = await phone(n, v);
      await p.click('#btn-goto-join'); await p.fill('#input-code', code); await p.click('#btn-join-confirm');
      await p.waitForSelector('#screen-lobby.active');
    }
    const [, b, c, d] = pages;
    check(await label(a) === 'Il presentatore parla da qui' && await label(b) === 'Presentatore muto su questo telefono', 'di base parla solo il telefono di chi ha creato la stanza');
    await shot(a, 'v1-sala');
    await c.click('#screen-lobby [data-voice]');
    check(/non ha una voce italiana/.test(await c.textContent('#toast')) && !(await said(c)).length, 'senza una voce italiana lo dice, invece di leggere con quella inglese');

    // ---- Battute in fila ------------------------------------------------------------
    await a.click('#btn-start-game');
    await all('screen-game');
    await until(async () => (await said(a)).length >= 1);
    const primo = (await said(a))[0];
    check(primo.voice === 'Luca' && primo.pitch > 1, `parla con la voce italiana migliore che trova (${primo.voice})`);
    check(primo.text === primo.fumetto, 'il fumetto mostra quello che sta dicendo');
    check(!(await said(b)).length && await b.locator('#host-bubble').isVisible(), 'sugli altri telefoni resta solo il fumetto');
    await until(() => a.locator('.answer-btn:not(:disabled)').first().isVisible());
    for (const p of pages) await p.click('.answer-btn[data-idx="0"]');
    await until(() => a.locator('#ready-panel').isVisible());
    await sleep(9000);
    const righe = await said(a);
    check(righe.length >= 2 && righe.every((r, i) => !i || r.from >= righe[i - 1].to), `le battute vanno in fila, senza parlarsi sopra (${righe.length})`);
    check(righe.every((r) => r.text === r.fumetto) && await a.evaluate(() => window.__tagliate) === 0, 'e il fumetto cambia quando comincia a dirle');

    // ---- Accendere e spegnere -------------------------------------------------------------
    await a.click('#btn-exit-toggle');
    await sleep(250);
    await shot(a, 'v2-menu');
    await a.click('#exit-menu [data-voice]');
    await menu(b, '#exit-menu [data-voice]');
    check(await until(async () => /Eccomi/.test((await said(b)).map((r) => r.text).join())), 'si può spostare la voce su un altro telefono, che lo conferma parlando');
    await a.reload();
    await until(async () => (await a.evaluate(() => document.body.dataset.screen)) === 'screen-game');
    check(await a.evaluate(() => document.querySelector('#exit-menu [data-voice]').getAttribute('aria-pressed')) === 'false', 'e la scelta resta anche ricaricando la pagina');
    for (const p of [b, c, d, a]) { if (await p.locator('#btn-ready').isVisible() && await p.locator('#btn-ready').isEnabled()) await p.click('#btn-ready'); }
    const prima = (await said(b)).length;
    await until(async () => (await said(b)).length > prima, 25000);
    check((await said(b)).length > prima && !(await said(a)).length, 'da lì in poi parla solo quello');

    // ---- Uscire, e il Tabù ------------------------------------------------------------------
    await b.evaluate(() => { window.__durata = 60000; });
    const quante = (await said(b)).length;
    await until(async () => (await said(b)).length > quante, 25000);
    await menu(b, '#btn-leave-match');
    await b.waitForSelector('#screen-outside.active');
    check(await b.evaluate(() => window.__tagliate) === 1, 'uscendo dalla partita smette subito');
    for (const p of [c, d]) { await menu(p, '#btn-leave-match'); await p.waitForSelector('#screen-outside.active'); }
    await a.waitForSelector('#pause-panel:not(.hidden)');
    await a.click('#btn-pause-leave');
    await a.waitForSelector('#btn-change-pause:visible');
    await a.click('#btn-change-pause');
    await a.click('#opt-mode [data-value="taboo"]');
    await a.click('#btn-create-confirm');
    await all('screen-lobby');
    check(await label(b) === 'Il presentatore parla da qui', 'cambiando gioco la voce resta dove l\'avete messa');
    await a.click('#btn-start-game');
    const chi = await until(async () => { for (const p of pages) if (await p.locator('#btn-taboo-start').isVisible()) return p; return null; }, 20000);
    await b.evaluate(() => { window.__prima = window.__tagliate; });
    const parlava = await b.evaluate(() => { const r = window.__detto[window.__detto.length - 1]; return !r.to; });
    await chi.click('#btn-taboo-start');
    check(parlava && await until(async () => await b.evaluate(() => window.__tagliate > window.__prima && !document.getElementById('mascot').classList.contains('talking'))), 'nel Tabù tace appena comincia il turno: deve parlare chi spiega');

    check(errors.length === 0, 'nessun errore nel browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
    check(!/Error|Errore/.test(log), 'nessun errore del server');
  } catch (err) {
    check(false, 'la prova si è fermata: ' + err.message.slice(0, 500));
  } finally {
    await browser.close();
    server.kill('SIGKILL');
  }
  console.log(failed ? `\n${failed} FALLITI` : '\nTutto a posto');
  process.exit(failed ? 1 : 0);
})();
