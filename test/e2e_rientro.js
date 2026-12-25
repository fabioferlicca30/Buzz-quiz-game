// Test end-to-end del rientro col nome: ogni "telefono" è un browser nuovo, senza memoria della
// partita, come chi riapre il link da un altro dispositivo. Partite aperte, stanze col codice,
// telefono spento di colpo, uscita voluta, tutti scollegati. Prova anche il tempo per rispondere.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_rientro.js        (con FOTO=cartella salva anche le schermate)

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 3467;
const URL = `http://localhost:${PORT}`;
const GRACE = 6000; // la tolleranza, accorciata per non aspettare un minuto a ogni prova
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await sleep(100); }
  return v;
}

(async () => {
  const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), RECONNECT_GRACE_MS: String(GRACE) } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  let question = ''; // l'ultima conferma mostrata dal browser
  const phone = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('dialog', (d) => { question = d.message(); d.accept(); });
    await page.goto(URL);
    await page.fill('#input-nickname', name);
    return page;
  };
  const off = (page) => page.context().close(); // chiude il browser, memoria compresa
  const shot = async (page, name) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png') }); };
  const screenOf = (page) => page.evaluate(() => document.body.dataset.screen);
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent, id);
  const on = (page, screen) => until(async () => (await screenOf(page)) === screen);
  const withCode = async (page, code) => { await page.click('#btn-goto-join'); await page.fill('#input-code', code); await page.click('#btn-join-confirm'); };
  const create = async (page, { mode = 'classic', seconds = '10', open = false } = {}) => {
    await page.click('#btn-goto-create');
    await page.click(`#opt-mode [data-value="${mode}"]`);
    await page.click('#btn-create-next');
    if (mode !== 'brainfight') await page.click(`#opt-seconds [data-value="${seconds}"]`);
    if (open) await page.click('#opt-visibility [data-value="public"]');
  };
  const code = async (page) => (await page.textContent('#lobby-code')).trim();

  try {
    // ---- 1. Il tempo per rispondere ----------------------------------------------
    const a = await phone('Ada');
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="brainfight"]');
    await a.click('#btn-create-next');
    check(!(await a.locator('#opt-seconds').isVisible()), 'nel Brainfighting il tempo per rispondere non si sceglie');
    await a.click('#btn-create-back'); await a.click('#btn-create-back'); await a.click('#btn-create-back');
    await create(a, { seconds: '20', open: true });
    check((await a.locator('#opt-seconds .seg-btn').allTextContents()).join() === '10,20,30', 'nella Classica si sceglie: 10, 20 o 30 secondi');
    await a.locator('#opt-seconds').scrollIntoViewIfNeeded();
    await sleep(250);
    await shot(a, 'q1-tempo');
    await a.click('#btn-create-confirm');
    await on(a, 'screen-lobby');
    check(/20 secondi a domanda/.test(await text(a, 'lobby-settings')), 'e in sala d\'attesa si legge');
    const b = await phone('Bruno');
    await b.click('#btn-goto-public');
    await b.click('.lobby-item button');
    await on(b, 'screen-lobby');
    let f = await phone('Fabio');
    await f.click('#btn-goto-public');
    check((await f.locator('.lobby-item button').textContent()) === 'Unisciti' && await f.locator('.lobby-item.mine').count() === 0, 'dove non c\'era mai stato, Fabio può solo unirsi');
    await f.click('.lobby-item button');
    await on(f, 'screen-lobby');
    const g = await phone('fabio');
    await g.click('#btn-goto-public');
    await g.click('.lobby-item button');
    check(await until(async () => /c'è già Fabio/.test(await text(g, 'toast'))), 'un secondo Fabio nella stessa stanza deve cambiare nome');

    await a.click('#btn-start-game');
    await on(f, 'screen-game');
    await until(() => text(f, 'question-text'));
    await sleep(12000);
    check(!(await a.locator('#ready-panel').isVisible()) && await a.locator('.answer-btn').first().isEnabled(), 'dopo 12 secondi la domanda è ancora aperta');

    // ---- 2. Fabio perde il telefono e torna da un altro, col suo nome ------------------
    await off(f);
    const giulio = await phone('Giulio');
    await giulio.click('#btn-goto-public');
    check(await until(async () => /Nessuna partita aperta/.test(await text(giulio, 'public-list'))), 'a chi non c\'era la partita in corso non compare');
    await shot(giulio, 'q2-vuoto');
    await g.reload();
    await g.fill('#input-nickname', 'Fabio');
    await g.click('#btn-goto-public');
    await g.waitForSelector('.lobby-item.mine');
    check(/Torneo: domanda 1 di 10/.test(await text(g, 'public-list')) && /2 giocatori/.test(await text(g, 'public-list')), 'a Fabio sì, con il punto a cui è arrivata');
    await shot(g, 'q3-elenco');
    await g.click('.lobby-item.mine button');
    check(await on(g, 'screen-game'), 'e rientra dritto in partita');
    check((await text(g, 'question-text')) === (await text(a, 'question-text')) && await g.locator('.answer-btn').first().isEnabled(), 'sulla stessa domanda, a cui può rispondere');
    for (const p of [a, b, g]) await p.click('.answer-btn[data-idx="0"]');
    check(await until(() => a.locator('#ready-panel').isVisible()), 'e il gioco conta anche la sua risposta');
    f = g;

    // ---- 3. Telefono spento di colpo: per il server risulta ancora collegato ---------------
    const cdp = await f.context().newCDPSession(f);
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.pause');
    cdp.send('Runtime.evaluate', { expression: '1' }).catch(() => {});
    const h = await phone('Fabio');
    await h.click('#btn-goto-public');
    check(Boolean(await h.waitForSelector('.lobby-item.mine', { timeout: 6000 }).catch(() => null)), 'il telefono di prima non risponde: la partita compare lo stesso, in pochi secondi');
    await h.click('.lobby-item.mine button');
    check(await on(h, 'screen-game'), 'e si rientra');
    await off(f);

    // ---- 4. Uscita voluta dalla stanza, e ripensamento ----------------------------------------
    await h.click('#btn-exit-toggle');
    await h.click('#btn-leave-session');
    await on(h, 'screen-home');
    check(/Partite aperte.*stesso nome: Fabio/.test(question), 'uscendo si legge come tornare');
    await h.fill('#input-nickname', 'fabio');
    await h.click('#btn-goto-public');
    await h.click('.lobby-item.mine button');
    check(await on(h, 'screen-game'), 'anche chi era uscito dalla stanza ci torna, e "fabio" va bene come "Fabio"');
    check(await until(async () => (await a.locator('#mini-scoreboard').textContent()).split('Fabio').length === 2), 'in classifica c\'è una volta sola');
    for (const p of [a, b, h]) await off(p);

    // ---- 5. Stanza col codice, in due, e uno cade -------------------------------------------------
    const c = await phone('Carla');
    await create(c);
    await c.click('#btn-create-confirm');
    await on(c, 'screen-lobby');
    const codice = await code(c);
    let d = await phone('Dario');
    await withCode(d, codice);
    await on(d, 'screen-lobby');
    await c.click('#btn-start-game');
    await on(d, 'screen-game');
    await off(d);
    check(await until(() => c.locator('#pause-panel').isVisible(), GRACE + 6000), 'in due, se uno cade e non torna la partita si ferma');
    check(/Dario si è disconnesso: può rientrare con lo stesso nome/.test(await text(c, 'pause-text')) && (await text(c, 'btn-pause-goon')) === 'Continua senza Dario', 'chi è rimasto sa perché, e può andare avanti');
    await shot(c, 'q4-caduto');
    d = await phone('Dario');
    await d.click('#btn-goto-public');
    check(await until(async () => /si rientra da "Ho un codice"/.test(await text(d, 'public-list'))), 'tra le partite aperte quella col codice non c\'è');
    await d.click('#btn-public-back');
    await giulio.reload();
    await giulio.fill('#input-nickname', 'Giulio');
    await withCode(giulio, codice);
    check(await until(async () => /usa lo stesso nome di prima/.test(await text(giulio, 'join-error'))), 'col codice ma con un nome nuovo non si entra');
    await shot(giulio, 'q5-codice');
    await withCode(d, codice);
    check(await on(d, 'screen-game') && await until(async () => !(await c.locator('#pause-panel').isVisible())), 'con lo stesso nome sì, e la partita riparte');

    // ---- 6. Si scollegano tutti e tornano dopo un pezzo ----------------------------------------------
    await off(c); await off(d);
    await sleep(GRACE + 2000);
    const c2 = await phone('Carla');
    await withCode(c2, codice);
    check(await on(c2, 'screen-outside') && (await text(c2, 'outside-title')) === 'Partita in pausa', 'senza nessuno la partita ha aspettato, in pausa');
    check(await until(() => c2.locator('#btn-resume-match').isVisible()) && /Dario\s*disconnesso/.test(await text(c2, 'outside-players')), 'Carla può riprenderla, e vede che Dario manca ancora');
    await shot(c2, 'q6-pausa');
    const d2 = await phone('Dario');
    await withCode(d2, codice);
    await on(d2, 'screen-outside');
    await c2.click('#btn-resume-match');
    check(await on(c2, 'screen-game') && await on(d2, 'screen-game'), 'tornato anche lui, si riprende');

    check(errors.length === 0, 'nessun errore nel browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
    check(!/Error|Errore/.test(log), 'nessun errore del server' + (/Error|Errore/.test(log) ? ': ' + log.slice(0, 500) : ''));
  } catch (err) {
    check(false, 'la prova si è fermata: ' + err.message.slice(0, 500));
  } finally {
    await browser.close();
    server.kill('SIGKILL');
  }
  console.log(failed ? `\n${failed} FALLITI` : '\nTutto a posto');
  process.exit(failed ? 1 : 0);
})();
