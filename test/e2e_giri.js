// Test end-to-end delle scelte dell'Impostore: quanti giri prima del voto e quante manche, partita
// intera su schermi da telefono, pareggio finale.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_giri.js        (con FOTO=cartella salva anche le schermate)

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const PORT = 3465;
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
  const names = ['Fabio', 'Giulia', 'Marco', 'Sara', 'Luca', 'Elena'];
  const shot = async (page, name, fullPage = false) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png'), fullPage }); };
  try {
    for (const name of names) {
      const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
      page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
      await page.goto(URL);
      await page.fill('#input-nickname', name);
      pages.push(page);
    }
    const a = pages[0];

    // ---- 1. Le scelte ----------------------------------------------------------
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="impostor"]');
    await a.waitForSelector('#opt-giri:visible');
    const scelte = (id) => a.evaluate((x) => [...document.querySelectorAll(`#${x} .seg-btn`)].map((e) => e.textContent.trim() + (e.classList.contains('active') ? '*' : '')).join(' '), id);
    check(await scelte('opt-giri') === '1 2 3*', 'giri di parole prima del voto: 1, 2 o 3, di base 3');
    check(await scelte('opt-manches') === 'Una a testa* 3 5 8', 'manche: una a testa, 3, 5 o 8');
    await shot(a, 'g1-scelte');
    await a.click('#opt-giri [data-value="2"]');
    await a.click('#opt-manches [data-value="3"]');
    check(await scelte('opt-giri') === '1 2* 3' && await scelte('opt-manches') === 'Una a testa 3* 5 8', 'le due scelte sono indipendenti');
    check(await a.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'tutto sta nella larghezza del telefono');
    // Tre manche intere allungherebbero solo la prova: da qui in poi se ne gioca una, e si torna a
    // tre giri per provare il tabellone più lungo che possa capitare.
    await a.evaluate(() => { document.querySelector('#opt-manches [data-value="3"]').dataset.value = '1'; });
    await a.click('#opt-manches [data-value="1"]');
    await a.click('#opt-giri [data-value="3"]');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = (await a.textContent('#lobby-code')).trim();
    for (const p of pages.slice(1)) {
      await p.click('#btn-goto-join');
      await p.fill('#input-code', code);
      await p.click('#btn-join-confirm');
      await p.waitForSelector('#screen-lobby.active');
    }
    const frase = await pages[1].textContent('#lobby-settings');
    check(/3 giri di parole prima di ogni voto, 1 manche/.test(frase), `in sala d'attesa lo leggono tutti ("${frase.trim().slice(0, 70)}...")`);
    await shot(pages[1], 'g3-sala');

    // ---- 2. Tre giri, su un telefono -------------------------------------------
    await a.click('#btn-start-game');
    let turni = 0;
    let sempreVisibile = true;
    for (; turni < 18; turni++) {
      const t = await until(async () => { for (const p of pages) if (await p.locator('#impostor-word-input').isVisible()) return p; return null; }, 15000);
      if (!t) break;
      if (turni === 5) check(await t.textContent('#question-text') === 'Tocca a te!', 'a chi tocca lo dice anche il riquadro grande');
      const posto = await t.evaluate(() => { const r = document.getElementById('impostor-word-send').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
      if (!posto) sempreVisibile = false;
      if (turni === 15) await shot(t, 'g4-turno');
      await t.fill('#impostor-word-input', 'parola' + 'abcdefghilmnopqrstuvz'[turni % 21] + 'abc'[Math.floor(turni / 21)]);
      await t.click('#impostor-word-send');
      await until(async () => !(await t.locator('#impostor-word-input').isVisible()), 3000);
    }
    check(turni === 18, `tre giri per sei giocatori: ${turni} parole consegnate`);
    check(sempreVisibile, 'e a ogni turno la casella e il pulsante erano sullo schermo, senza scorrere');
    await until(async () => a.locator('#impostor-vote-wrap').isVisible());
    check(await a.isVisible('#impostor-vote-wrap'), 'dopo il terzo giro si vota');
    await shot(a, 'g5-voto');

    // ---- 3. Pareggio: due scoprono l'impostore, gli altri votano a vuoto ----------
    let impostore = -1;
    for (let i = 0; i < 6; i++) if (await pages[i].evaluate(() => document.getElementById('impostor-role').dataset.role === 'impostore')) impostore = i;
    const altri = [0, 1, 2, 3, 4, 5].filter((i) => i !== impostore);
    const vota = (chi, chiAccusa) => pages[chi].locator('#impostor-vote-buttons button', { hasText: names[chiAccusa] }).click();
    await vota(altri[0], impostore); await vota(altri[1], impostore); // due giusti
    await vota(altri[2], altri[0]); await vota(altri[3], altri[1]); await vota(altri[4], altri[2]); await vota(impostore, altri[3]);
    await until(async () => pages[impostore].locator('#impostor-guess-input').isVisible());
    await pages[impostore].fill('#impostor-guess-input', 'nonlaso');
    await pages[impostore].click('#impostor-guess-send');
    await until(async () => a.locator('#impostor-result').isVisible());
    await sleep(5000);
    check(await a.evaluate(() => document.querySelector('.screen.active').id) === 'screen-game' && await a.locator('#impostor-result').isVisible(), 'anche dopo l\'ultima manche l\'esito resta lì finché non sono pronti tutti');
    for (const p of pages) await p.click('#btn-ready');
    await until(async () => a.evaluate(() => document.querySelector('.screen.active').id === 'screen-final'), 20000);
    check(await a.evaluate(() => document.getElementById('final-winner').getBoundingClientRect().top > 0 && window.scrollY === 0), 'la schermata finale si apre dall\'alto, con podio e vincitori in vista');
    const fine = await a.evaluate(() => ({
      titolo: document.getElementById('final-winner').textContent,
      podio: [...document.querySelectorAll('#podium .step')].map((e) => e.querySelector('.name').textContent + ' ' + e.querySelector('.place').textContent),
      righe: [...document.querySelectorAll('#final-standings li')].map((e) => e.querySelector('.sb-rank').textContent + (e.querySelector('.sb-bonus')?.textContent || '')),
      serata: [...document.querySelectorAll('#session-standings .sb-rank')].map((e) => e.textContent).join(''),
    }));
    const [x, y] = [names[altri[0]], names[altri[1]]];
    check(/^Vincono /.test(fine.titolo) && fine.titolo.includes(x) && fine.titolo.includes(y), `il titolo nomina tutti e due: "${fine.titolo}"`);
    check(fine.podio.length === 2 && fine.podio.every((p) => p.endsWith(' 1')), 'sul podio stanno in due sul gradino più alto');
    check(fine.righe.join('|') === '1+1100 serata|1+1100 serata|3|3|3|3', '1000 punti serata a testa più 100 per il punto fatto, zero a chi non ne ha');
    check(await a.evaluate(() => document.querySelectorAll('#final-standings li.top').length) === 2, 'e il bollino dorato ce l\'hanno tutti e due');
    check(fine.serata === '113333', 'anche la classifica della serata li mette pari');
    await sleep(4500);
    await shot(a, 'g6-pareggio');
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
