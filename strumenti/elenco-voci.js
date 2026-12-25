// Stampa, in JSON, tutto quello che il presentatore può dover dire: lo legge strumenti/voci.py.
// Le regole su cosa si sente stanno solo in HostVoice.js, che è lo stesso codice usato dal gioco.
const fs = require('fs');
const path = require('path');
const { spokenPart, clipId, TEAM_NAMES } = require('../server/lib/HostVoice');
const script = require('../server/data/presentatore.json');
const data = require('../server/data/questions.json');

const templates = [];
const collect = (moments) => Object.values(moments).forEach((v) => templates.push(...v.family, ...v.unfiltered));
collect(script.lines);
Object.values(script.categories).forEach(collect);
for (const q of data.questions || data) Object.values(q.wrongRoasts || {}).forEach((v) => templates.push(v.family, v.unfiltered));

const lines = {};
for (const t of templates) {
  for (const female of /\([^()|]*\|[^()|]*\)/.test(t) ? [false, true] : [false]) {
    for (const team of t.includes('{team}') ? TEAM_NAMES : ['']) {
      const { text } = spokenPart(t, female, team);
      if (/\{/.test(text)) throw new Error(`Parte variabile fuori dalle quadre: ${t}`);
      if (text) lines[clipId(text)] = text;
    }
  }
}

const key = (n) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const names = {};
for (const row of fs.readFileSync(path.join(__dirname, 'nomi.txt'), 'utf8').split('\n')) {
  if (!/^[mf] /.test(row)) continue;
  for (const n of row.slice(2).split(/ +/)) if (n && !names[key(n)]) names[key(n)] = { id: `n-${key(n)}`, f: row[0] === 'f', text: n };
}
// Per chi ha un nome che non c'è in elenco: chiamandolo, oppure parlandone.
const strangers = {
  call: ['Ehi, coso', 'Fenomeno', 'Genio', 'Campione', 'Bella gioia', 'Tu, sì, proprio tu', 'Ehi, tu'],
  subject: ['Il fenomeno', 'Il genio', 'Il campione', 'La leggenda', 'Quel fenomeno'],
};
// Quelle che il telefono dice da solo, senza passare dal server (public/app.js).
const phone = { 'x-eccomi': 'Eccomi! Da adesso mi sentite da questo telefono.' };
console.log(JSON.stringify({ lines, names, strangers, phone }));
