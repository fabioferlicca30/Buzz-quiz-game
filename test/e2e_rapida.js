// Test end-to-end dell'Impostore in versione rapida e del pulsante "Non la so": la carta uguale per
// tutti, le parole scritte insieme, l'esito che resta sullo schermo, i punti serata.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_rapida.js        (con FOTO=cartella salva anche le schermate)

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const PORT = 3472;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await sleep(80); }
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
  const names = ['Fabio', 'Giulia', 'Marco', 'Sara', 'Luca'];
  const shot = async (page, name, fullPage = false) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png'), fullPage }); };
  const text = (p, sel) => p.textContent(sel).then((t) => t.trim());
  const screen = (p) => p.evaluate(() => document.querySelector('.screen.active').id);
  try {
    for (const name of names) {
      const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
      page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
      await page.goto(URL);
      await page.fill('#input-nickname', name);
      pages.push(page);
    }
    const a = pages[0];

    // ---- 1. La scelta --------------------------------------------------------------
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="impostor"]');
    await a.waitForSelector('#opt-pace:visible');
    check(!(await a.locator('#opt-imp-seconds').isVisible()), 'a turno: il tempo è quello di sempre');
    await a.click('#opt-pace [data-value="rapida"]');
    check(await a.locator('#opt-imp-seconds').isVisible() && await text(a, '#opt-imp-seconds .active') === '100', 'rapida: si sceglie il tempo, di base 100 secondi');
    await shot(a, 'r1-scelte', true);
    await a.evaluate(() => { document.querySelector('#opt-manches [data-value="3"]').dataset.value = '1'; });
    await a.click('#opt-manches [data-value="1"]');
    await a.click('#opt-giri [data-value="1"]');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = await text(a, '#lobby-code');
    for (const p of pages.slice(1)) {
      await p.click('#btn-goto-join'); await p.fill('#input-code', code); await p.click('#btn-join-confirm');
      await p.waitForSelector('#screen-lobby.active');
    }
    check(/Rapida: scrivete tutti insieme, 100 secondi a giro/.test(await text(pages[1], '#lobby-settings')), 'in sala d\'attesa lo leggono tutti');

    // ---- 2. La carta non tradisce nessuno --------------------------------------------
    await a.click('#btn-start-game');
    await until(async () => { for (const p of pages) if (!(await p.locator('#impostor-word-input').isVisible())) return false; return true; });
    const carta = (p) => p.evaluate(() => {
      const el = document.getElementById('impostor-role'); const s = getComputedStyle(el); const w = getComputedStyle(el.querySelector('.role-word'));
      return { ruolo: el.dataset.role, stile: [s.backgroundColor, s.backgroundImage, s.boxShadow, s.color, w.color, w.fontSize, w.textShadow].join('|'), alta: Math.round(el.getBoundingClientRect().height) };
    });
    const carte = await Promise.all(pages.map(carta));
    const k = carte.findIndex((c) => c.ruolo === 'impostore');
    check(new Set(carte.map((c) => c.stile)).size === 1, 'la carta è identica per tutti, impostore compreso: stessi colori, stesso testo');
    check(Math.max(...carte.map((c) => c.alta)) - Math.min(...carte.map((c) => c.alta)) <= 45, `e grande uguale (${carte.map((c) => c.alta).join(', ')})`);
    const inVista = await pages[k].evaluate(() => { const r = document.getElementById('impostor-word-send').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight && window.scrollY === 0; });
    check(inVista, 'la parola, la casella e il pulsante stanno sullo schermo senza scorrere');
    await shot(pages[k], 'r2-impostore');
    const inn = [0, 1, 2, 3, 4].filter((i) => i !== k);
    await shot(pages[inn[0]], 'r2-innocente');

    // ---- 3. Scrivono tutti insieme ------------------------------------------------------
    const scrivi = async (i, w) => { await pages[i].fill('#impostor-word-input', w); await pages[i].click('#impostor-word-send'); await pages[i].waitForSelector('#impostor-word-edit:visible'); };
    await scrivi(inn[0], 'pippo'); await scrivi(inn[1], 'pluto'); await scrivi(inn[2], 'pluto');
    await until(async () => (await pages[k].locator('.impostor-col.pronto').count()) === 3);
    check((await pages[k].locator('.impostor-col.pronto').count()) === 3 && !/pippo|pluto/.test(await text(pages[k], '#impostor-board')), 'si vede chi è pronto, non cosa ha scritto');
    check(/^Si aspetta /.test(await text(pages[inn[0]], '#impostor-word-status')), `e chi si sta aspettando ("${await text(pages[inn[0]], '#impostor-word-status')}")`);
    await pages[inn[0]].reload();
    await pages[inn[0]].waitForSelector('#impostor-word-edit:visible');
    check(await pages[inn[0]].inputValue('#impostor-word-input') === 'pippo', 'ricaricando la pagina la parola è ancora lì, e si è ancora pronti');
    await shot(pages[inn[0]], 'r3-pronto');
    await pages[inn[0]].click('#impostor-word-edit');
    await until(async () => (await pages[k].locator('.impostor-col.pronto').count()) === 2);
    await scrivi(inn[0], 'paperino');
    await scrivi(inn[3], 'minni');
    await pages[k].fill('#impostor-word-input', 'boh'); await pages[k].click('#impostor-word-send');
    await until(async () => /minni/.test(await text(a, '#impostor-board')));
    const viste = await text(a, '#impostor-board');
    check(/paperino/.test(viste) && !/pippo/.test(viste) && (viste.match(/pluto/g) || []).length === 2 && /boh/.test(viste), 'pronto l\'ultimo, si scoprono tutte insieme, con la parola corretta');
    await shot(a, 'r4-scoperte');

    // ---- 4. Beccato, ma indovina ------------------------------------------------------------
    await until(async () => a.locator('#impostor-vote-wrap').isVisible());
    const vota = (chi, chiAccusa) => pages[chi].locator('#impostor-vote-buttons button', { hasText: names[chiAccusa] }).click();
    for (const i of inn) await vota(i, k);
    await vota(k, inn[0]);
    await pages[k].waitForSelector('#impostor-guess-input:visible');
    const parola = await text(pages[inn[0]], '#impostor-role .role-word');
    await pages[k].fill('#impostor-guess-input', parola);
    await pages[k].click('#impostor-guess-send');
    await until(async () => a.locator('#impostor-result').isVisible());
    for (const p of pages.slice(1)) await p.click('#btn-ready'); // subito, mentre il presentatore parla
    await sleep(3500);
    check(await screen(a) === 'screen-game' && new RegExp(`Un punto a ${names[k]}, zero agli altri`).test(await text(a, '#impostor-result')), 'l\'esito dice chiaro a chi va il punto, e resta sullo schermo');
    const delta = await a.evaluate(() => [...document.querySelectorAll('#mini-scoreboard .row')].map((r) => r.querySelector('.sb-name').textContent.replace(/[▲▼]/, '') + r.querySelector('.pts-delta').textContent).join());
    check(delta.startsWith(`${names[k]}+1`) && (delta.match(/0/g) || []).length === 4, `e la classifica pure (${delta})`);
    await shot(a, 'r5-esito');
    await a.click('#btn-ready');
    check(await until(async () => await screen(a) === 'screen-final', 4000), 'pronti tutti, anche chi l\'aveva premuto subito: si va alla classifica');
    check(/\+1100 serata/.test(await text(a, '#final-standings li:first-child')) && (await text(a, '#final-standings li:first-child')).includes(names[k]), 'nella classifica finale: 1000 per il primo posto e 100 per il punto');

    // ---- 5. Rush, con "Non la so" ----------------------------------------------------------------
    await a.click('#btn-change-final');
    await a.click('#opt-mode [data-value="rush"]');
    await a.click('#btn-create-next');
    await a.click('#btn-create-confirm');
    await until(async () => await screen(a) === 'screen-lobby');
    await a.click('#btn-start-game');
    for (let n = 0; n < 10; n++) {
      await until(async () => (await text(a, '#game-progress')) === `Domanda ${n + 1}/10` && await a.locator('#btn-pass').isVisible() && await a.locator('#btn-pass').isEnabled(), 20000);
      if (n === 0) {
        await sleep(1500);
        await shot(a, 'r6-domanda');
        await pages[4].click('#btn-pass');
        await sleep(300);
        check(await text(pages[4], '#btn-pass') === 'Hai passato' && await pages[4].locator('.answer-btn').first().isDisabled(), '"Non la so": da lì non si risponde più');
        await pages[4].reload();
        await until(async () => await text(pages[4], '#btn-pass') === 'Hai passato' && await pages[4].locator('#btn-pass').isVisible());
        check(await pages[4].locator('.answer-btn').first().isDisabled(), 'nemmeno ricaricando');
        const t0 = Date.now();
        for (const p of pages.slice(0, 4)) await p.click('#btn-pass');
        await until(async () => a.locator('.answer-btn.correct').isVisible(), 4000);
        check(Date.now() - t0 < 4000, 'passano tutti: la domanda si chiude subito');
      } else {
        for (const [i, p] of pages.entries()) { if (i === 3 && n % 2) await p.click('#btn-pass'); else await p.click(`.answer-btn[data-idx="${Math.floor(Math.random() * 4)}"]`); }
        await until(async () => a.locator('.answer-btn.correct').isVisible(), 4000);
      }
      if (n === 0) check(!(await a.locator('#btn-pass').isVisible()), 'a domanda chiusa il pulsante sparisce');
      if (n === 8) { await sleep(3200); await shot(a, 'r7-classifica'); }
      await until(async () => a.locator('#btn-ready').isVisible());
      for (const p of pages) await p.click('#btn-ready').catch(() => {});
    }
    await until(async () => await screen(a) === 'screen-phase1end', 20000);
    await sleep(1000);
    await shot(a, 'r8-fine-torneo');
    const righe = await a.evaluate(() => [...document.querySelectorAll('#phase1-standings li')].map((l) => l.textContent));
    check(righe.length === 5 && righe.every((r) => /pt, (passa|fuori)/.test(r)), `fine del torneo: ${righe.join(' / ')}`);
    const eli = await until(async () => { for (const p of pages) if (/Round 1/.test(await text(p, '#game-progress')) && await p.locator('#btn-pass').isVisible()) return p; return null; }, 25000);
    check(/risposta sbagliata/.test(await text(eli, '#pass-note')), 'nell\'eliminazione avvisa che passare vale come sbagliare');
    await sleep(1500);
    await shot(eli, 'r9-eliminazione');
    let coerenti = 0;
    for (const p of pages) if (await p.locator('#btn-pass').isVisible() === await p.locator('.answer-btn').first().isEnabled()) coerenti++;
    check(coerenti === 5, 'chi è fuori non vede il pulsante');
    // Si va fino in fondo: rispondono a caso finché non resta uno solo.
    let sfida = false;
    for (let g = 0; g < 400 && await screen(a) !== 'screen-final'; g++) {
      for (const p of pages) {
        if (await p.locator('#btn-ready').isVisible() && await p.locator('#btn-ready').isEnabled()) await p.click('#btn-ready', { timeout: 500 }).catch(() => {});
        else if (await p.locator('.answer-btn:not(:disabled)').first().isVisible().catch(() => false)) await p.click(`.answer-btn[data-idx="${Math.floor(Math.random() * 4)}"]`, { timeout: 500 }).catch(() => {});
        else if (await p.locator('#btn-buzz').isVisible() && await p.locator('#btn-buzz').isEnabled()) {
          if (!sfida) { sfida = true; await shot(p, 'r10-sfida'); }
          await p.click(Math.random() < 0.5 ? '#btn-buzz' : '#btn-pass', { timeout: 500 }).catch(() => {});
        } else if (await p.locator('#btn-grid-giveup').isVisible() && await p.locator('#btn-grid-giveup').isEnabled()) await p.click('#btn-grid-giveup', { timeout: 500 }).catch(() => {});
      }
      await sleep(150);
    }
    check(await screen(a) === 'screen-final', 'la partita arriva in fondo');
    await sleep(5000);
    await shot(a, 'r11-finale', true);
    const finali = await a.evaluate(() => [...document.querySelectorAll('#final-standings li')].map((l) => l.querySelector('.sb-name').textContent + ' (' + l.querySelector('.sb-pts').textContent + ')'));
    console.log('      ' + finali.join(' / '));
    check(await a.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'tutto sta nella larghezza del telefono');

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
