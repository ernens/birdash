'use strict';
/**
 * How the detections were made: one row in `method_log` (birdash.db) each time
 * something that decides what the station hears or keeps has changed: version of
 * the software, files of the models, microphone, volume, cut-offs, cleaning,
 * length of the recordings, filters, species lists, position.
 *
 * What the engine decides with (confidences, pauses, models in service) is
 * dated by the engine itself, in `engine_settings` of birds.db. history() reads
 * both. Looked at when the server starts, then every ten minutes: a change is
 * dated to within ten minutes, and one undone meanwhile is not seen.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { BIRDNET_DIR, readJsonFile } = require('./config');
const mic = require('./microphone');

const SCHEMA = `CREATE TABLE IF NOT EXISTS method_log (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, changed TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL)`;
const EVERY_MS = 10 * 60 * 1000, FIRST_MS = 30 * 1000;
const AUDIO = path.join(__dirname, '..', '..', 'config', 'audio_config.json');
const VERSION = require('../../package.json').version;
const VOLUME_STEP = 0.5;       // dB: under this, the card's own rounding

const num = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const lines = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#')).length; } catch { return 0; } };

const sha = file => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', c => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex').slice(0, 12)));
});
/** { name: { sha, seen } } of the models in service. A file that did not move is not read again. */
async function models(conf, was) {
  const before = was || {}, wanted = [conf.MODEL, conf.DUAL_MODEL_ENABLED === '1' ? conf.SECONDARY_MODEL : ''].filter(Boolean), out = {};
  for (const name of new Set(wanted)) {
    const f = path.join(BIRDNET_DIR, 'models', name.replace(/[/\\]/g, '') + '.tflite');
    try {
      const s = await fs.promises.stat(f), seen = `${s.size}:${Math.round(s.mtimeMs)}`;
      out[name] = before[name] && before[name].seen === seen ? before[name] : { sha: await sha(f), seen };
    } catch { if (before[name]) out[name] = before[name]; }     // a disk away: nothing is known to have changed
  }
  return out;
}

/** In tenths of dB; the one before when it hardly moved. */
const settled = (db, was) => (Number.isFinite(was) && Math.abs(db - was) < VOLUME_STEP ? was : Math.round(db * 10) / 10);
/** What holds now. A value nobody could read is left out: compare() keeps the one before. */
async function snapshot(conf, before) {
  const a = readJsonFile(AUDIO) || {}, card = mic.usedCard(a), volume = await mic.readVolume().catch(() => ({}));
  const on = (flag, v) => (flag === undefined ? undefined : flag ? v : 0);
  const filter = (k, d) => (conf[k + '_ENABLED'] === '1' ? num(conf[k + '_THRESHOLD'], d) : 0);
  return JSON.parse(JSON.stringify({
    version: VERSION, models: await models(conf, before && before.models),
    microphone: card ? String(card.id ?? a.device_name ?? card.num) : a.device_name, channels: a.input_channels, rate: a.capture_sample_rate,
    volume: volume.available ? settled(volume.db, before && before.volume) : undefined,
    highpass: on(a.highpass_enabled, a.highpass_cutoff_hz), lowpass: on(a.lowpass_enabled, a.lowpass_cutoff_hz),
    denoise: on(a.denoise_enabled, a.denoise_strength), even: on(a.rms_normalize, a.rms_target),
    recording: num(conf.RECORDING_LENGTH), voices: filter('PRIVACY_FILTER', 0.3), dogs: filter('DOG_FILTER', 0.4),
    include: lines(path.join(BIRDNET_DIR, 'include_species_list.txt')), exclude: lines(path.join(BIRDNET_DIR, 'exclude_species_list.txt')),
    place: num(conf.LATITUDE) !== undefined && num(conf.LONGITUDE) !== undefined ? `${num(conf.LATITUDE)},${num(conf.LONGITUDE)}` : undefined,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
}

/** { state, changed }: `now` over `before`. A model that comes into service is a change of model, told by the engine, not of file. */
function compare(before, now) {
  const state = { ...before, ...now }, changed = [];
  for (const k of Object.keys(now)) {
    if (k === 'models') { for (const n of Object.keys(now.models)) if (before.models && before.models[n] && before.models[n].sha !== now.models[n].sha) changed.push('model:' + n); } else if (before[k] !== undefined && before[k] !== now[k]) changed.push(k);
  }
  return { state, changed };
}

const last = db => { const r = db.prepare('SELECT state FROM method_log ORDER BY id DESC LIMIT 1').pluck().get(); try { return r ? JSON.parse(r) : null; } catch { return null; } };

/** Adds a row when something changed. Returns what did, or null at the very first. */
async function note(db, conf, at = new Date()) {
  const before = last(db), now = await snapshot(conf, before);
  const { state, changed } = before ? compare(before, now) : { state: now, changed: [] };
  // Other models at work, or a value read for the first time: kept, not told.
  const other = before && (Object.keys(now.models).join() !== Object.keys(before.models || {}).join() || Object.keys(now).some(k => before[k] === undefined));
  if (!before || changed.length || other) db.prepare('INSERT INTO method_log (at, changed, state) VALUES (?, ?, ?)').run(at.toISOString(), JSON.stringify(changed), JSON.stringify(state));
  return before ? changed : null;
}

/** The value a page may show. The position is told to have changed, never where. */
const told = (state, k) => (k === 'place' || !state ? undefined : k.startsWith('model:') ? ((state.models || {})[k.slice(6)] || {}).sha : state[k]);

/**
 * Both journals together, the newest first: [{ at, begins?, changes: [{ key, from?, to? }] }].
 * engine: the rows of engine_settings, already read by models-compare.journal(); their clock is the station's.
 */
function history(db, engine = []) {
  let before = null;
  const own = db.prepare('SELECT at, changed, state FROM method_log ORDER BY id').all().map(r => {
    const state = JSON.parse(r.state), changes = JSON.parse(r.changed).map(k => { const from = told(before, k), to = told(state, k); return { key: k, ...(to === undefined ? {} : { from: from ?? null, to }) }; });
    const out = { at: r.at, ...(before ? {} : { begins: true }), changes };
    before = state;
    return out;
  }).filter(x => x.begins || x.changes.length);
  const theirs = engine.map(r => ({ at: new Date(r.at.replace(' ', 'T')).toISOString(), changes: r.changes }));
  const now = before && Object.fromEntries(Object.entries(before).filter(([k]) => k !== 'place').map(([k, v]) => [k, k === 'models' ? Object.entries(v).map(([name, m]) => ({ name, sha: m.sha })) : v]));
  return { now, list: [...own, ...theirs].sort((a, b) => (a.at < b.at ? 1 : -1)) };
}

function start(db, parseConf) {
  if (!db) return;
  let busy = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    try { const c = await note(db, await parseConf()); if (c && c.length) console.log(`[method] changed: ${c.join(', ')}`); } catch (e) { console.warn('[method]', e.message); }
    busy = false;
  };
  setTimeout(look, FIRST_MS).unref();
  setInterval(look, EVERY_MS).unref();
}

module.exports = { SCHEMA, note, compare, settled, history, start };
