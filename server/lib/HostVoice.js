// La voce del presentatore. Ogni battuta ha il suo file audio già pronto in public/voce, generato
// da strumenti/voci.py: qui si decide quali file vanno in fila per dire una certa battuta.
//
// Come si scrive una battuta (server/data/presentatore.json):
//   {name}        all'inizio, e solo lì: il nome è un file a parte, che si attacca davanti
//   [tra quadre]  si legge nel fumetto ma non si sente. Le risposte, i nomi in mezzo e tutto ciò che
//                 cambia di volta in volta vanno lì
//   (o|a)         maschile e femminile: il genere si ricava dal nome
//   {team}        l'unica parte variabile che si può anche sentire: ha due soli valori

const crypto = require('crypto');

let catalog = { lines: [], names: {}, strangers: { call: [], subject: [] } };
try { catalog = require('../data/voci.json'); } catch (err) { /* senza audio resta il fumetto */ }
const recorded = new Set(catalog.lines);

const TEAM_NAMES = ['gli Arancioni', 'i Blu'];

const clipId = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 10);
const inflect = (text, female) => text.replace(/\(([^()|]*)\|([^()|]*)\)/g, (_, m, f) => (female ? f : m));

// "Fabio F.", "fabio99" e "FABIO" sono tutti Fabio.
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, '').trim();
function knownName(nickname) {
  const words = plain(nickname).split(/ +/);
  return catalog.names[words.join('')] || catalog.names[words[0]] || null;
}

// Quello che si sente di una battuta, senza il nome: { named, subject, text }.
function spokenPart(template, female = false, team = '') {
  const heard = inflect(template, female).replace(/\[[^\]]*\]/g, '').split('{team}').join(team).replace(/\s+/g, ' ').trim();
  const named = heard.startsWith('{name}');
  const rest = named ? heard.slice('{name}'.length) : heard;
  const text = rest.replace(/^[\s,.:;?!]+/, '').replace(/\s+([,.:;?!])/g, '$1');
  // "Marco è scappato" (soggetto) o "Marco, sei ultimo" (lo si chiama)?
  const subject = named && /^ [a-zàèéìòù]/.test(template.slice('{name}'.length));
  return { named, subject, text: text.charAt(0).toUpperCase() + text.slice(1) };
}

// I file da suonare in fila per dire questa battuta, oppure null se manca qualcosa.
function clipsFor(template, vars = {}, random = Math.random) {
  const who = vars.name ? knownName(vars.name) : null;
  const { named, subject, text } = spokenPart(template, Boolean(who && who.f), vars.team || '');
  if (!text || /\{/.test(text)) return null;
  const id = clipId(text);
  if (!recorded.has(id)) return null;
  if (!named) return [id];
  if (who) return [who.id, id];
  const pool = subject ? catalog.strangers.subject : catalog.strangers.call; // nome mai registrato
  return pool.length ? [pool[Math.floor(random() * pool.length)], id] : [id];
}

module.exports = { clipsFor, spokenPart, knownName, inflect, clipId, TEAM_NAMES };
