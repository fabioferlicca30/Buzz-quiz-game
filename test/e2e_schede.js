// Test end-to-end con CINQUE SCHEDE DELLO STESSO BROWSER, come si prova il gioco da soli: le
// schede dietro vengono congelate, che è quello che fanno tablet e telefoni, e il server le dà
// per cadute. Poi: uscita dalla partita, sala da cui la si segue, rientro.
//
// È nato da un caso reale: tornando sulla prima scheda per avviare, il ruolo era passato a un
// altro giocatore, e così via a ogni cambio di scheda.
//
// NON fa parte di `npm test`: richiede Playwright e Google Chrome installati. Si lancia a mano:
//   npm install --no-save playwright
//   node test/e2e_schede.js        (con FOTO=cartella salva anche le schermate)

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/npm-tools/node_modules/playwright'); }
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 3463;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + msg); if (!cond) failed++; };

async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await sleep(120); }
  return v;
}
const lobby = (page) => page.evaluate(() => ({
  screen: document.querySelector('.screen.active')?.id,
  names: [...document.querySelectorAll('#lobby-players .pl-name')].map((e) => e.childNodes[0].textContent.trim()),
  off: document.querySelectorAll('#lobby-players .pl-off').length,
  owner: [...document.querySelectorAll('#lobby-players li')].find((li) => li.textContent.includes('ha creato'))?.querySelector('.pl-name').childNodes[0].textContent.trim(),
  canStart: !document.getElementById('btn-start-game').classList.contains('hidden'),
  error: document.getElementById('lobby-error').textContent,
  wait: document.getElementById('lobby-wait-msg').textContent,
}));
const outside = (page) => page.evaluate(() => ({
  screen: document.querySelector('.screen.active')?.id,
  phase: document.getElementById('outside-phase').textContent,
  where: document.getElementById('outside-where').textContent,
  rows: [...document.querySelectorAll('#outside-players li')].map((e) => e.textContent),
  button: document.getElementById('btn-return-match').textContent,
  leaveVisible: getComputedStyle(document.getElementById('btn-leave-match')).display !== 'none',
}));

(async () => {
  // Battito accorciato: una scheda congelata viene data per caduta dopo due secondi, non 45. E
  // anche la tolleranza: 12 secondi invece di 60, per vedere cosa succede quando scade.
  const server = spawn('node', ['server/server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), PING_INTERVAL_MS: '1000', PING_TIMEOUT_MS: '1000', RECONNECT_GRACE_MS: '12000' } });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await sleep(1500);
  const browser = await playwright.chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } }); // UNO solo: memoria condivisa tra le schede
  const errors = [];
  const cdp = new Map();
  const newTab = async (name) => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('dialog', (d) => d.accept());
    cdp.set(page, await ctx.newCDPSession(page));
    await page.goto(URL);
    return page;
  };
  // Per addormentare davvero una scheda si ferma il suo JavaScript: "Page.setWebLifecycleState"
  // qui non basta, la pagina continua a rispondere al server.
  const sleepTab = async (page) => {
    await cdp.get(page).send('Debugger.enable');
    await cdp.get(page).send('Debugger.pause');
    cdp.get(page).send('Runtime.evaluate', { expression: '1' }).catch(() => {});
  };
  const wakeTab = async (page) => {
    await cdp.get(page).send('Debugger.resume').catch(() => {});
    await cdp.get(page).send('Debugger.disable');
    await page.bringToFront();
  };
  const shot = async (page, name) => { if (process.env.FOTO) await page.screenshot({ path: path.join(process.env.FOTO, name + '.png') }); };

  try {
    // ---- 1. Fabio1 crea la stanza, gli altri entrano da altre schede ----------
    const tabs = [await newTab('Fabio1')];
    const a = tabs[0];
    await a.fill('#input-nickname', 'Fabio1');
    await a.click('#btn-goto-create');
    await a.click('#opt-mode [data-value="impostor"]');
    await a.click('#btn-create-confirm');
    await a.waitForSelector('#screen-lobby.active');
    const code = (await a.textContent('#lobby-code')).trim();
    await sleepTab(a);
    await sleep(2600); // il server la dà per caduta prima ancora che entri il secondo

    for (let i = 2; i <= 5; i++) {
      const t = await newTab('Fabio' + i);
      const casa = await t.evaluate(() => document.querySelector('.screen.active')?.id);
      if (i === 2) check(casa === 'screen-home', 'una scheda nuova parte dalla schermata iniziale, non ruba il posto a quella che dorme');
      await t.fill('#input-nickname', 'Fabio' + i);
      await t.click('#btn-goto-join');
      await t.fill('#input-code', code);
      await t.click('#btn-join-confirm');
      await t.waitForSelector('#screen-lobby.active');
      tabs.push(t);
      if (i < 5) await sleepTab(t);
    }
    await sleep(2600);
    const vista5 = await lobby(tabs[4]);
    check(vista5.names.join() === 'Fabio1,Fabio2,Fabio3,Fabio4,Fabio5', 'in sala d\'attesa ci sono tutti e cinque, una volta sola e in ordine');
    check(vista5.off === 4 && vista5.owner === 'Fabio1', 'quelli che dormono risultano in pausa, e la stanza resta di Fabio1');
    check(!vista5.canStart && /Fabio1/.test(vista5.wait), 'e l\'ultima scheda non può avviare: dice che tocca a Fabio1');
    await shot(tabs[4], '1-sala-schede-dormienti');

    // ---- 2. Giro di tutte le schede, avanti e indietro -------------------------
    await sleepTab(tabs[4]);
    let sempreFabio1 = true;
    for (const i of [1, 3, 2, 4]) {
      await wakeTab(tabs[i]);
      await sleep(1500);
      const v = await lobby(tabs[i]);
      if (v.canStart || v.owner !== 'Fabio1' || v.names.length !== 5) sempreFabio1 = false;
      await sleepTab(tabs[i]);
      await sleep(2300);
    }
    check(sempreFabio1, 'passando da una scheda all\'altra nessuna si prende il ruolo, e nessuna compare due volte');
    await wakeTab(a);
    const vista1 = await until(async () => { const v = await lobby(a); return v.canStart && v.names.length === 5 ? v : null; });
    check(Boolean(vista1) && vista1.owner === 'Fabio1', 'tornando sulla prima scheda il ruolo è ancora di Fabio1, con il pulsante per avviare');

    // ---- 3. Ricaricare la scheda di chi ha creato la stanza ----------------------
    await a.reload();
    const ricaricata = await until(async () => { const v = await lobby(a); return v.screen === 'screen-lobby' && v.canStart ? v : null; });
    check(Boolean(ricaricata) && ricaricata.names.length === 5, 'ricaricandola non cambia niente e non compare un doppione');

    // ---- 4. Si parte, anche se le altre quattro dormono --------------------------
    await a.click('#btn-start-game');
    await until(async () => (await a.evaluate(() => document.querySelector('.screen.active')?.id)) === 'screen-game');
    await until(async () => (await a.textContent('#impostor-role')).length > 0);
    check(Boolean(await a.textContent('#impostor-role')), 'la partita parte dalla prima scheda');
    let svegli = 0;
    for (const t of tabs.slice(1)) {
      await wakeTab(t);
      if (await until(async () => (await t.evaluate(() => document.querySelector('.screen.active')?.id === 'screen-game' && document.getElementById('impostor-role').textContent.length > 0)))) svegli++;
    }
    check(svegli === 4, `risvegliando le altre, tutte entrano in partita col loro ruolo (${svegli}/4)`);

    // ---- 5. Si gioca saltando da una scheda all'altra, ricaricando ogni volta -----
    let consegnate = 0;
    for (let n = 0; n < 6; n++) {
      const diTurno = await until(async () => {
        for (const t of tabs) if (await t.locator('#impostor-word-input').isVisible()) return t;
        return null;
      }, 9000);
      if (!diTurno) break;
      if (n % 2 === 0) { await diTurno.reload(); await diTurno.waitForSelector('#impostor-word-input:visible', { timeout: 6000 }).catch(() => {}); }
      await diTurno.fill('#impostor-word-input', 'parola' + 'abcdefgh'[n]).catch(() => {});
      await diTurno.click('#impostor-word-send').catch(() => {});
      if (await until(async () => (await a.textContent('#impostor-board')).includes('parola' + 'abcdefgh'[n]), 3000)) consegnate++;
    }
    check(consegnate === 6, `sei turni di fila, metà dopo aver ricaricato la scheda: parole arrivate ${consegnate}/6`);

    // Quattro schede dormono ben oltre la tolleranza. Se il gioco le desse per perse salterebbe i
    // loro turni; invece quella davanti garantisce per tutte.
    for (const t of tabs.slice(1)) await sleepTab(t);
    await a.bringToFront();
    await sleep(17000);
    const inPausa = await a.evaluate(() => [...document.querySelectorAll('#lobby-players .pl-off')].map((e) => e.textContent));
    for (const t of tabs.slice(1)) { await wakeTab(t); await sleep(300); }
    const attivi = await until(async () => { let n = 0; for (const t of tabs) if (await t.evaluate(() => document.querySelector('.screen.active')?.id === 'screen-game')) n++; return n === 5 ? n : null; });
    check(inPausa.length === 4 && inPausa.every((x) => x === 'scheda in pausa'), `quattro schede ferme da 17 secondi con 12 di tolleranza: per il server sono ancora in partita (${inPausa.join(', ')})`);
    check(attivi === 5, 'e risvegliate sono tutte di nuovo in gioco');

    // ---- 6. Uscire dalla partita e seguirla da fuori ------------------------------
    const b = tabs[1];
    await b.bringToFront();
    await b.click('#btn-exit-toggle');
    await b.click('#btn-leave-match');
    const fuori = await until(async () => { const v = await outside(b); return v.screen === 'screen-outside' ? v : null; });
    check(Boolean(fuori), 'uscendo dalla partita si arriva nella sala di chi è fuori');
    check(fuori && fuori.phase === 'Impostore' && /^Manche 1 di 5, giro \d di 3$/.test(fuori.where), `si vede a che punto è ("${fuori && fuori.where}")`);
    check(fuori && fuori.rows.length === 5 && fuori.button === 'Rientra in partita' && !fuori.leaveVisible, 'con tutti i giocatori e il pulsante per rientrare');
    await shot(b, '2-fuori-dalla-partita');
    const testo = await b.evaluate(() => document.getElementById('screen-outside').textContent);
    const parola = await a.evaluate(() => document.querySelector('#impostor-role .role-word').textContent);
    check(!testo.includes(parola), 'senza la parola segreta');

    // La sala si aggiorna da sola mentre gli altri giocano.
    const prima = JSON.stringify(await outside(b));
    for (let n = 0; n < 9; n++) {
      const t = await until(async () => { for (const x of tabs) if (x !== b && await x.locator('#impostor-word-input').isVisible()) return x; return null; }, 4000);
      if (!t) break;
      await t.fill('#impostor-word-input', 'voce' + 'abcdefghi'[n]).catch(() => {});
      await t.click('#impostor-word-send').catch(() => {});
      await sleep(250);
    }
    const dopo = await outside(b);
    check(JSON.stringify(dopo) !== prima, `l'andamento si aggiorna da solo (ora: "${dopo.where}")`);

    // Ricaricando da fuori si resta fuori, non si viene ributtati dentro.
    await b.reload();
    const ancoraFuori = await until(async () => (await outside(b)).screen === 'screen-outside');
    check(Boolean(ancoraFuori), 'ricaricando la pagina si resta nella sala, non si viene ributtati in partita');

    await b.click('#btn-return-match');
    const dentro = await until(async () => b.evaluate(() => document.querySelector('.screen.active')?.id === 'screen-game' && document.getElementById('impostor-role').textContent.length > 0));
    check(Boolean(dentro), '"Rientra in partita" riporta dentro, col proprio ruolo');

    // ---- 7. Uscire dalla stanza libera il posto -----------------------------------
    await tabs[4].bringToFront();
    await tabs[4].click('#btn-exit-toggle');
    await tabs[4].click('#btn-leave-session');
    const aCasa = await until(async () => (await tabs[4].evaluate(() => document.querySelector('.screen.active')?.id)) === 'screen-home');
    await sleep(600);
    check(Boolean(aCasa) && (await tabs[4].evaluate(() => document.querySelector('.screen.active')?.id)) === 'screen-home', 'uscendo dalla stanza si torna alla schermata iniziale e ci si resta');

    check(errors.length === 0, 'nessun errore nelle schede' + (errors.length ? ': ' + errors.join(' | ') : ''));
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
