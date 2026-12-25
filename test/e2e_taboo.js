// Test end-to-end del Tabù: partita intera a cinque su schermi da telefono, squadre, carta, tasti,
// pulsante, ricarica della pagina, classifica, e poi un altro gioco nella stessa stanza.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_taboo.js        (con FOTO=cartella salva anche le schermate)

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 3468;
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
  const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), TABOO_SECONDS: '9' } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const phones = {};
  const phone = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(URL);
    await page.fill('#input-nickname', name);
    phones[name] = page;
    return page;
  };
  const shot = async (page, name) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png') }); };
  const text = (page, id) => page.evaluate((x) => document.getElementById(x).textContent, id);
  const shown = (page, id) => page.locator('#' + id).isVisible();
  const all = (screen) => until(async () => { for (const p of Object.values(phones)) if (await p.evaluate(() => document.body.dataset.screen) !== screen) return false; return true; });
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  // Chi deve spiegare adesso è quello che ha il pulsante "Comincia".
  const starter = () => until(async () => { for (const [n, p] of Object.entries(phones)) if (await shown(p, 'btn-taboo-start')) return n; return null; }, 25000);

  try {
    // ---- 1. Scelte e squadre -------------------------------------------------------
    const a = await phone('Fabio');
    await a.click('#btn-goto-create');
    await sleep(400);
    await shot(a, 't1-modalita');
    check(await a.evaluate(() => document.querySelector('#opt-mode .key:last-child').getBoundingClientRect().bottom <= window.innerHeight), 'i cinque giochi si vedono tutti senza scorrere');
    await a.click('#opt-mode [data-value="taboo"]');
    await a.waitForSelector('#opt-taboo-seconds:visible');
    check(await shown(a, 'opt-taboo-turns') && !(await shown(a, 'opt-difficulty')) && !(await shown(a, 'opt-seconds')) && !(await shown(a, 'opt-giri')), 'si scelgono solo i secondi e i turni, niente discipline né livello');
    await sleep(300);
    await shot(a, 't2-scelte');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = (await a.textContent('#lobby-code')).trim();
    for (const n of ['Giulia', 'Marco', 'Sara', 'Elena']) {
      const p = await phone(n);
      await p.click('#btn-goto-join'); await p.fill('#input-code', code); await p.click('#btn-join-confirm');
      await p.waitForSelector('#screen-lobby.active');
    }
    const elenco = (p) => p.evaluate(() => [...document.querySelectorAll('#lobby-players li')].map((li) => (li.classList.contains('team-head') ? `[${li.textContent}]` : li.querySelector('.pl-name').textContent.trim())).join(' '));
    await until(async () => (await elenco(a)).includes('Elena'));
    check(await elenco(a) === '[Arancioni] Fabio Marco Elena [Blu] Giulia Sara', 'in sala d\'attesa le squadre sono già fatte');
    await phones.Elena.click('#btn-switch-team');
    check(await until(async () => await elenco(phones.Sara) === '[Arancioni] Fabio Marco [Blu] Giulia Sara Elena'), 'e ognuno può cambiare la sua');
    check(await shown(a, 'btn-shuffle-teams') && !(await shown(phones.Sara, 'btn-shuffle-teams')), 'mescolare tocca a chi conduce');
    await shot(a, 't3-squadre');
    await a.click('#btn-start-game');
    await all('screen-game');

    // ---- 2. Un turno, visto dai tre lati -----------------------------------------------
    const teamOf = (n) => (['Fabio', 'Marco'].includes(n) ? 'a' : 'b');
    const chi = await starter();
    const spiega = phones[chi];
    const compagno = Object.keys(phones).find((n) => n !== chi && teamOf(n) === teamOf(chi));
    const avversari = Object.keys(phones).filter((n) => teamOf(n) !== teamOf(chi));
    check(new RegExp(`Tocca a ${chi}`).test(await text(phones[compagno], 'question-text')) && (await text(spiega, 'question-text')) === 'Tocca a te!', 'tutti sanno a chi tocca');
    await shot(spiega, 't4-pronto');
    await spiega.click('#btn-taboo-start');
    await spiega.waitForSelector('#taboo-card:not(.hidden)');
    await phones[avversari[0]].waitForSelector('#btn-taboo-buzz:not(.hidden)');
    const parola = await text(spiega, 'taboo-word');
    check((await text(phones[avversari[0]], 'taboo-word')) === parola && await spiega.locator('#taboo-list li').count() === 5, 'chi spiega e gli avversari hanno la stessa carta, con cinque parole vietate');
    check(!(await shown(phones[compagno], 'taboo-card')) && !(await phones[compagno].content()).includes(`>${parola}<`), 'chi deve indovinare non ce l\'ha, nemmeno nascosta nella pagina');
    check(await shown(spiega, 'btn-taboo-right') && !(await shown(spiega, 'btn-taboo-buzz')) && !(await shown(phones[avversari[0]], 'btn-taboo-right')), 'a ognuno i suoi tasti');
    check(await spiega.evaluate(() => document.getElementById('btn-taboo-pass').getBoundingClientRect().bottom <= window.innerHeight) && await fits(spiega), 'carta e tasti stanno nello schermo senza scorrere');
    // Un telefono basso: 360 per 640.
    const nemico = phones[avversari[0]];
    await nemico.setViewportSize({ width: 360, height: 640 });
    check(await nemico.evaluate(() => { const r = document.getElementById('btn-taboo-buzz').getBoundingClientRect(); return r.bottom <= window.innerHeight && Math.abs(r.left + r.right - window.innerWidth) < 4; }), 'il pulsante Tabù è al centro e sta nello schermo anche su un telefono basso');
    await shot(nemico, 't6b-basso');
    await nemico.setViewportSize({ width: 390, height: 780 });
    await sleep(500);
    await shot(spiega, 't5-spiega'); await shot(phones[avversari[0]], 't6-avversario'); await shot(phones[compagno], 't7-compagno');
    await spiega.click('#btn-taboo-right');
    check(await until(async () => (await text(spiega, 'taboo-word')) !== parola) && await until(async () => new RegExp(`${parola}: indovinata`).test(await text(phones[compagno], 'taboo-flash'))), 'indovinata: carta nuova e lo sanno tutti');
    await sleep(700);
    await phones[avversari[1]].click('#btn-taboo-buzz');
    check(await until(async () => new RegExp(`Tabù! L'ha chiamato ${avversari[1]}`).test(await text(spiega, 'taboo-flash'))), 'il pulsante degli avversari si sente subito');
    await shot(spiega, 't8-tabu');
    await spiega.reload();
    check(await until(async () => await shown(spiega, 'taboo-card') && await shown(spiega, 'btn-taboo-right'), 5000), 'ricaricando la pagina a metà turno chi spiega ritrova la carta');
    await sleep(700);
    await spiega.click('#btn-taboo-pass');
    check(await until(async () => /Passo \(2\)/.test(await text(spiega, 'btn-taboo-pass'))), 'e può passare');

    // ---- 3. Fino alla fine -----------------------------------------------------------------
    const visti = [chi];
    for (let i = 0; i < 5; i++) {
      const n = await starter();
      if (!n) break;
      visti.push(n);
      if (i === 0) {
        check(await until(async () => new RegExp(`Il turno di ${chi}`).test(await text(phones[compagno], 'taboo-last'))), 'dopo il turno si rivedono le parole');
        await sleep(300);
        await shot(phones[compagno], 't9-riepilogo');
      }
      await phones[n].click('#btn-taboo-start');
      await phones[n].waitForSelector('#taboo-card:not(.hidden)');
      if (teamOf(n) === 'b') { await sleep(750); await phones[n].click('#btn-taboo-right'); }
    }
    check(visti.length === 6 && new Set(visti).size === 5, `hanno spiegato tutti (${visti.join(', ')})`);
    check(await until(() => all('screen-final'), 30000), 'si arriva alla classifica');
    check((await text(a, 'final-winner')) === 'Vincono i Blu' && /^3 a 0/.test(await text(a, 'final-note')) || /^\d a \d/.test(await text(a, 'final-note')), `vince una squadra ("${await text(a, 'final-winner')}", "${await text(a, 'final-note')}")`);
    await sleep(3500);
    await shot(a, 't10-finale');

    // ---- 4. Si cambia gioco: del Tabù non resta niente ------------------------------------------
    await a.click('#btn-change-final');
    await a.click('#opt-mode [data-value="classic"]');
    await a.click('#btn-create-next');
    await a.click('#btn-create-confirm');
    await all('screen-lobby');
    check(!(await shown(a, 'lobby-teams')) && !(await elenco(a)).includes('['), 'in sala d\'attesa le squadre spariscono');
    await a.click('#btn-start-game');
    await until(async () => (await text(a, 'game-progress')) === 'Domanda 1/10');
    check(!(await shown(a, 'taboo-wrap')) && await a.locator('.answer-btn').first().isVisible() && await shown(a, 'question-text'), 'e la Classica parte pulita');

    check(errors.length === 0, 'nessun errore nel browser' + (errors.length ? ': ' + errors.join(' | ') : ''));
    check(!/Error|Errore/.test(log), 'nessun errore del server' + (/Error|Errore/.test(log) ? ': ' + log.slice(0, 500) : ''));
  } catch (err) {
    check(false, 'la prova si è fermata: ' + err.message.slice(0, 500));
    for (const [n, p] of Object.entries(phones)) await shot(p, 'errore-' + n);
  } finally {
    await browser.close();
    server.kill('SIGKILL');
  }
  console.log(failed ? `\n${failed} FALLITI` : '\nTutto a posto');
  process.exit(failed ? 1 : 0);
})();
