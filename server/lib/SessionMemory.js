// Memoria della serata: tutto ciò che è già stato chiesto, perché non torni.
//
// Prima ogni mazzo aveva il suo elenco, e l'elenco moriva con la stanza: bastava crearne una
// nuova (ad esempio per cambiare modalità) e le domande ricominciavano da capo. Adesso la memoria
// è una sola per domande, problemi, caselle delle griglie e parole dell'Impostore, e la portano
// con sé i TELEFONI: ogni giocatore, entrando in una stanza, dice cosa ha già visto. Così regge
// anche a una stanza nuova, a un riavvio del server e a un aggiornamento del gioco.
//
// Tre regole:
//  1. ciò che è uscito nella serata non esce più finché c'è altro da chiedere;
//  2. se il livello richiesto è finito si passa al livello più VICINO, non a uno a caso;
//  3. solo quando è finito tutto si ricomincia, da ciò che è uscito da più tempo.
// In più, a parità di condizioni, si preferisce ciò che non è mai uscito nemmeno nelle serate
// precedenti.

const crypto = require('crypto');

const SESSION_MS = 12 * 60 * 60 * 1000; // una serata: oltre, una domanda può tornare
const MAX_IMPORT = 8000; // quante voci si accettano da un telefono (il mazzo intero sta sotto)
const KEY_RE = /^[a-z]{1,2}[0-9A-Za-z_-]{1,24}$/;
const LEVELS = ['facile', 'medio', 'difficile', 'superdifficile', 'impossibile'];

// Chiave corta per ciò che non ha già un id suo (caselle delle griglie, parole dell'Impostore).
function keyFor(prefix, text) {
  return prefix + crypto.createHash('sha1').update(String(text)).digest('hex').slice(0, 10);
}

function levelDistance(wanted, level) {
  const a = LEVELS.indexOf(wanted);
  const b = LEVELS.indexOf(level);
  return a === -1 || b === -1 ? 0 : Math.abs(a - b);
}

function randomOf(list) {
  return list[Math.floor(Math.random() * list.length)];
}

class SessionMemory {
  constructor() {
    this.seen = new Map(); // chiave -> quando è uscita (ms)
    this._last = 0;
  }

  mark(key, ts = null) {
    if (!key) return;
    // Sempre crescente: due cose uscite nello stesso millisecondo devono restare in ordine.
    const when = ts === null ? Math.max(Date.now(), this._last + 1) : ts;
    if (ts === null) this._last = when;
    this.seen.set(key, Math.max(when, this.seen.get(key) || 0));
  }

  // Quando è uscita l'ultima volta (0 = mai).
  when(key) {
    return this.seen.get(key) || 0;
  }

  inSession(key) {
    const ts = this.when(key);
    return ts > 0 && Date.now() - ts < SESSION_MS;
  }

  // Unisce ciò che arriva da un telefono: { chiave: minuti trascorsi da quando l'ha vista }.
  // Si mandano i minuti e non l'ora, perché gli orologi dei telefoni non vanno d'accordo.
  // È roba che arriva da fuori: si accetta solo se ha la forma giusta. Nel caso peggiore un
  // elenco falso fa sembrare tutto già visto, e il gioco ricomincia dalle più vecchie.
  merge(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
    let n = 0;
    for (const key of Object.keys(raw)) {
      if (n >= MAX_IMPORT) break;
      const minutes = raw[key];
      if (!KEY_RE.test(key) || typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) continue;
      this.mark(key, Math.max(1, Date.now() - Math.round(minutes * 60000)));
      n++;
    }
    return n;
  }

  // Sceglie da `items` seguendo le tre regole. `key` e `level` dicono come leggere un elemento;
  // con difficoltà 'misto' (o assente) tutti i livelli valgono uguale.
  pick(items, { difficulty = null, key = (x) => x.id, level = (x) => x.difficulty } = {}) {
    if (!items.length) return null;
    const dist = (x) => (difficulty && difficulty !== 'misto' ? levelDistance(difficulty, level(x)) : 0);

    const available = items.filter((x) => !this.inSession(key(x)));
    if (available.length) {
      const nearest = Math.min(...available.map(dist));
      const pool = available.filter((x) => dist(x) === nearest);
      const never = pool.filter((x) => !this.when(key(x)));
      if (never.length) return randomOf(never);
      return pool.reduce((a, b) => (this.when(key(b)) < this.when(key(a)) ? b : a));
    }

    // Già uscito tutto: si ricomincia dalla metà vista da più tempo, così la distanza tra una
    // ripetizione e l'altra resta sempre lunga almeno mezzo mazzo.
    const oldest = [...items].sort((a, b) => this.when(key(a)) - this.when(key(b)));
    const half = oldest.slice(0, Math.max(1, Math.ceil(oldest.length / 2)));
    const nearest = Math.min(...half.map(dist));
    return half.find((x) => dist(x) === nearest);
  }
}

module.exports = { SessionMemory, keyFor, SESSION_MS };
