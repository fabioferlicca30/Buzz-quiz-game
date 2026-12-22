// Test end-to-end di home, creazione della partita e festa finale, col browser vero.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_menu.js

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const PORT = 3460;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };

(async () => {
  const server = spawn('node', ['server/server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT) } });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  // Un telefono piccolo apposta: è lì che le cose finiscono sotto la barra o fuori dal bordo.
  const page = await (await browser.newContext({ viewport: { width: 360, height: 640 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const step = () => page.getAttribute('#screen-create', 'data-step');
  const tiles = () => page.$$eval('#screen-create .topic', (els) => els.map((e) => e.dataset.value));
  const on = () => page.$$eval('#screen-create .topic.active', (els) => els.map((e) => e.dataset.value));
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  // L'elemento, una volta scorso fino in fondo, sta sopra la barra fissa?
  const clearOfBar = (sel) => page.evaluate((s) => {
    window.scrollTo(0, document.body.scrollHeight);
    return document.querySelector(s).getBoundingClientRect().bottom <= document.getElementById('create-bar').getBoundingClientRect().top;
  }, sel);

  try {
    await page.goto(URL);
    await page.click('#btn-goto-create');
    check(await page.isVisible('#screen-home') && (await page.textContent('#home-error')).length > 0, 'senza nome non si va avanti, e il gioco lo dice');
    check(!(await wide()), 'la home sta nella larghezza di un telefono piccolo');
    await page.fill('#input-nickname', 'Fabio');
    await page.click('#btn-goto-create');
    check(await step() === 'mode' && !(await page.isVisible('#create-bar')), 'si parte dalla modalità, senza barra in fondo');
    check(!(await wide()), 'i tasti delle modalità stanno nella larghezza');

    await page.click('#opt-mode [data-value="rush"]'); await sleep(300);
    check(await step() === 'topics', 'toccata la modalità si passa alle discipline');
    const quiz = await tiles();
    check(quiz.length === 19 && quiz.includes('Storia'), `nel quiz ci sono "Tutte" e le 18 discipline (${quiz.length} caselle)`);
    check((await on()).join() === 'tutte', 'e di partenza è accesa "Tutte"');
    check(await clearOfBar('#topic-special .topic:last-child'), 'l\'ultima disciplina non resta sotto la barra');
    await page.click('.topic[data-value="Storia"]'); await page.click('.topic[data-value="Calcio"]');
    check((await on()).join() === 'Storia,Calcio', 'scegliendone due restano accese solo quelle');
    check((await page.textContent('#create-recap')) === 'Storia, Calcio', 'e la barra le riassume');

    await page.click('#btn-create-back');
    check(await step() === 'mode', 'indietro torna alla modalità');
    await page.click('#opt-mode [data-value="brainfight"]'); await sleep(300);
    const bf = await tiles();
    check(!bf.includes('Storia') && bf.includes('Geografia') && bf.includes('Matematica'), 'nel Brainfighting si propongono solo le discipline che hanno sfide');
    check((await on()).join() === 'Calcio', 'e una scelta fatta prima che qui non esiste viene tolta');
    await page.click('#cat-chip-tutte');
    check((await on()).join() === 'tutte', '"Tutte" azzera le scelte');
    await page.click('#btn-create-next');
    check(await step() === 'details' && await page.isVisible('#opt-difficulty') && !(await page.isVisible('#opt-manches')), 'nei dettagli ci sono livello e punti, non le manche');
    check(await clearOfBar('#opt-visibility'), 'l\'ultima opzione non resta sotto la barra');
    check(!(await wide()), 'e i dettagli stanno nella larghezza');

    await page.click('#btn-create-back'); await page.click('#btn-create-back');
    await page.click('#opt-mode [data-value="impostor"]'); await sleep(300);
    check(await step() === 'details', 'l\'Impostore salta le discipline');
    check(await page.isVisible('#opt-manches') && !(await page.isVisible('#opt-difficulty')) && !(await page.isVisible('#opt-winningscore')), 'e chiede le manche, non livello e punti');
    await page.click('#btn-create-back');
    check(await step() === 'mode', 'indietro dall\'Impostore torna alla modalità');
    await page.click('#btn-create-back');
    check(await page.isVisible('#screen-home'), 'e da lì alla home');

    await page.click('#btn-goto-create'); await page.click('#opt-mode [data-value="classic"]'); await sleep(300);
    await page.click('.topic[data-value="Musica"]'); await page.click('#btn-create-next');
    await page.click('#opt-difficulty [data-value="difficile"]'); await page.click('#opt-winningscore [data-value="5"]');
    await page.click('#opt-hostmode [data-value="unfiltered"]'); await page.click('#btn-create-confirm'); await sleep(500);
    const lobby = (await page.textContent('#lobby-settings')).replace(/\s+/g, ' ');
    check(/Classica/.test(lobby) && /Solo Musica/.test(lobby) && /livello difficile/.test(lobby) && /5 punti/.test(lobby) && /sboccato/.test(lobby), `la stanza nasce con quello che si è scelto ("${lobby}")`);
  } catch (e) {
    console.log('ERRORE NEL TEST:', e.message.split('\n')[0]); failed++;
  }

  check(errors.length === 0, `nessun errore JavaScript${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close(); server.kill();
  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
