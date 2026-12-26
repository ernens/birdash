'use strict';
/**
 * Where the model heard its species in a clip.
 *
 * The page draws a first box at once from the sound (locateCall in
 * bird-shared.js). This asks the model itself (engine/locate.py), when the
 * detailed view stays open on a clip: a few seconds, one clip at a time, at
 * the lowest priority, and the answer is kept.
 *
 * Rows of the former calculation (algorithm_version heuristic_*) looked for
 * the loudest moment and were wrong one time out of two: never read.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { enginePython, clipPath } = require('../routes/audio/denoise');
const engineStatus = require('./engine-status');
const { family } = require('./detectors');

const SCRIPT = path.join(__dirname, '..', '..', 'engine', 'locate.py');
const FOUND = 'model_v1', NOT_FOUND = 'model_v1_none', STABILITY = 'stability_v2';
const SLOW_WINDOW_S = 1;         // more per window: the station has better to do
const FREE_MB = { perch: 900, birdnet3: 600, birdnet: 250 };

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS detection_bbox_v1 (
    file_name TEXT PRIMARY KEY, t_min_s REAL NOT NULL, t_max_s REAL NOT NULL, f_min_hz REAL NOT NULL, f_max_hz REAL NOT NULL,
    peak_t_s REAL, peak_energy REAL, snr_estimate REAL, truncated INTEGER DEFAULT 0,
    algorithm_version TEXT NOT NULL DEFAULT 'heuristic_v1', created_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS idx_bbox_v1_algo ON detection_bbox_v1(algorithm_version)',
  `CREATE TABLE IF NOT EXISTS detection_stability_v1 (
    file_name TEXT PRIMARY KEY, recentered_confidence REAL NOT NULL, ratio_to_original REAL NOT NULL, stability_status TEXT NOT NULL,
    algorithm_version TEXT NOT NULL DEFAULT 'stability_v1', inference_ms INTEGER, created_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS idx_stability_v1_status ON detection_stability_v1(stability_status)',
  `CREATE TABLE IF NOT EXISTS stability_queue (file_name TEXT PRIMARY KEY, enqueued_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX IF NOT EXISTS idx_stability_queue_enqueued ON stability_queue(enqueued_at)',
];

const quiet = f => { try { return f(); } catch { return null; } };   // tables made a few seconds after the start

/** The row of a clip. Its name holds the day it was recorded; the row may be dated the next. */
function detectionOf(db, file) {
  const m = /-(\d{4})-(\d{2})-(\d{2})-/.exec(file || '');
  if (!m) return null;
  const next = new Date(+m[1], m[2] - 1, +m[3] + 1, 12), p = n => String(n).padStart(2, '0');
  const days = [m.slice(1, 4).join('-'), `${next.getFullYear()}-${p(next.getMonth() + 1)}-${p(next.getDate())}`];
  return db.prepare('SELECT Date, Time, Sci_Name, Model, Confidence FROM detections WHERE Date IN (?, ?) AND File_Name = ? LIMIT 1').get(...days, file) || null;
}

/** Seconds between the start of the recording (in the name) and the window (Time). */
function offsetOf(file, time) {
  const f = /(\d{2}):(\d{2}):(\d{2})[^:]*\.mp3$/i.exec(file || ''), t = /^(\d{2}):(\d{2}):(\d{2})/.exec(time || '');
  if (!f || !t) return null;
  const s = x => x[1] * 3600 + x[2] * 60 + +x[3], d = (s(t) - s(f) + 86400) % 86400;
  return d <= 600 ? d : null;
}

/** Why the model cannot be asked here and now, or null. */
async function obstacle(model) {
  if (!enginePython() || !fs.existsSync(SCRIPT)) return 'unavailable';
  const kind = family(model), st = await engineStatus.read();
  const seen = [st.primary, st.secondary, st.trial].find(x => x && x.name && family(x.name) === kind);
  if (seen && seen.windows > 0 && seen.model_seconds / seen.windows > SLOW_WINDOW_S) return 'slow';
  const mem = quiet(() => +/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))[1] / 1024);
  if (mem !== null && mem < FREE_MB[kind]) return 'memory';
  return null;
}

const saved = (db, file) => quiet(() => db.prepare('SELECT t_min_s, t_max_s, peak_energy AS heard, snr_estimate AS share, algorithm_version AS v FROM detection_bbox_v1 WHERE file_name = ? AND algorithm_version IN (?, ?)').get(file, FOUND, NOT_FOUND)) || null;
const answerOf = r => r && { found: r.v === FOUND, t0: r.t_min_s, t1: r.t_max_s, heard: r.heard, share: r.share };

/** All the detailed view needs to know of a clip. */
async function describe(db, file) {
  const d = detectionOf(db, file);
  if (!d) return { known: false, call: null, ask: false };
  const s = quiet(() => db.prepare('SELECT stability_status AS status, recentered_confidence AS confidence, ratio_to_original AS ratio FROM detection_stability_v1 WHERE file_name = ? AND algorithm_version = ?').get(file, STABILITY));
  const call = answerOf(saved(db, file)), offset = offsetOf(file, d.Time);
  return { known: true, offset, chunk: family(d.Model) === 'perch' ? 5 : 3, call, ask: !call && offset !== null && !await obstacle(d.Model), stability: s || null };
}

/** Keeps an answer of the model: { found, t0, t1, heard, share }. */
function keep(dbWrite, file, r) {
  dbWrite.prepare(`INSERT INTO detection_bbox_v1 (file_name, t_min_s, t_max_s, f_min_hz, f_max_hz, peak_t_s, peak_energy, snr_estimate, truncated, algorithm_version, created_at)
    VALUES (?, ?, ?, 0, 0, ?, ?, ?, 0, ?, ?) ON CONFLICT(file_name) DO UPDATE SET t_min_s = excluded.t_min_s, t_max_s = excluded.t_max_s, f_min_hz = 0, f_max_hz = 0,
    peak_t_s = excluded.peak_t_s, peak_energy = excluded.peak_energy, snr_estimate = excluded.snr_estimate, truncated = 0, algorithm_version = excluded.algorithm_version, created_at = excluded.created_at`)
    .run(file, r.t0 || 0, r.t1 || 0, r.found ? (r.t0 + r.t1) / 2 : null, r.heard, r.share, r.found ? FOUND : NOT_FOUND, Math.floor(Date.now() / 1000));
}

let _busy = false;
/** Asks the model. { error } when it cannot be: busy, unavailable, slow, memory, not found. */
async function ask(ctx, file, conf) {
  const d = detectionOf(ctx.db, file), clip = clipPath(ctx.SONGS_DIR, file), offset = d && offsetOf(file, d.Time);
  if (!d || !clip || offset === null || !fs.existsSync(clip)) return { error: 'not found' };
  const known = answerOf(saved(ctx.db, file));
  if (known) return known;
  const why = await obstacle(d.Model);
  if (why) return { error: why };
  if (_busy) return { error: 'busy' };
  _busy = true;
  try {
    const sens = Number(conf && conf.SENSITIVITY);
    const out = await new Promise((resolve, reject) => execFile('nice', ['-n', '19', enginePython(), SCRIPT, clip, d.Sci_Name, d.Model || '', String(offset), String(Number.isFinite(sens) && sens > 0 ? sens : 1)],
      { timeout: 60000, maxBuffer: 1 << 20 }, (e, so, se) => (e ? reject(new Error(String(se || '').trim().split('\n').pop() || e.message)) : resolve(so))));
    const r = JSON.parse(out.trim().split('\n').pop());
    if (r.error) return { error: 'unavailable' };
    keep(ctx.dbWrite, file, r);
    return answerOf(saved(ctx.db, file)) || { error: 'failed' };
  } catch (e) { console.warn('[locate]', e.message); return { error: 'failed' }; } finally { _busy = false; }
}

module.exports = { SCRIPT, keep, SCHEMA, FOUND, NOT_FOUND, STABILITY, detectionOf, offsetOf, obstacle, describe, ask };
