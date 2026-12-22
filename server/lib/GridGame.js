const fs = require('fs');
const path = require('path');
const { keyFor } = require('./SessionMemory');

const DATA_PATH = path.join(__dirname, '..', 'data', 'griddata.json');

// Mappa categoria del gioco -> dataset della griglia
const CATEGORY_TO_DATASET = {
  Calcio: 'calcio',
  'Formula 1': 'formula1',
  'Cinema e TV': 'cinema',
  'Serie TV': 'cinema',
  Geografia: 'geografia',
};

// Quali tipi di attributo possono fare da CRITERIO di riga/colonna, per dataset.
//
// PERCHÉ SERVE: la griglia accetta una risposta solo se il soggetto ha l'attributo nel database.
// Se un tipo di dato è incompleto, il gioco RIFIUTA risposte giuste — che per chi gioca è
// indistinguibile da un bug. Esempio reale: Yannick Carrasco è belga e ha giocato nell'Atlético,
// ma nel database ha solo i club; una casella "Belgio × Atlético" lo darebbe per sbagliato.
//
// Quindi un tipo entra qui solo se è noto per (quasi) TUTTI i soggetti del dataset.
// I tipi esclusi restano nel database e continuano a valere come informazione: semplicemente
// non vengono mai proposti come intestazione di riga o colonna.
const CRITERIA_TYPES = {
  // I club sono completi per tutti i 2500+ calciatori (vengono dai roster).
  // nazione (13% dei soggetti) e trofeo (8%) sono troppo sparsi: esclusi.
  calcio: ['club'],
  // Tutti i piloti hanno scuderia, nazionalità e compagni calcolati dagli anni.
  formula1: ['team', 'nazione', 'titolo', 'compagno'],
  // Dataset compilato a mano, ogni voce ha tutti i campi.
  cinema: ['film', 'serie', 'regista', 'premio'],
  geografia: ['confina', 'continente', 'mare', 'ue', 'euro', 'grande', 'popoloso'],
};

// I 24 club di cui è stato caricato il roster COMPLETO da Wikipedia.
//
// Nel database compaiono anche altri club (Ajax, Benfica, Porto...), ma solo perché citati
// nella scheda di qualche giocatore: di quelli NON abbiamo la rosa completa. Usarli come
// criterio ricrea lo stesso difetto della nazionalità — una casella "Ajax × Juventus"
// rifiuterebbe un giocatore che ci ha giocato davvero ma la cui scheda non lo riporta.
// Quando si carica il roster di un nuovo club, va aggiunto qui.
const CLUB_CON_ROSTER_COMPLETO = new Set([
  'Juventus', 'Milan', 'Inter', 'Napoli', 'Roma',
  'Real Madrid', 'Barcellona', 'Atletico Madrid', 'Valencia', 'Sevilla', 'Athletic Bilbao',
  'Manchester United', 'Liverpool', 'Arsenal', 'Chelsea', 'Manchester City', 'Tottenham',
  'Bayern Monaco', 'Borussia Dortmund', 'Bayer Leverkusen',
  'Paris Saint-Germain', 'Marsiglia', 'Lione', 'Monaco',
]);

function normalize(s) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // toglie gli accenti
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

class GridGame {
  constructor() {
    this.data = {};
    this.index = {};
    this.load();
  }

  load() {
    try {
      this.data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf-8'));
    } catch (err) {
      console.error('Impossibile leggere griddata.json.', err);
      this.data = {};
    }
  }

  // Le categorie di gioco che supportano la sfida a griglia.
  supportsCategory(category) {
    const key = CATEGORY_TO_DATASET[category];
    return Boolean(key && this.data[key] && Object.keys(this.data[key].subjects || {}).length > 0);
  }

  supportedCategories() {
    return Object.keys(CATEGORY_TO_DATASET).filter((c) => this.supportsCategory(c));
  }

  // Etichetta leggibile di un attributo: "club:Juventus" -> "Ha giocato nel/nella Juventus"
  labelFor(datasetKey, attr) {
    const [type, value] = attr.split(':');
    const prefix = (this.data[datasetKey].criteria || {})[type];
    if (!prefix) return value;
    return prefix ? `${prefix} ${value}` : value;
  }

  // Tutti i soggetti che hanno ENTRAMBI gli attributi indicati.
  solutionsFor(datasetKey, attrA, attrB) {
    const subjects = this.data[datasetKey].subjects || {};
    return Object.keys(subjects).filter((name) => subjects[name].includes(attrA) && subjects[name].includes(attrB));
  }

  // Criteri utilizzabili e soluzioni di ogni coppia di criteri, calcolati una volta sola per
  // dataset: servono a scegliere tra molte griglie senza riscorrere migliaia di nomi ogni volta.
  indexFor(datasetKey) {
    if (this.index[datasetKey]) return this.index[datasetKey];
    const subjects = this.data[datasetKey].subjects || {};

    // Raccoglie tutti gli attributi che compaiono almeno 2 volte (altrimenti è troppo difficile),
    // limitandosi ai tipi il cui dato è completo (vedi CRITERIA_TYPES: usare un tipo incompleto
    // farebbe rifiutare risposte corrette).
    const allowedTypes = CRITERIA_TYPES[datasetKey] || Object.keys(this.data[datasetKey].criteria || {});
    const isUsable = (a) => {
      const [tipo, valore] = a.split(':');
      if (!allowedTypes.includes(tipo)) return false;
      // Nel calcio, solo i club di cui abbiamo la rosa completa possono fare da criterio.
      return !(datasetKey === 'calcio' && tipo === 'club' && !CLUB_CON_ROSTER_COMPLETO.has(valore));
    };
    const counts = {};
    const pairs = new Map(); // "a|b" (in ordine alfabetico) -> nomi che soddisfano entrambi
    const partners = new Map(); // criterio -> criteri con cui ha almeno una soluzione
    for (const [name, attrs] of Object.entries(subjects)) {
      const mine = [...new Set(attrs)].filter(isUsable).sort();
      mine.forEach((a) => { counts[a] = (counts[a] || 0) + 1; });
      for (let i = 0; i < mine.length; i++) {
        for (let j = i + 1; j < mine.length; j++) {
          const k = `${mine[i]}|${mine[j]}`;
          if (!pairs.has(k)) pairs.set(k, []);
          pairs.get(k).push(name);
        }
      }
    }
    for (const k of [...pairs.keys()]) {
      const [a, b] = k.split('|');
      if (counts[a] < 2 || counts[b] < 2) { pairs.delete(k); continue; }
      if (!partners.has(a)) partners.set(a, []);
      if (!partners.has(b)) partners.set(b, []);
      partners.get(a).push(b);
      partners.get(b).push(a);
    }
    this.index[datasetKey] = { pairs, partners };
    return this.index[datasetKey];
  }

  // La chiave con cui una casella viene ricordata nella serata. "Juventus × Milan" e
  // "Milan × Juventus" sono la stessa domanda.
  cellKey(datasetKey, attrA, attrB) {
    return keyFor('g', `${datasetKey}|${[attrA, attrB].sort().join('|')}`);
  }

  // Genera una griglia 2x2: 2 criteri per le righe, 2 per le colonne, con la garanzia che
  // OGNI casella abbia almeno una risposta valida. Restituisce null se non ci riesce.
  //
  // Con `memory` (la memoria della serata) evita le caselle già proposte: è la casella, non la
  // griglia intera, la vera domanda. Se non ne esiste più una tutta nuova, tiene quella che ne
  // ripete di meno, e a parità quella vista da più tempo.
  generateGrid(category, memory = null) {
    const datasetKey = CATEGORY_TO_DATASET[category];
    if (!datasetKey || !this.data[datasetKey]) return null;
    const { pairs, partners } = this.indexFor(datasetKey);
    if (partners.size < 4) return null;

    const key = (a, b) => this.cellKey(datasetKey, a, b);
    const solutions = (a, b) => pairs.get(a < b ? `${a}|${b}` : `${b}|${a}`) || [];
    const any = (list) => list[Math.floor(Math.random() * list.length)];

    // Si parte da una casella mai uscita, se ce n'è ancora: le altre tre si costruiscono attorno.
    const all = [...pairs.keys()].map((k) => k.split('|'));
    const fresh = memory ? all.filter(([a, b]) => !memory.inSession(key(a, b))) : all;

    let best = null;
    const tries = memory ? 1500 : 400;
    for (let attempt = 0; attempt < tries; attempt++) {
      // Qualche casella nuova può non incastrarsi in nessuna griglia: se dopo molti tentativi non
      // si è trovato niente di tutto nuovo, si riparte da una casella qualunque.
      let [r1, c1] = any(fresh.length && attempt < tries * 0.6 ? fresh : all);
      if (Math.random() < 0.5) [r1, c1] = [c1, r1];
      const c2 = any(partners.get(r1));
      const r2 = any(partners.get(c1));
      const rows = [r1, r2];
      const cols = [c1, c2];
      if (new Set([...rows, ...cols]).size !== 4) continue;

      const cells = [];
      for (const r of rows) for (const c of cols) cells.push({ row: r, col: c, solutions: solutions(r, c) });
      if (cells.some((cell) => cell.solutions.length === 0)) continue;

      // Scarta le griglie banali: se esiste un unico soggetto che risolve da solo tutte e 4 le
      // caselle, il gioco perde interesse (basta scriverlo quattro volte).
      if (cells[0].solutions.some((name) => cells.every((cell) => cell.solutions.includes(name)))) continue;

      const stamps = memory ? cells.map((cell) => key(cell.row, cell.col)).filter((k) => memory.inSession(k)).map((k) => memory.when(k)) : [];
      const repeated = stamps.length;
      const newest = Math.max(0, ...stamps);
      if (best && (repeated > best.repeated || (repeated === best.repeated && newest >= best.newest))) continue;

      // Verifica che la griglia sia DAVVERO completabile: servono 4 nomi DISTINTI, uno per
      // casella (non si può riusare lo stesso nome). Senza questo controllo si generano griglie
      // impossibili, in cui una casella ha come unica soluzione un nome già necessario altrove.
      if (!this.hasPerfectMatching(cells)) continue;

      best = {
        repeated,
        newest,
        grid: {
          category,
          datasetKey,
          rows: rows.map((r) => ({ attr: r, label: this.labelFor(datasetKey, r) })),
          cols: cols.map((c) => ({ attr: c, label: this.labelFor(datasetKey, c) })),
          // Le soluzioni NON vengono mai inviate al client: restano solo lato server.
          cells,
        },
      };
      if (repeated === 0) break;
    }
    return best ? best.grid : null;
  }

  // Le chiavi delle caselle di una griglia, da ricordare quando viene proposta.
  keysOf(grid) {
    return grid.cells.map((cell) => this.cellKey(grid.datasetKey, cell.row, cell.col));
  }

  // Verifica (con backtracking, sono solo 4 caselle) che si possa assegnare a ciascuna casella
  // un nome DIVERSO: garantisce che la griglia sia completabile secondo le regole del gioco.
  hasPerfectMatching(cells) {
    const used = new Set();
    const assign = (i) => {
      if (i === cells.length) return true;
      for (const name of cells[i].solutions) {
        if (used.has(name)) continue;
        used.add(name);
        if (assign(i + 1)) return true;
        used.delete(name);
      }
      return false;
    };
    return assign(0);
  }

  // Elenco di nomi per l'autocomplete lato client (non rivela le soluzioni: è l'intero archivio).
  allSubjectNames(datasetKey) {
    return Object.keys(this.data[datasetKey].subjects || {}).sort();
  }

  // Verifica se `answer` è valida per la casella (riga, colonna) indicata.
  // Restituisce il nome canonico se valida, altrimenti null.
  checkAnswer(datasetKey, rowAttr, colAttr, answer) {
    if (!answer || !answer.trim()) return null;
    const target = normalize(answer);
    const subjects = this.data[datasetKey].subjects || {};
    for (const name of Object.keys(subjects)) {
      if (normalize(name) === target) {
        const attrs = subjects[name];
        if (attrs.includes(rowAttr) && attrs.includes(colAttr)) return name;
        return null; // nome riconosciuto ma non soddisfa i criteri di questa casella
      }
    }
    return null; // nome non presente nell'archivio
  }
}

module.exports = new GridGame();
