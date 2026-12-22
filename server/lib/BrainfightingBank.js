const fs = require('fs');
const path = require('path');

const DATA_PATH = path.join(__dirname, '..', 'data', 'brainfighting.json');

// Mazzo dei problemi della fase "brainfighting" (calcoli a mente). Oggi disponibile solo
// per le categorie numeriche: Automobili e Motori, Formula 1, Ingegneria del Veicolo,
// Matematica, Fisica. Se la stanza ha scelto altre categorie (o "tutte"), si ricade
// automaticamente su queste 5, dato che il brainfighting è una fase a sé con contenuti suoi.
class BrainfightingBank {
  constructor() {
    this.problems = [];
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(DATA_PATH, 'utf-8');
      this.problems = JSON.parse(raw);
    } catch (err) {
      console.error('Impossibile leggere brainfighting.json, parto da un elenco vuoto.', err);
      this.problems = [];
    }
  }

  getAll() {
    return this.problems;
  }

  getCategories() {
    return [...new Set(this.problems.map((p) => p.category))].sort();
  }

  // category: stringa singola, array di categorie, o assente/vuoto (= tutte quelle disponibili
  // per il brainfighting). Se le categorie richieste non hanno contenuto brainfighting,
  // si ricade automaticamente su tutte quelle disponibili.
  // La scelta (mai due volte lo stesso problema nella serata) la fa SessionMemory.
  pickQuestion({ difficulty, category, memory }) {
    const wanted = Array.isArray(category) ? category : [category];
    const inCategory = this.problems.filter((p) => wanted.includes(p.category));
    return memory.pick(inCategory.length ? inCategory : this.problems, { difficulty });
  }
}

module.exports = new BrainfightingBank();
