// Test end-to-end del Duello: scelte, argomento, sabotaggi, colpi, tutti e quattro i minigiochi giocati
// davvero col dito, premi, finale, e poi in tre con uno che guarda. Con FOTO=cartella salva anche le
// schermate.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_duello.js

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');
const DOMANDE = new Map(require('../server/data/questions.json').map((q) => [q.text, q]));

const PORT = 3474;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await sleep(40); }
  return v;
}

(async () => {
  const server = spawn('node', ['server/server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DUEL_EVERY: '1' } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const pages = [];
  const shot = async (page, name, fullPage = false) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png'), fullPage }); };
  const text = (p, sel) => p.textContent(sel).then((t) => t.trim());
  const screen = (p) => p.evaluate(() => document.querySelector('.screen.active').id);
  const enter = async (name, code) => {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    // L'ultimo stato arrivato a questo telefono: serve a sapere la sequenza e i colori da premere.
    // Appena collegato può arrivare per posta normale, prima che si apra il websocket.
    const legge = (raw) => String(raw).split('\x1e').forEach((packet) => {
      const m = /^42(\["duel:state",.*)$/s.exec(packet);
      if (m) page.duel = JSON.parse(m[1])[1];
    });
    page.on('websocket', (ws) => ws.on('framereceived', ({ payload }) => legge(payload)));
    page.on('response', (res) => { if (/transport=polling/.test(res.url())) res.text().then(legge).catch(() => {}); });
    page.nome = name;
    await page.goto(URL);
    await page.fill('#input-nickname', name);
    if (code) { await page.click('#btn-goto-join'); await page.fill('#input-code', code); await page.click('#btn-join-confirm'); await page.waitForSelector('#screen-lobby.active'); }
    pages.push(page);
    return page;
  };
  const fase = (p, f, round = 0) => until(async () => p.duel && p.duel.phase === f && p.duel.round >= round);
  const vita = (p, chi) => p.evaluate((n) => { const s = [...document.querySelectorAll('.duel-side')].find((x) => x.querySelector('.ds-name').textContent === n); return Number(s.querySelector('.ds-life').textContent); }, chi);
  const giusta = (p) => { const q = DOMANDE.get(p.duel.question.text); return q.answers[q.correctIndex]; };
  const risponde = async (p, bene) => {
    const ok = giusta(p);
    const i = await p.evaluate(([t, b]) => [...document.querySelectorAll('.answer-btn')].findIndex((x) => { const l = x.querySelector('.answer-label-text').textContent; return b ? l === t : l !== t && l !== 'Coperta'; }), [ok, bene]);
    await p.locator('.answer-btn').nth(i).click();
  };
  const inside = (p, sel) => p.evaluate((s) => { const r = [...document.querySelectorAll(s)].pop().getBoundingClientRect(); return window.scrollY === 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth && r.left >= 0; }, sel);
  const pronti = async (due) => { for (const p of due) { await p.waitForSelector('#btn-ready:visible'); await p.click('#btn-ready'); } };

  // Ognuno gioca il minigioco col dito: `bravo` lo vince, l'altro no.
  const MOSSE = {
    async riflessi(p, bene) {
      await p.waitForSelector('.duel-buzz.go', { timeout: 12000 });
      await sleep(bene ? 130 : 480); // sotto i 100 millesimi sarebbe una partenza falsa
      await p.locator('.duel-buzz').dispatchEvent('pointerdown');
    },
    async cronometro(p, bene) {
      await until(async () => await text(p, '#question-text') === '?,??');
      await shot(p, 'd9-cronometro');
      await sleep(bene ? 4900 : 3200);
      await p.locator('.duel-buzz').dispatchEvent('pointerdown');
    },
    async sequenza(p, bene) {
      await until(async () => await text(p, '#question-text') === 'Ripeti');
      const { seq } = p.duel.game.setup;
      for (const [i, c] of seq.entries()) {
        const colore = !bene && i === seq.length - 1 ? (c + 1) % 4 : c;
        await p.locator('.duel-pad').nth(colore).dispatchEvent('pointerdown');
        await sleep(60);
        if (i === 1) await shot(p, 'd10-sequenza');
      }
    },
    async colore(p, bene) {
      await p.waitForSelector('.question-text.duel-ink');
      const { cards } = p.duel.game.setup;
      if (bene) await shot(p, 'd11-colore');
      for (const [i, c] of cards.entries()) await p.locator('.duel-pad').nth(!bene && i < 3 ? (c.ink + 1) % 4 : c.ink).dispatchEvent('pointerdown');
    },
  };

  try {
    // ---- 1. Menu e scelte -------------------------------------------------------------
    const a = await enter('Fabio');
    await a.click('#btn-goto-create');
    await sleep(300);
    await shot(a, 'd0-menu');
    check(await a.evaluate(() => [...document.querySelectorAll('#opt-mode .key')].every((k) => { const r = k.getBoundingClientRect(); return r.bottom <= window.innerHeight && r.top > 0 && k.scrollWidth <= k.clientWidth + 1; })) && await a.locator('#opt-mode .key').count() === 7, 'i sette giochi si vedono tutti senza scorrere');
    await a.click('#opt-mode [data-value="duel"]');
    await a.waitForSelector('#btn-create-next:visible');
    await a.click('#btn-create-next');
    await a.waitForSelector('#opt-duel-life:visible');
    check(await a.locator('#opt-seconds').isVisible() && await a.locator('#opt-difficulty').isVisible() && !(await a.locator('#opt-winningscore').isVisible()), 'si scelgono vita, livello e secondi, non i punti della sfida finale');
    await shot(a, 'd1-scelte', true);
    await a.click('#opt-seconds [data-value="20"]');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = await text(a, '#lobby-code');
    const b = await enter('Giulia', code);
    check(/Uno contro uno, 100 di vita a testa/.test(await text(b, '#lobby-settings')) && !/guardano/.test(await text(b, '#lobby-settings')), 'in sala d\'attesa si legge come si gioca');
    await a.click('#btn-start-game');

    // ---- 2. Domande, sabotaggi e minigiochi -------------------------------------------------
    const visti = new Set();
    const sabotaggi = ['mescola', 'nascondi', 'tempo'];
    let round = 0;
    let ricaricato = false;
    while (visti.size < 4 && round < 8) {
      round += 1;
      await fase(a, 'pick', round); await fase(b, 'pick', round);
      const chi = a.duel.pickerId === a.duel.sides.find((s) => s.nickname === 'Fabio').id ? a : b;
      const altro = chi === a ? b : a;
      if (round === 1) {
        await sleep(3600);
        check(await inside(chi, '.duel-key'), 'argomenti e sabotaggi stanno sullo schermo senza scorrere');
        await shot(chi, 'd2-argomento');
        await shot(altro, 'd3-aspetta');
      }
      if (chi.duel.options) { await sleep(400); check(await chi.locator('.duel-options .duel-key').count() === 3 && await altro.locator('.duel-key').count() === 0, 'le tre domande in premio le vede solo chi le ha vinte'); await shot(chi, 'd13-tre'); }
      const sab = chi.duel.options ? null : sabotaggi.find((s) => chi.duel.sides.find((x) => x.nickname === chi.nome).sabotages.includes(s));
      if (sab) { sabotaggi.splice(sabotaggi.indexOf(sab), 1); await chi.click(`[data-sab="${sab}"]`); }
      await chi.locator('.duel-key').first().click();
      await fase(a, 'question', round); await fase(b, 'question', round);
      if (sab) {
        await altro.waitForSelector('#duel-note:visible');
        const prima = await altro.evaluate(() => [...document.querySelectorAll('.answer-label-text')].map((x) => x.textContent).join('|'));
        if (sab === 'mescola') { await sleep(2100); const dopo = await altro.evaluate(() => [...document.querySelectorAll('.answer-label-text')].map((x) => x.textContent).join('|')); check(prima !== dopo && prima.split('|').sort().join() === dopo.split('|').sort().join(), 'risposte ballerine: cambiano posto, e sono sempre le stesse'); }
        if (sab === 'nascondi') check(prima.split('|').filter((x) => x === 'Coperta').length === 1, 'risposta coperta: ne manca una, e solo a chi è sabotato');
        await shot(altro, `d4-${sab}`);
      }
      if (round === 1) check(await inside(a, '.answer-btn'), 'domanda e risposte stanno sullo schermo senza scorrere');
      const primaA = await vita(a, 'Fabio'); const primaB = await vita(a, 'Giulia');
      const caso = round % 3; // 1: la sa solo Fabio, 2: tutti e due, 0: solo Giulia
      await risponde(a, caso !== 0);
      if (caso === 2) await sleep(500);
      await until(async () => /ha già risposto/.test(await text(b, '#pass-note')));
      await until(async () => /Si aspetta/.test(await text(a, '#pass-note')));
      if (round === 1) check(/Fabio ha già risposto/.test(await text(b, '#pass-note')) && /Si aspetta Giulia/.test(await text(a, '#pass-note')), 'si vede che l\'altro ha già risposto');
      if (caso === 1) await b.click('#btn-pass');
      else await risponde(b, true).catch(() => b.click('#btn-pass')); // la giusta può essere quella coperta
      await fase(a, 'hit', round);
      if (round === 1) { await sleep(350); await shot(b, 'd5-colpo'); }
      await until(async () => (await vita(a, 'Fabio')) !== primaA || (await vita(a, 'Giulia')) !== primaB, 2500);
      const h = a.duel.outcome.hit;
      if (h) check(await until(async () => (await vita(b, a.duel.sides.find((s) => s.id === h.on).nickname)) === h.left, 3000), `domanda ${round}: ${await text(b, '#duel-note')}`);
      await sleep(900);
      if (round === 2) await shot(a, 'd6-esito');
      if (a.duel.outcome.ko) break;
      await pronti([a, b]);

      await fase(a, 'brief', round); await fase(b, 'brief', round);
      const { name } = a.duel.game;
      visti.add(name);
      await sleep(500);
      await shot(a, `d7-${name}`);
      await a.click('#duel-ok');
      await until(async () => /Fabio ha capito, manchi tu/.test(await text(b, '.duel-status')));
      if (round === 1) {
        check(/manchi tu/.test(await text(b, '.duel-status')) && a.duel.phase === 'brief', 'il minigioco non parte finché non hanno capito tutti e due');
        check(await inside(a, '#duel-ok'), 'regole, premio e "Capito" stanno sullo schermo senza scorrere');
      }
      await b.click('#duel-ok');
      await fase(a, 'play', round); await fase(b, 'play', round);
      if (!ricaricato && name !== 'riflessi') {
        ricaricato = true;
        b.duel = null; await b.reload(); await fase(b, 'play', round);
      }
      const vince = round % 2 ? a : b;
      if (name === 'riflessi') { await sleep(600); await shot(a, 'd8-rosso'); }
      await Promise.all([a, b].map((p) => MOSSE[name](p, p === vince)));
      if (name === 'riflessi') await shot(a, 'd8-verde');
      const fine = await until(async () => a.duel.phase === 'prize' && a.duel, 20000);
      check(fine && fine.sides.find((s) => s.id === fine.game.winnerId)?.nickname === vince.nome, `${name}: vince ${vince.nome} (${await a.evaluate(() => [...document.querySelectorAll('.duel-results li')].map((x) => x.innerText.replace(/\s+/g, ' ')).join(' / '))})`);
      await sleep(500);
      await shot(a, `d12-premio-${name}`);
      await pronti([a, b]);
    }
    check(visti.size === 4, `giocati tutti e quattro i minigiochi (${[...visti].join(', ')})`);

    // ---- 3. Fino al tappeto -----------------------------------------------------------------------
    for (let i = 0; i < 20 && await screen(a) === 'screen-game'; i++) {
      const f = await until(async () => (await screen(a) !== 'screen-game' ? 'fine' : ['pick', 'question'].includes(a.duel.phase) && a.duel.phase), 20000);
      if (f !== 'pick') { if (f === 'fine') break; } else {
        const chi = a.duel.sides.find((s) => s.id === a.duel.pickerId).nickname === 'Fabio' ? a : b;
        await chi.locator('.duel-key').first().click();
      }
      const r = a.duel.round;
      await fase(a, 'question', r); await fase(b, 'question', r);
      await risponde(a, true).catch(() => {}); await b.click('#btn-pass').catch(() => {});
      await fase(a, 'hit', r);
      if (a.duel.outcome.ko) { await sleep(500); await shot(a, 'd14-ko'); break; }
      await pronti([a, b]);
      await fase(a, 'brief', r);
      await a.click('#duel-ok'); await b.click('#duel-ok');
      await fase(a, 'play', r);
      await until(async () => { for (const p of [a, b]) if (p.duel.phase === 'play') for (const sel of ['.duel-buzz:enabled', '.duel-pad']) if (await p.locator(sel).count()) await p.locator(sel).first().dispatchEvent('pointerdown'); return a.duel.phase === 'prize'; }, 90000);
      await pronti([a, b]);
    }
    await until(async () => await screen(a) === 'screen-final', 15000);
    check(/Vince Fabio/.test(await text(a, '#final-winner')) && /di vita su 100/.test(await text(a, '#final-note')), `finale: ${await text(a, '#final-winner')}. ${await text(a, '#final-note')}`);
    await sleep(4500);
    await shot(a, 'd15-finale', true);

    // ---- 4. In tre: uno guarda ---------------------------------------------------------------------
    const c = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
    c.on('pageerror', (e) => errors.push(`Marco: ${e.message}`));
    await a.click('#btn-change-final');
    await a.click('#opt-mode [data-value="duel"]'); await a.waitForSelector('#btn-create-next:visible'); await a.click('#btn-create-next'); await a.click('#btn-create-confirm');
    await until(async () => await screen(a) === 'screen-lobby');
    await c.goto(URL); await c.fill('#input-nickname', 'Marco'); await c.click('#btn-goto-join'); await c.fill('#input-code', code); await c.click('#btn-join-confirm'); await c.waitForSelector('#screen-lobby.active');
    await until(async () => /chi vince resta/.test(await text(a, '#lobby-settings')));
    check(/chi vince resta/.test(await text(a, '#lobby-settings')), 'in tre la sala d\'attesa dice che chi vince resta');
    a.duel = null;
    await a.click('#btn-start-game');
    await fase(a, 'pick', 1);
    check(a.duel.sides.map((s) => s.nickname).sort().join() === 'Fabio,Marco', 'il vincitore resta, e lo sfida chi non ha ancora giocato');
    await until(async () => /Stavolta guardi/.test(await text(b, '#duel-note')));
    await sleep(3000);
    await shot(b, 'd16-guarda');
    check(await b.locator('.duel-key:enabled').count() === 0 && !(await b.locator('#btn-ready').isVisible()), 'chi guarda non ha niente da premere');
    for (const p of [a, b, c]) check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'tutto sta nella larghezza del telefono');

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
