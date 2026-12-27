// Test end-to-end della voce del presentatore, con le registrazioni vere suonate davvero dal browser
// (senza altoparlanti: contano i tempi, chi parla e quando tace) e col permesso di suonare che
// arriva solo dopo un tocco, come sui telefoni.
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

// Annota ogni battuta suonata: quando comincia, quando finisce e come, e cosa c'era nel fumetto.
const ORECCHIO = () => {
  window.__detto = []; window.__sblocchi = 0;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function ascolta() {
    if (this.src.startsWith('data:')) { window.__sblocchi += 1; return play.call(this); }
    const riga = { fumetto: document.getElementById('host-text').textContent, from: Date.now(), to: null, come: null, durata: null, errore: null };
    window.__detto.push(riga);
    const fine = () => { if (!riga.to && window.__detto[window.__detto.length - 1] === riga) { riga.to = Date.now(); riga.come = this.ended ? 'finita' : 'interrotta'; } };
    this.addEventListener('pause', fine, { once: true });
    return play.call(this).then(() => { riga.durata = this.duration; }, (err) => { riga.errore = err.name; throw err; });
  };
};

(async () => {
  const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), TABOO_SECONDS: '8' } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=document-user-activation-required'] });
  const errors = [];
  const pages = [];
  const phone = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    await ctx.addInitScript(ORECCHIO);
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

  const talking = (page) => page.evaluate(() => { const r = window.__detto[window.__detto.length - 1]; return Boolean(r && r.durata && !r.to); });

  try {
    const a = await phone('Fabio');
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="rush"]');
    await a.click('#btn-create-next');
    check(await a.evaluate(() => document.querySelector('#opt-hostmode .active').dataset.value) === 'unfiltered', 'di base il presentatore è quello sboccato');
    await a.locator('#opt-hostmode').scrollIntoViewIfNeeded();
    await shot(a, 'v0-scelta');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = (await a.textContent('#lobby-code')).trim();
    for (const n of ['Giulia', 'Marco', 'Sara']) {
      const p = await phone(n);
      await p.click('#btn-goto-join'); await p.fill('#input-code', code); await p.click('#btn-join-confirm');
      await p.waitForSelector('#screen-lobby.active');
      if (n === 'Giulia') { await until(() => talking(a)); await shot(a, 'v1-sala'); }
    }
    const [, b, c, d] = pages;
    check(await label(a) === 'Il presentatore parla da qui' && await label(b) === 'Presentatore muto su questo telefono', 'di base parla solo il telefono di chi ha creato la stanza');
    const saluto = (await said(a))[0];
    check(saluto && saluto.durata > 1 && !saluto.errore && /^Giulia/.test(saluto.fumetto), `chi entra in sala d'attesa viene accolto a modo suo, a voce («${saluto && saluto.fumetto}»)`);
    check(!(await said(b)).length && await b.locator('#host-bubble').isVisible(), 'sugli altri telefoni resta solo il fumetto');

    // ---- Battute in fila ------------------------------------------------------------
    await a.click('#btn-start-game');
    await all('screen-game');
    await until(() => a.locator('.answer-btn:not(:disabled)').first().isVisible());
    for (const p of pages) await p.click('.answer-btn[data-idx="0"]');
    await until(() => a.locator('#ready-panel').isVisible());
    await sleep(10000);
    const righe = await said(a);
    check(righe.length >= 2 && righe.every((r, i) => !i || r.from >= righe[i - 1].to), `le battute vanno in fila, senza parlarsi sopra (${righe.map((r) => r.fumetto.slice(0, 24) + " " + (r.durata || 0).toFixed(1) + "s").join(" | ")})`);
    check(righe.every((r) => !r.errore && (!r.to || r.come === 'finita')), 'e nessuna resta a metà');
    check(new Set(righe.map((r) => r.fumetto)).size === righe.length, 'il fumetto cambia quando comincia a dirle, e sono tutte diverse');
    const reali = righe.filter((r) => r.to);
    check(reali.every((r) => Math.abs((r.to - r.from) / 1000 - r.durata) < 0.8), 'ognuna dura quanto la sua registrazione: nome e frase sono un pezzo solo');

    // ---- Accendere e spegnere -------------------------------------------------------------
    await a.click('#btn-exit-toggle');
    await sleep(250);
    await shot(a, 'v2-menu');
    await a.click('#exit-menu [data-voice]');
    await menu(b, '#exit-menu [data-voice]');
    check(await until(async () => (await said(b)).some((r) => /Eccomi/.test(r.fumetto) && r.durata > 1)), 'si può spostare la voce su un altro telefono, che lo conferma parlando');
    await d.route('**/voce/*.mp3', (r) => r.abort());
    await menu(d, '#exit-menu [data-voice]');
    await sleep(700);
    check(!(await said(d)).length && await d.locator('#host-bubble').isVisible() && /Eccomi/.test(await d.textContent('#host-text')), 'se una registrazione non arriva resta il fumetto, e si gioca lo stesso');
    await a.reload();
    await until(async () => (await a.evaluate(() => document.body.dataset.screen)) === 'screen-game');
    check(await a.evaluate(() => document.querySelector('#exit-menu [data-voice]').getAttribute('aria-pressed')) === 'false', 'e la scelta resta anche ricaricando la pagina');
    for (const p of [b, c, d]) { if (await p.locator('#btn-ready').isVisible() && await p.locator('#btn-ready').isEnabled()) await p.click('#btn-ready'); }
    const prima = (await said(b)).length;
    await until(async () => (await said(b)).length > prima, 25000);
    check((await said(b)).length > prima && !(await said(a)).length, 'da lì in poi parla solo quello');

    // ---- Uscire, e il Tabù ------------------------------------------------------------------
    await until(() => talking(b), 25000);
    await menu(b, '#btn-leave-match');
    await b.waitForSelector('#screen-outside.active');
    check(await b.evaluate(() => window.__detto[window.__detto.length - 1].come) === 'interrotta', 'uscendo dalla partita smette subito');
    for (const p of [c, d]) { await menu(p, '#btn-leave-match'); await p.waitForSelector('#screen-outside.active'); }
    await a.waitForSelector('#pause-panel:not(.hidden)');
    await a.click('#btn-pause-leave');
    await a.waitForSelector('#btn-change-pause:visible');
    await a.click('#btn-change-pause');
    await a.click('#opt-mode [data-value="taboo"]');
    await a.click('#btn-create-confirm');
    await all('screen-lobby');
    check(await label(b) === 'Il presentatore parla da qui', 'cambiando gioco la voce resta dove l\'avete messa');
    const primaTabu = (await said(b)).length;
    await a.click('#btn-start-game');
    const chi = await until(async () => { for (const p of pages) if (await p.locator('#btn-taboo-start').isVisible()) return p; return null; }, 20000);
    const parlava = await until(async () => (await said(b)).length > primaTabu && await talking(b), 8000);
    await chi.click('#btn-taboo-start');
    check(parlava && await until(async () => await b.evaluate(() => window.__detto[window.__detto.length - 1].come === 'interrotta' && !document.getElementById('mascot').classList.contains('talking')), 1500), 'nel Tabù tace appena comincia il turno: deve parlare chi spiega');
    const muto = (await said(b)).length;
    await sleep(4000);
    check((await said(b)).length === muto, 'e resta zitto per tutto il turno');
    check(await until(async () => (await said(b)).length > muto && await talking(b), 9000), `poi commenta com'è andata, a voce («${(await said(b)).pop().fumetto}»)`);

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
