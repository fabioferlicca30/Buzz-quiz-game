// Test end-to-end della riconnessione: server vero, browser veri, refresh veri.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_riconnessione.js
// (variabile CHROME_PATH se Chrome non è in /usr/bin/google-chrome)
//
// È nato da un caso reale: un giocatore ricarica la pagina durante la pausa del "Pronto" e il
// gioco, invece di aspettarlo, parte con la domanda successiva lasciandolo spettatore.

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 3457;
const URL = `http://localhost:${PORT}`;
const GRACE_MS = 8000; // tolleranza accorciata per poter testare anche la sua scadenza
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const check = (cond, msg) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) failed++;
};

const view = (page) => page.evaluate(() => ({
  screen: document.querySelector('.screen.active')?.id,
  question: document.getElementById('question-text')?.textContent || '',
  readyPanel: !document.getElementById('ready-panel').classList.contains('hidden'),
  readyButton: !document.getElementById('btn-ready').classList.contains('hidden') && !document.getElementById('btn-ready').disabled,
  spectator: !document.getElementById('spectator-banner').classList.contains('hidden'),
  canAnswer: [...document.querySelectorAll('.answer-btn')].some((b) => !b.disabled),
}));

async function waitFor(page, predicate, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await view(page);
    if (predicate(v)) return v;
    await sleep(200);
  }
  return view(page);
}

async function answerAndWaitPause(players) {
  for (const p of players) {
    const btn = p.locator('.answer-btn').first();
    if (await btn.isEnabled().catch(() => false)) await btn.click().catch(() => {});
  }
  for (const p of players) await waitFor(p, (v) => v.readyPanel);
}

(async () => {
  const server = spawn('node', ['server/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), RECONNECT_GRACE_MS: String(GRACE_MS) },
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  await sleep(1500);

  const browser = await playwright.chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    args: ['--no-sandbox'],
  });
  const errors = [];
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  let a = await ctxA.newPage();
  let b = await ctxB.newPage();
  const watch = (p, n) => {
    p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
    p.on('dialog', (d) => d.accept());
  };
  watch(a, 'A'); watch(b, 'B');

  try {
    // Stanza con due giocatori, modalità classica
    await a.goto(URL);
    await a.fill('#input-nickname', 'Fabio');
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="classic"]');
    await a.click('#btn-create-next');
    await a.click('#btn-create-confirm');
    await sleep(600);
    const code = (await a.textContent('#lobby-code')).trim();
    await b.goto(URL);
    await b.fill('#input-nickname', 'Luca');
    await b.click('#btn-goto-join');
    await b.fill('#input-code', code);
    await b.click('#btn-join-confirm');
    await sleep(600);
    await a.click('#btn-start-game');
    await waitFor(a, (v) => v.canAnswer);

    // ---- 1. Refresh durante la pausa del "Pronto" ------------------------
    await answerAndWaitPause([a, b]);
    const domanda1 = (await view(a)).question;
    await a.click('#btn-ready');
    await b.reload();
    const bRientrato = await waitFor(b, (v) => v.readyPanel);
    await sleep(1500);
    const aAttesa = await view(a);
    check(aAttesa.question === domanda1, 'durante il refresh dell\'altro, la partita NON passa alla domanda successiva');
    check(bRientrato.screen === 'screen-game' && bRientrato.readyPanel, 'chi ricarica rientra e ritrova la pausa');
    check(bRientrato.readyButton, 'con il pulsante "Pronto" da premere');

    await b.click('#btn-ready');
    const aDopo = await waitFor(a, (v) => v.question !== domanda1 && v.canAnswer);
    const bDopo = await waitFor(b, (v) => v.question !== domanda1 && v.canAnswer);
    check(aDopo.question !== domanda1, 'premuto Pronto, la domanda successiva arriva');
    check(bDopo.canAnswer && !bDopo.spectator, 'e chi aveva ricaricato può rispondere, non è spettatore');

    // ---- 2. Refresh mentre una domanda è aperta -------------------------
    const domanda2 = bDopo.question;
    await b.reload();
    const bDomanda = await waitFor(b, (v) => v.question === domanda2 && v.canAnswer, 6000);
    check(bDomanda.question === domanda2 && bDomanda.canAnswer, 'ricaricando durante una domanda, la si ritrova e si può ancora rispondere');
    await answerAndWaitPause([a, b]);

    // ---- 3. Scheda chiusa e riaperta (per rispondere a un messaggio) ----
    const domanda3 = (await view(a)).question;
    await b.close();
    await sleep(3000); // meno della tolleranza
    b = await ctxB.newPage();
    watch(b, 'B2');
    await b.goto(URL);
    const bRiaperto = await waitFor(b, (v) => v.readyPanel);
    check(bRiaperto.screen === 'screen-game', 'chiudendo e riaprendo la scheda si rientra da soli in partita');
    check((await view(a)).question === domanda3, 'e intanto la partita lo ha aspettato');

    await a.click('#btn-ready');
    await b.click('#btn-ready');
    const domanda4 = await waitFor(b, (v) => v.question !== domanda3 && v.canAnswer);
    check(domanda4.canAnswer && !domanda4.spectator, 'si riparte con lui in gara');

    // ---- 4. Assenza oltre la tolleranza: la partita non resta bloccata --
    await answerAndWaitPause([a, b]);
    const domanda5 = (await view(a)).question;
    await a.click('#btn-ready');
    await b.close();
    // Rimasto da solo non vince a tavolino: la partita si ferma, e decide lui se andare avanti.
    const ferma = await a.waitForSelector('#pause-panel:not(.hidden)', { timeout: GRACE_MS + 10000 }).catch(() => null);
    check(Boolean(ferma), 'se l\'altro non torna, la partita si ferma e lo dice');
    await a.click('#btn-pause-goon');
    const aSblocca = await waitFor(a, (v) => v.question !== domanda5, 15000);
    check(aSblocca.question !== domanda5, 'e chi è rimasto può farla ripartire senza di lui');
  } catch (e) {
    console.log('ERRORE NEL TEST:', e.message.split('\n')[0]);
    failed++;
  }

  // ---- 5. Due giocatori nello STESSO browser (due schede) ----------------
  // La sessione salvata è condivisa tra le schede: senza la distinzione scheda/browser, la
  // seconda scheda entrava da sola come doppione del primo giocatore, e un refresh poteva
  // far rientrare col nome sbagliato.
  try {
    const ctx = await browser.newContext();
    const t1 = await ctx.newPage();
    const t2 = await ctx.newPage();
    watch(t1, 'T1'); watch(t2, 'T2');
    await t1.goto(URL);
    await t1.fill('#input-nickname', 'Anna');
    await t1.click('#btn-goto-create');
    await t1.click('#opt-mode [data-value="classic"]');
    await t1.click('#btn-create-next');
    await t1.click('#btn-create-confirm');
    await sleep(600);
    const code2 = (await t1.textContent('#lobby-code')).trim();

    await t2.goto(URL);
    await sleep(1500);
    const t2Home = await view(t2);
    check(t2Home.screen === 'screen-home', 'una seconda scheda dello stesso browser NON entra da sola come doppione');

    await t2.fill('#input-nickname', 'Bea');
    await t2.click('#btn-goto-join');
    await t2.fill('#input-code', code2);
    await t2.click('#btn-join-confirm');
    await sleep(600);
    const nomi = await t1.evaluate(() => [...document.querySelectorAll('#lobby-players li')].map((li) => li.textContent));
    check(nomi.length === 2, `in sala d'attesa ci sono esattamente due giocatori (${nomi.join(', ')})`);

    await t1.click('#btn-start-game');
    await waitFor(t1, (v) => v.canAnswer);
    await t1.reload();
    await waitFor(t1, (v) => v.screen === 'screen-game');
    const sessioneT1 = await t1.evaluate(() => JSON.parse(sessionStorage.getItem('quizparty:session') || '{}').nickname);
    check(sessioneT1 === 'Anna', 'dopo il refresh la prima scheda rientra come Anna, non come l\'ultima entrata');
    check((await view(t1)).screen === 'screen-game', 'e rientra in partita');
    await ctx.close();
  } catch (e) {
    console.log('ERRORE NEL TEST (stesso browser):', e.message.split('\n')[0]);
    failed++;
  }

  check(errors.length === 0, `nessun errore JavaScript nelle pagine${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  server.kill();
  if (failed) console.log('\n--- log server ---\n' + serverLog.slice(-1500));
  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
