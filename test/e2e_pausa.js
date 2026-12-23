// Test end-to-end della pausa e del cambio di gioco: si esce uno alla volta, si riprende dallo
// stesso punto, poi nella stessa stanza si passa da Rush a Brainfighting, all'Impostore e alla
// Classica, con i punti della serata che restano e qualcuno che arriva a metà.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_pausa.js        (con FOTO=cartella salva anche le schermate)

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');
const problemi = require('../server/data/brainfighting.json');

const ROOT = path.join(__dirname, '..');
const PORT = 3466;
const URL = `http://localhost:${PORT}`;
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
  const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const pages = [];
  let code = null;
  const phone = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('dialog', (d) => d.accept());
    await page.goto(URL);
    await page.fill('#input-nickname', name);
    pages.push(page);
    return page;
  };
  const join = async (name) => {
    const page = await phone(name);
    await page.click('#btn-goto-join');
    await page.fill('#input-code', code);
    await page.click('#btn-join-confirm');
    await page.waitForSelector('#screen-lobby.active');
    return page;
  };
  const shot = async (page, name) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png') }); };
  const screenOf = (page) => page.evaluate(() => document.body.dataset.screen);
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent, id);
  const shown = (page, id) => page.locator('#' + id).isVisible();
  const all = (list, screen) => until(async () => { for (const p of list) if (await screenOf(p) !== screen) return false; return true; });
  const leave = async (page) => { await page.click('#btn-exit-toggle'); await page.click('#btn-leave-match'); await page.waitForSelector('#screen-outside.active'); };
  const everyoneLeaves = async () => {
    for (const p of pages.slice(1)) {
      if (await shown(p, 'pause-panel')) await p.click('#btn-pause-leave'); else await leave(p);
    }
    await pages[0].waitForSelector('#pause-panel:not(.hidden)');
    await pages[0].click('#btn-pause-leave');
    await until(() => shown(pages[0], 'btn-resume-match'));
  };

  try {
    // ---- 1. Rush: si esce uno alla volta ------------------------------------------
    const a = await phone('Fabio');
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="rush"]');
    await a.click('#btn-create-next');
    check(await shown(a, 'detail-room'), 'creando la stanza si sceglie chi può entrare');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    code = (await a.textContent('#lobby-code')).trim();
    const b = await join('Giulia');
    const c = await join('Marco');
    await a.click('#btn-start-game');
    await all(pages, 'screen-game');
    const domanda = await until(() => text(a, 'question-text'));
    await a.click('#btn-exit-toggle');
    await shot(a, 'p1-menu');
    await a.click('#btn-exit-cancel');

    await leave(b);
    check(/mancano Fabio e Marco/.test(await text(b, 'outside-hint')), `chi esce legge chi manca per cambiare gioco ("${await text(b, 'outside-hint')}")`);
    await leave(c);
    await a.waitForSelector('#pause-panel:not(.hidden)');
    check(/Giulia e Marco sono usciti/.test(await text(a, 'pause-text')), 'chi resta solo trova la partita ferma, con i nomi di chi è uscito');
    await shot(a, 'p2-rimasto-solo');
    check(await until(async () => /dentro è rimasto solo Fabio/.test(await text(b, 'outside-note'))), 'e da fuori si legge che si aspetta lui');
    await a.click('#btn-pause-leave');
    await until(() => shown(a, 'btn-resume-match'));
    check(await shown(a, 'btn-change-pause') && !(await shown(a, 'btn-return-match')), 'usciti tutti, Fabio può riprendere o cambiare gioco');
    check(!(await shown(b, 'btn-resume-match')) && !(await shown(b, 'btn-return-match')) && /Ora Fabio sceglie/.test(await text(b, 'outside-note')), 'gli altri leggono che decide lui');
    await shot(a, 'p3-pausa-host');
    await shot(b, 'p4-pausa-altri');

    // ---- 2. Ricaricare a partita ferma, poi riprendere ------------------------------
    await c.reload();
    check(await all([c], 'screen-outside') && /Ora Fabio sceglie/.test(await text(c, 'outside-note')), 'chi ricarica la pagina ritrova la pausa');
    await sleep(9000); // più del tempo della domanda: se corresse, sarebbe scaduta
    await a.click('#btn-resume-match');
    check(await all(pages, 'screen-game'), 'riprendendo rientrano tutti');
    check((await text(a, 'question-text')) === domanda && (await text(c, 'question-text')) === domanda, 'sulla stessa domanda di prima');
    for (const p of pages) await p.click('.answer-btn[data-idx="0"]');
    check(Boolean(await until(() => shown(c, 'btn-ready'), 5000)), 'che si può ancora giocare');

    // ---- 3. Pausa di nuovo, e stavolta si cambia: Brainfighting -------------------------
    await everyoneLeaves();
    await a.click('#btn-change-pause');
    check(await screenOf(a) === 'screen-create' && await screenOf(b) === 'screen-outside', 'chi conduce sceglie, gli altri aspettano fuori');
    await a.click('#btn-create-back');
    check(await screenOf(a) === 'screen-outside' && await shown(a, 'btn-resume-match'), 'tornando indietro si può ancora riprendere');
    await a.click('#btn-change-pause');
    await a.click('#opt-mode [data-value="brainfight"]');
    await a.click('#category-picker [data-value="Matematica"], #topic-special [data-value="Matematica"]');
    await a.click('#btn-create-next');
    await a.click('#opt-winningscore [data-value="1"]');
    check(!(await shown(a, 'detail-room')) && (await text(a, 'btn-create-confirm')) === 'Giochiamo a questo', 'la stanza è la stessa: chi può entrare non si richiede');
    await shot(a, 'p5-scelta');
    await a.click('#btn-create-confirm');
    check(await all(pages, 'screen-lobby'), 'scelto il gioco si ritrovano tutti in sala d\'attesa');
    check(/Brainfighting/.test(await text(b, 'lobby-settings')) && (await text(b, 'lobby-code')).trim() === code, 'stesso codice, gioco nuovo');
    check(!(await shown(b, 'lobby-session')) && !(await shown(b, 'btn-change-lobby')), 'nessun punto serata dalla partita interrotta');
    const d = await join('Sara');
    check(await until(async () => (await a.locator('#lobby-players li').count()) === 4), 'e chi arriva adesso può entrare');
    await a.click('#btn-start-game');
    await until(() => shown(a, 'btn-buzz'), 15000);
    check((await text(a, 'game-match-label')) === 'Partita 1', 'è ancora la partita 1: quella interrotta non conta');

    // Marco si prenota, e a scelta fatta la partita si ferma e riprende: tocca ancora a lui.
    const chiave = await text(c, 'question-text');
    const p1 = problemi.find((x) => x.text === chiave);
    await c.click('#btn-buzz');
    await until(() => c.locator('.answer-btn:not(:disabled)').first().isVisible());
    for (const p of [a, b, d]) await leave(p);
    await c.waitForSelector('#pause-panel:not(.hidden)');
    await sleep(5500); // più dei cinque secondi per rispondere
    await c.click('#btn-pause-goon');
    await until(async () => !(await shown(c, 'pause-panel')));
    const giusta = p1.answers[p1.correctIndex];
    const tasto = c.locator('.answer-btn', { hasText: giusta }).first();
    check(await tasto.isEnabled(), 'chi si era prenotato ritrova le sue risposte dopo la pausa');
    await tasto.click();
    check(await all(pages, 'screen-final'), 'la partita finisce e la classifica arriva anche a chi era fuori');
    check((await text(a, 'final-winner')) === 'Vince Marco', 'vince Marco');

    // ---- 4. Dalla classifica all'Impostore ------------------------------------------------
    check(await shown(a, 'btn-play-again') && await shown(a, 'btn-change-final') && !(await shown(b, 'btn-change-final')), 'a fine partita Fabio può rigiocare o cambiare');
    await a.locator('#btn-change-final').scrollIntoViewIfNeeded();
    await shot(a, 'p6-finale');
    await a.click('#btn-change-final');
    await a.click('#opt-mode [data-value="impostor"]');
    await a.click('#opt-giri [data-value="1"]');
    await a.click('#btn-create-confirm');
    await all(pages, 'screen-lobby');
    const serata = (page, id) => page.evaluate((x) => [...document.querySelectorAll(`#${x} li`)].map((li) => li.querySelector('.sb-name').textContent + li.querySelector('.sb-pts').textContent), id);
    check((await serata(b, 'lobby-session-standings'))[0] === 'Marco1000', 'in sala d\'attesa c\'è la classifica della serata');
    await a.click('#btn-start-game');
    check(await until(async () => /almeno in 5 e siete in 4/.test(await text(a, 'lobby-error'))), 'in quattro l\'Impostore non parte, e lo dice');
    check(await a.evaluate(() => { const r = document.getElementById('lobby-error').getBoundingClientRect(); return r.top > 0 && r.bottom < window.innerHeight; }), 'proprio sotto al pulsante, senza dover scorrere');
    await shot(a, 'p7-sala');
    await join('Elena');
    await a.click('#btn-start-game');
    check(await all(pages, 'screen-game'), 'arrivato il quinto si parte');
    await until(async () => (await text(a, 'impostor-role')).length > 0);
    await until(async () => (await a.locator('.impostor-col').count()) === 5);
    check(await shown(a, 'mini-scoreboard') && !(await shown(a, 'brainfight-scores')) && !(await shown(a, 'buzz-wrap')) && !(await shown(a, 'grid-wrap')), 'niente avanzi della sfida di prima');
    check((await text(a, 'game-match-label')) === 'Partita 2' && (await text(a, 'game-phase-label')) === 'Impostore', 'è la partita 2, Impostore');
    await shot(a, 'p8-impostore');

    // ---- 5. Tutti fuori, e si passa alla Classica ---------------------------------------------
    await everyoneLeaves();
    await a.click('#btn-change-pause');
    await a.click('#opt-mode [data-value="classic"]');
    await a.click('#btn-create-next');
    await a.click('#btn-create-confirm');
    await all(pages, 'screen-lobby');
    check((await serata(d, 'lobby-session-standings'))[0] === 'Marco1000', 'i punti presi restano anche interrompendo una partita');
    await a.click('#btn-start-game');
    await all(pages, 'screen-game');
    await until(async () => (await text(b, 'game-progress')) === 'Domanda 1/10');
    check(!(await shown(b, 'impostor-wrap')) && await b.locator('.answer-btn').first().isVisible(), 'e la Classica parte pulita');
    await shot(b, 'p9-classica');

    check(errors.length === 0, 'nessun errore nel browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
    check(!/Error|Errore/.test(log), 'nessun errore del server' + (/Error|Errore/.test(log) ? ': ' + log.slice(0, 500) : ''));
  } catch (err) {
    check(false, 'la prova si è fermata: ' + err.message.slice(0, 500));
    if (process.env.FOTO) for (let i = 0; i < pages.length; i++) await shot(pages[i], 'errore-' + i);
  } finally {
    await browser.close();
    server.kill('SIGKILL');
  }
  console.log(failed ? `\n${failed} FALLITI` : '\nTutto a posto');
  process.exit(failed ? 1 : 0);
})();
