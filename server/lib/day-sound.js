'use strict';
/**
 * The sound of the day: a clip that is a pleasure to listen to.
 *
 * It used to be the highest confidence: every day one of the same five common
 * species, at 99.9 % among a hundred others. The clips the detectors are sure
 * of are measured in the background (clip-clarity.js), a few at a time, and the
 * one that rises most above its noise wins. A species chosen on one of the six
 * days before gives way: the blackbird is the loudest every morning.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { STATE_DIR } = require('./backup/config');
const { clipPath } = require('../routes/audio/denoise');

const SCRIPT = path.join(__dirname, 'clip-clarity.js');
const STATE = path.join(STATE_DIR, 'day-sound.json');
const SURE = .9;           // confidence of a clip worth measuring
const CLEAR = 25;          // dB: under this, nothing stands out
const BATCH = 40;
const REST = 6;            // days before a species may be chosen again

let _s = null, _busy = false;
function state() {
  if (!_s) { try { _s = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { _s = {}; } _s.db = _s.db || {}; _s.chosen = _s.chosen || {}; }
  return _s;
}
function save() {
  try { fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 }); fs.writeFileSync(STATE + '.tmp', JSON.stringify(_s)); fs.renameSync(STATE + '.tmp', STATE); } catch (e) { console.warn('[day-sound]', e.message); }
}
const minus = (date, n) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); };

/** The clips of a day the detectors are sure of: [{ sci, com, date, time, file, conf, model }]. day: Map sci -> { com, list } */
function candidates(date, day) {
  const out = [];
  for (const [sci, x] of day) for (const m of x.list) {
    const r = m.rows.filter(y => y.file && (y.conf >= SURE || m.status === 'confirmed')).sort((a, b) => b.conf - a.conf)[0];
    if (r) out.push({ sci, com: x.com, date, time: r.time, file: r.file, conf: r.conf, model: r.model });
  }
  return out;
}

/** list: candidates; db: file -> dB; chosen: date -> sci. */
function choose(list, db, chosen) {
  const clear = list.filter(c => db[c.file] >= CLEAR);
  if (!clear.length) return null;
  const rest = new Set(Object.entries(chosen).filter(([d]) => d < list[0].date && d >= minus(list[0].date, REST)).map(([, s]) => s));
  const free = clear.filter(c => !rest.has(c.sci));
  const best = (free.length ? free : clear).reduce((a, b) => (db[b.file] > db[a.file] ? b : a));
  return { ...best, db: db[best.file] };
}

/** The choice of the day, kept so that the days after look elsewhere. */
function pick(date, day) {
  const s = state(), best = choose(candidates(date, day), s.db, s.chosen);
  if (best && s.chosen[date] !== best.sci) {
    s.chosen[date] = best.sci;
    for (const d of Object.keys(s.chosen)) if (d < minus(date, 30)) delete s.chosen[d];
    save();
  }
  return best;
}

/** Measures the clips not measured yet, the latest first. */
async function measure(date, day, songsDir) {
  if (_busy) return 0;
  const s = state(), todo = candidates(date, day).filter(c => !(c.file in s.db)).sort((a, b) => (a.time < b.time ? 1 : -1)).slice(0, BATCH);
  const files = new Map(todo.map(c => [clipPath(songsDir, c.file), c.file]).filter(([p]) => p));
  if (!files.size) return 0;
  _busy = true;
  try {
    const out = await new Promise((ok, ko) => execFile('nice', ['-n', '15', process.execPath, SCRIPT, ...files.keys()], { timeout: 4 * 60 * 1000 }, (e, stdout) => (e && !stdout ? ko(e) : ok(stdout))));
    for (const l of out.trim().split('\n').filter(Boolean)) { const r = JSON.parse(l); if (files.has(r.file)) s.db[files.get(r.file)] = r.db; }
    // Yesterday stays for the first hours of the night.
    const keep = [date, minus(date, 1)];
    for (const f of Object.keys(s.db)) if (!keep.some(d => f.includes(d))) delete s.db[f];
    save();
  } catch (e) { console.warn('[day-sound]', e.message); } finally { _busy = false; }
  return files.size;
}

module.exports = { candidates, choose, pick, measure };
