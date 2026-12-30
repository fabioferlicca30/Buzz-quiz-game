// Test end-to-end della Telepatia: in due (menu, parole, scoperta insieme, verdetto) e in quattro, a
// coppie. Con FOTO=cartella salva anche le schermate.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_telepatia.js

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const PORT = 3473;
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

(async () => {
  const server = spawn('node', ['server/server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT) } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const pages = [];
  const names = ['Fabio', 'Giulia', 'Marco', 'Sara'];
  const shot = async (page, name, fullPage = false) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png'), fullPage }); };
  const text = (p, sel) => p.textContent(sel).then((t) => t.trim());
  const screen = (p) => p.evaluate(() => document.querySelector('.screen.active').id);
  const cartelli = (p) => p.evaluate(() => [...document.querySelectorAll('#tele-duo .tele-word')].map((w) => w.textContent));
  const enter = async (name, code) => {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(URL);
    await page.fill('#input-nickname', name);
    if (code) { await page.click('#btn-goto-join'); await page.fill('#input-code', code); await page.click('#btn-join-confirm'); await page.waitForSelector('#screen-lobby.active'); }
    pages.push(page);
    return page;
  };
  const scrive = async (p, w) => { await p.waitForSelector('#tele-send:visible'); await p.fill('#tele-input', w); await p.click('#tele-send'); };
  const scrivibile = (p) => p.locator('#tele-send').isVisible();
  const pronti = async () => { for (const p of pages) if (await p.locator('#btn-ready').isVisible()) await p.click('#btn-ready', { timeout: 1000 }).catch(() => {}); };

  try {
    // ---- 1. In due ----------------------------------------------------------------
    const a = await enter('Fabio');
    await a.click('#btn-goto-create');
    await sleep(300);
    await shot(a, 'e0-menu');
    check(await a.evaluate(() => { const k = document.querySelector('#opt-mode [data-value="telepatia"]').getBoundingClientRect(); return k.bottom <= window.innerHeight && k.top > 0; }), 'la modalità nuova si vede nel menu senza scorrere');
    await a.click('#opt-mode [data-value="telepatia"]');
    await a.waitForSelector('#opt-tele-seconds:visible');
    check(await text(a, '#opt-tele-seconds .active') === '30' && await text(a, '#opt-tele-manches .active') === '5' && !(await a.locator('#opt-giri').isVisible()), 'si scelgono secondi e manche');
    await shot(a, 'e1-scelte', true);
    await a.click('#opt-tele-manches [data-value="3"]');
    await a.click('#opt-tele-seconds [data-value="20"]');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = await text(a, '#lobby-code');
    const b = await enter('Giulia', code);
    check(/3 manche, 20 secondi a tentativo/.test(await text(b, '#lobby-settings')) && !/coppie/.test(await text(b, '#lobby-settings')), 'in sala d\'attesa si legge come si gioca');
    await a.click('#btn-start-game');
    await until(async () => await scrivibile(a) && await scrivibile(b));
    const start = await cartelli(a);
    check(start.length === 2 && (await cartelli(b)).join() === start.join(), `le stesse due parole su tutti e due i telefoni (${start.join(' + ')})`);
    await sleep(700);
    check(await a.evaluate(() => { const r = document.getElementById('tele-send').getBoundingClientRect(); return window.scrollY === 0 && r.bottom <= window.innerHeight; }), 'parole, casella e pulsante stanno sullo schermo senza scorrere');
    await shot(a, 'e2-parole');
    await scrive(a, start[0]);
    await until(async () => await text(a, '#tele-error'));
    check(/già uscita/.test(await text(a, '#tele-error')), 'una parola già sullo schermo non vale');
    await scrive(a, 'Napoli');
    await a.waitForSelector('#tele-edit:visible');
    await until(async () => /Giulia/.test(await text(a, '#tele-status')));
    check(await text(a, '#tele-status') === 'Si aspetta Giulia' && !/Napoli/.test(await b.evaluate(() => document.body.innerText)), 'si vede chi si aspetta, non cosa ha scritto l\'altro');
    await shot(a, 'e3-pronto');
    await a.reload();
    await a.waitForSelector('#tele-edit:visible');
    check(await a.inputValue('#tele-input') === 'Napoli', 'ricaricando la pagina la sua parola è ancora lì');
    await scrive(b, 'Agosto');
    await until(async () => (await cartelli(b)).sort().join() === 'Agosto,Napoli');
    check(/Niente da fare/.test(await text(b, '#question-text')) && /Fabio/.test(await text(b, '#tele-duo')), 'si scoprono insieme, col nome di chi le ha scritte');
    await sleep(700);
    await shot(b, 'e4-scoperte');
    await until(async () => await scrivibile(a) && await scrivibile(b));
    check((await cartelli(a)).sort().join() === 'Agosto,Napoli' && /vale 7 punti/.test(await text(a, '#tele-hint')), 'e diventano loro le parole da unire');
    await scrive(a, 'Vacanza'); await scrive(b, 'Vacanze');
    await until(async () => /Telepatia!/.test(await text(a, '#question-text')));
    await sleep(600);
    await shot(a, 'e5-trovata');
    check((await a.locator('#tele-duo .tele-card.found').count()) === 2, 'trovata: i due cartelli diventano verdi');
    await until(async () => a.locator('#btn-ready').isVisible());
    check(/Trovata in 2 tentativi/.test(await text(a, '#question-text')) && /7 punti a Fabio e Giulia|7 punti a Giulia e Fabio/.test(await text(a, '#tele-hint')), `l'esito della manche: ${await text(a, '#tele-hint')}`);
    await sleep(600);
    await shot(a, 'e6-esito');
    await pronti();
    for (let m = 2; m <= 3; m++) {
      await until(async () => await scrivibile(a) && await scrivibile(b) && new RegExp(`Manche ${m}/3`).test(await text(a, '#game-progress')));
      await scrive(a, 'Parola' + m); await scrive(b, 'parola' + m);
      await until(async () => a.locator('#btn-ready').isVisible());
      await pronti();
    }
    await until(async () => await screen(a) === 'screen-final');
    check(/Telepatia pura: 100%/.test(await text(a, '#final-winner')) && /3 volte su 3/.test(await text(a, '#final-note')), `il verdetto: ${await text(a, '#final-winner')}. ${await text(a, '#final-note')}`);
    await sleep(4500);
    await shot(a, 'e7-finale', true);

    // ---- 2. In quattro, a coppie -------------------------------------------------------
    for (const n of names.slice(2)) {
      const p = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
      p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
      pages.push(p); await p.goto(URL); await p.fill('#input-nickname', n);
    }
    await a.click('#btn-change-final');
    await a.click('#opt-mode [data-value="telepatia"]');
    await a.click('#btn-create-confirm');
    await until(async () => await screen(a) === 'screen-lobby');
    for (const p of pages.slice(2)) { await p.click('#btn-goto-join'); await p.fill('#input-code', code); await p.click('#btn-join-confirm'); await p.waitForSelector('#screen-lobby.active'); }
    await until(async () => /a coppie/.test(await text(a, '#lobby-settings')));
    check(/a coppie/.test(await text(a, '#lobby-settings')), 'in quattro si gioca a coppie, e la sala d\'attesa lo dice');
    await a.click('#btn-start-game');
    await until(async () => { for (const p of pages) if (!(await scrivibile(p))) return false; return true; });
    const compagno = (await text(a, '#tele-hint')).match(/coppia con (\w+)/)[1];
    const mio = pages[names.indexOf(compagno)];
    const altri = pages.filter((p) => p !== a && p !== mio);
    check(/Partono dalle stesse/.test(await text(a, '#tele-others')), `ognuno sa con chi è (Fabio con ${compagno}) e vede l'altra coppia`);
    await scrive(a, 'Sole'); await scrive(mio, 'Sole'); await scrive(altri[0], 'Alba'); await scrive(altri[1], 'Cometa');
    await until(async () => await scrivibile(altri[0]));
    check(!(await scrivibile(a)) && /già arrivati/.test(await text(a, '#question-text')), 'chi si è trovato guarda gli altri');
    await shot(a, 'e8-aspetto');
    await sleep(500);
    await shot(altri[0], 'e9-coppie');
    await scrive(altri[0], 'Sole');
    await until(async () => await text(altri[0], '#tele-error'));
    check(/già uscita/.test(await text(altri[0], '#tele-error')), 'e la sua parola non si può copiare');
    await scrive(altri[0], 'Bassotto'); await scrive(altri[1], 'Bassotti');
    await until(async () => a.locator('#btn-ready').isVisible());
    await sleep(500);
    await shot(a, 'e10-esito4', true);
    const classifica = await a.evaluate(() => [...document.querySelectorAll('#mini-scoreboard .row')].map((r) => r.querySelector('.pts-delta').textContent).join());
    check(classifica === '+8,+8,+7,+7', `i punti di ciascuno (${classifica})`);
    for (const p of pages) check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'tutto sta nella larghezza del telefono');

    check(errors.length === 0, 'nessun errore nel browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
    check(!/Error|Errore/.test(log), 'nessun errore del server' + (/Error|Errore/.test(log) ? ': ' + log.slice(0, 500) : ''));
  } catch (err) {
    check(false, 'la prova si è fermata: ' + err.message.slice(0, 500));
    for (const [i, p] of pages.entries()) await shot(p, 'errore-' + i).catch(() => {});
  } finally {
    await browser.close();
    server.kill('SIGKILL');
  }
  console.log(failed ? `\n${failed} FALLITI` : '\nTutto a posto');
  process.exit(failed ? 1 : 0);
})();
