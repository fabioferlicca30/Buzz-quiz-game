const fs = require('fs');
const path = require('path');

const DATA_PATH = path.join(__dirname, '..', 'data', 'questions.json');

// Categorie "di nicchia": non entrano mai nella modalità "Tutte" per default,
// vanno selezionate esplicitamente dal menu categoria.
const NICHE_CATEGORIES = new Set(['Automobili e Motori', 'Formula 1', 'Ingegneria del Veicolo', 'Calcio']);

function normalizeText(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

class QuestionBank {
  constructor() {
    this.questions = [];
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(DATA_PATH, 'utf-8');
      this.questions = JSON.parse(raw);
    } catch (err) {
      console.error('Impossibile leggere questions.json, parto da un elenco vuoto.', err);
      this.questions = [];
    }
  }

  persist() {
    fs.writeFile(DATA_PATH, JSON.stringify(this.questions, null, 2), 'utf-8', (err) => {
      if (err) console.error('Errore salvataggio questions.json:', err);
    });
  }

  getAll() {
    return this.questions;
  }

  getCategories() {
    return [...new Set(this.questions.map((q) => q.category))].sort();
  }

  // Categorie selezionabili solo manualmente (mai incluse di default in "Tutte").
  getNicheCategories() {
    return [...NICHE_CATEGORIES].sort();
  }

  addQuestion({ category, difficulty, text, answers, correctIndex }) {
    if (!category || !difficulty || !text) throw new Error('Campi mancanti');
    if (!Array.isArray(answers) || answers.length !== 4 || answers.some((a) => !a || !a.trim())) {
      throw new Error('Servono esattamente 4 risposte non vuote');
    }
    if (!['facile', 'medio', 'difficile', 'superdifficile', 'impossibile'].includes(difficulty)) {
      throw new Error('Difficoltà non valida');
    }
    if (typeof correctIndex !== 'number' || correctIndex < 0 || correctIndex > 3) {
      throw new Error('Indice risposta corretta non valido');
    }
    // Una domanda già presente nel mazzo, anche scritta con altre maiuscole o punteggiatura,
    // sarebbe una ripetizione che nessuna memoria può riconoscere: si rifiuta qui.
    const wanted = normalizeText(text);
    if (this.questions.some((q) => normalizeText(q.text) === wanted)) {
      throw new Error('Questa domanda c\'è già nel mazzo');
    }
    const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const question = { id, category, difficulty, text: text.trim(), answers: answers.map((a) => a.trim()), correctIndex };
    this.questions.push(question);
    this.persist();
    return question;
  }

  // Le domande che appartengono alle discipline scelte.
  // `category` può essere: 'tutte'/assente (tutte le categorie non di nicchia), una stringa
  // singola, oppure un array di categorie (unione, incluse quelle di nicchia se indicate).
  poolFor(category) {
    let list = null; // null = "tutte" (esclude le categorie di nicchia)
    if (Array.isArray(category)) {
      list = category.filter(Boolean);
      if (list.length === 0) list = null;
    } else if (category && category !== 'tutte') {
      list = [category];
    }
    return this.questions.filter((q) => (list ? list.includes(q.category) : !NICHE_CATEGORIES.has(q.category)));
  }

  // Pesca una domanda mai uscita nella serata. Le regole di scelta (livello più vicino se quello
  // richiesto è finito, ripartenza dalle più vecchie solo a mazzo esaurito) stanno in
  // SessionMemory. Non si esce mai dalle discipline scelte.
  pickQuestion({ difficulty, category, memory }) {
    return memory.pick(this.poolFor(category), { difficulty });
  }
}

module.exports = new QuestionBank();
