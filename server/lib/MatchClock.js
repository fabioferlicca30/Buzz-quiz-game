// L'orologio di una partita. Ogni attesa del gioco passa di qui invece che da setTimeout, perché
// la partita si possa fermare in un punto qualsiasi e far ripartire da lì, oppure buttare via
// senza che un timer dimenticato la faccia andare avanti da sola.

// Alla ripresa, a chi deve rispondere resta almeno questo tempo: si rientra dal telefono, e
// ritrovarsi con mezzo secondo sul cronometro vorrebbe dire perdere la domanda.
const MIN_LEFT_MS = 8000;

// Quanto resta di una scadenza dopo una pausa. `total` è la sua durata intera: non la si supera.
function leftAfterPause(left, total) {
  return left <= 0 ? 0 : Math.max(left, Math.min(total, MIN_LEFT_MS));
}

class MatchClock {
  constructor() {
    this.timers = new Set();
    this.paused = false;
    this.stopped = false;
    this.held = []; // chi aspetta che l'orologio riparta per andare avanti
  }

  // Tra `ms` chiama `fn`. Con `deadline` è il tempo dato a qualcuno per fare qualcosa.
  after(ms, fn, { deadline = false } = {}) {
    const timer = { fn, total: ms, left: ms, deadline, since: Date.now(), handle: null };
    if (this.stopped) return timer;
    this.timers.add(timer);
    if (!this.paused) this.arm(timer);
    return timer;
  }

  arm(timer) {
    timer.since = Date.now();
    timer.handle = setTimeout(() => {
      this.timers.delete(timer);
      timer.fn();
    }, timer.left);
  }

  cancel(timer) {
    clearTimeout(timer.handle);
    this.timers.delete(timer);
  }

  wait(ms) {
    return this.hold(new Promise((resolve) => { this.after(ms, resolve); }));
  }

  // Un'attesa può finire nello stesso istante in cui la partita si ferma (l'ultimo risponde
  // mentre gli altri escono): il gioco va avanti solo quando l'orologio cammina di nuovo.
  async hold(promise) {
    const value = await promise;
    while (this.paused || this.stopped) await new Promise((resolve) => { this.held.push(resolve); });
    return value;
  }

  pause() {
    if (this.paused || this.stopped) return;
    this.paused = true;
    const now = Date.now();
    for (const timer of this.timers) {
      clearTimeout(timer.handle);
      timer.left = Math.max(0, timer.left - (now - timer.since));
    }
  }

  resume() {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    for (const timer of this.timers) {
      if (timer.deadline) timer.left = leftAfterPause(timer.left, timer.total);
      this.arm(timer);
    }
    this.held.splice(0).forEach((go) => go());
  }

  // Partita abbandonata: nessuna attesa finirà mai più.
  stop() {
    this.stopped = true;
    this.held = [];
    for (const timer of this.timers) clearTimeout(timer.handle);
    this.timers.clear();
  }
}

module.exports = { MatchClock, leftAfterPause, MIN_LEFT_MS };
