// Test end-to-end della griglia: server vero, browser veri. Verifica che un nome già usato si
// possa spostare liberando la sua casella, invece di restare bloccati.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_griglia.js

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');
const gridGame = require('../server/lib/GridGame');

const ROOT = path.join(__dirname, '..');
const PORT = 3459;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const check = (cond, msg) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) failed++;
};

// Ricostruisce dal testo a schermo quali soluzioni valgono per ciascuna casella.
function solutionsFromLabels(rows, cols) {
  const ds = gridGame.data.geografia;
  const attrByLabel = new Map();
  for (const name of Object.keys(ds.subjects)) {
    for (const attr of ds.subjects[name]) attrByLabel.set(gridGame.labelFor('geografia', attr), attr);
  }
  return [0, 1, 2, 3].map((i) => {
    const r = attrByLabel.get(rows[Math.floor(i / 2)]);
    const c = attrByLabel.get(cols[i % 2]);
    return new Set(gridGame.solutionsFor('geografia', r, c));
  });
}

async function fillCell(page, idx, name) {
  await page.click(`#grid-cell-${idx}`);
  await page.fill('#grid-input', name);
  await page.locator('.grid-suggestion', { hasText: name }).first().click();
  await sleep(400);
}

(async () => {
  const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) } });
  await sleep(1500);
  const browser = await playwright.chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    args: ['--no-sandbox'],
  });
  const errors = [];
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  for (const [p, n] of [[a, 'A'], [b, 'B']]) {
    p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
    p.on('dialog', (d) => d.accept()); // conferma "Liberare la casella?"
  }

  try {
    // Solo Brainfighting su Geografia: non ha problemi a buzzer, quindi esce sempre la griglia.
    await a.goto(URL);
    await a.fill('#input-nickname', 'Fabio');
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="brainfight"]');
    await a.click('.topic[data-value="Geografia"]');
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
    await a.waitForSelector('#grid-wrap:not(.hidden)', { timeout: 20000 });

    const rows = [await a.textContent('#grid-row-0'), await a.textContent('#grid-row-1')];
    const cols = [await a.textContent('#grid-col-0'), await a.textContent('#grid-col-1')];
    const sol = solutionsFromLabels(rows, cols);

    // Un nome valido in due caselle diverse.
    let scena = null;
    for (let x = 0; x < 4 && !scena; x++) {
      for (let y = 0; y < 4 && !scena; y++) {
        if (x === y) continue;
        const comune = [...sol[x]].find((n) => sol[y].has(n));
        if (comune) scena = { da: x, a: y, nome: comune };
      }
    }
    if (!scena) {
      console.log('SKIP  questa griglia non ha nomi validi in due caselle: rilancia il test');
    } else {
      await fillCell(a, scena.da, scena.nome);
      check((await a.textContent(`#grid-cell-${scena.da}`)) === scena.nome, `"${scena.nome}" entra nella prima casella`);

      await fillCell(a, scena.a, scena.nome);
      const evidenziata = await a.evaluate((i) => document.getElementById('grid-cell-' + i).classList.contains('duplicate-source'), scena.da);
      const avviso = await a.textContent('#toast');
      check(evidenziata, 'riprovandolo altrove, la casella dove è già usato viene evidenziata');
      check(/toccala per liberarla/.test(avviso), `e il messaggio spiega cosa fare ("${avviso}")`);
      await a.click('#grid-cancel').catch(() => {});

      await a.click(`#grid-cell-${scena.da}`); // conferma accettata dal gestore dei dialog
      await sleep(500);
      check((await a.textContent(`#grid-cell-${scena.da}`)) === '+', 'toccandola e confermando, la casella si libera');
      check(/0\/4/.test(await a.textContent('#grid-status')), 'e il contatore scende');

      await fillCell(a, scena.a, scena.nome);
      check((await a.textContent(`#grid-cell-${scena.a}`)) === scena.nome, 'ora il nome entra nella casella dove serviva');
    }

    // Arrendendosi tutti, la griglia si chiude e le caselle smettono di reagire.
    await a.click('#btn-grid-giveup');
    await b.click('#btn-grid-giveup');
    await a.waitForSelector('#ready-panel:not(.hidden)', { timeout: 10000 });
    const prima = await a.textContent('#grid-cell-0');
    await a.click('#grid-cell-0');
    await sleep(300);
    const inputAperto = await a.evaluate(() => !document.getElementById('grid-input-wrap').classList.contains('hidden'));
    check(!inputAperto && (await a.textContent('#grid-cell-0')) === prima, 'a griglia chiusa toccare una casella non fa niente');
  } catch (e) {
    console.log('ERRORE NEL TEST:', e.message.split('\n')[0]);
    failed++;
  }

  check(errors.length === 0, `nessun errore JavaScript nelle pagine${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  server.kill();
  console.log(failed ? `\n${failed} test falliti` : '\nTutti i test verdi');
  process.exit(failed ? 1 : 0);
})();
