'use strict';
/**
 * Finding a bird by its name, in the language of the page: every bird the
 * detectors can name, those already met here first. The label files of BirdNET
 * also hold insects, frogs and engines: only what the taxonomy knows is a bird.
 */
const fs = require('fs');
const path = require('path');
const { toEbird } = require('./taxonomy-synonyms');

const MOST = 8;
const dirs = () => ['birdash/engine', 'birdengine'].map(d => path.join(process.env.HOME || '', d, 'models', 'l18n'));
const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[’'-]/g, ' ').toLowerCase().replace(/œ/g, 'oe').replace(/ß/g, 'ss');

let _birds = null;
/** Whether a scientific name is a bird's; true when the taxonomy is not there to say. */
function isBird(taxonomyDb, sci) {
  if (!taxonomyDb) return true;
  if (!_birds) _birds = new Set(taxonomyDb.prepare('SELECT sci_name FROM species_taxonomy').pluck().all());
  return !_birds.size || _birds.has(sci) || _birds.has(toEbird[sci]);
}

const _names = new Map();
function namesIn(lang) {
  if (_names.has(lang)) return _names.get(lang);
  let own = {};
  for (const d of dirs()) { try { own = JSON.parse(fs.readFileSync(path.join(d, `labels_${lang}.json`), 'utf8')); break; } catch { /* the next folder */ } }
  const all = { ...require('./birdnet-v3').names(lang), ...own };
  if (Object.keys(own).length) _names.set(lang, all);    // not yet downloaded: asked again
  return all;
}

/** [{ sci, com, here }]: here is the number of detections of the station. */
function search(db, taxonomyDb, q, lang) {
  const want = fold(q).trim();
  if (want.length < 2) return [];
  const met = new Map(db.prepare('SELECT sci_name AS sci, com_name AS com, total_count AS n FROM species_stats').all().map(r => [r.sci, r]));
  const names = { ...Object.fromEntries([...met.values()].map(r => [r.sci, r.com])), ...namesIn(lang) }, out = [];
  for (const [sci, com] of Object.entries(names)) {
    // The name in the language of the page first, then the scientific one.
    const a = ' ' + fold(com), b = ' ' + fold(sci);
    if ((!a.includes(want) && !b.includes(want)) || !isBird(taxonomyDb, sci)) continue;
    const start = a.startsWith(' ' + want) ? 0 : a.includes(' ' + want) ? 1 : a.includes(want) ? 2 : 3;
    out.push({ sci, com, here: met.has(sci) ? met.get(sci).n : 0, start });
  }
  return out.sort((x, y) => !x.here - !y.here || x.start - y.start || y.here - x.here || x.com.localeCompare(y.com, lang))
    .slice(0, MOST).map(({ start, ...x }) => x);
}

module.exports = { isBird, search, fold };
