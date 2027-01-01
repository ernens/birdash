'use strict';
/**
 * « Another bird »: what a song could be besides the species proposed, and what
 * people heard instead.
 *
 * propose() asks each model of the station to listen again to the clip
 * (engine/others.py): a few seconds, at a low priority, one clip at a time. Only
 * a help to find the name: on 361 songs confirmed by ear, the right species was
 * among the first five of the other models 95 times out of 100, but on those
 * same songs they also named a wrong one more than half of the time. The page
 * never ticks one by itself.
 *
 * The answer is kept in `validations`: the detection is rejected, `heard` holds
 * the species heard, or '?' for a bird nobody could name. It is an observation
 * made by ear, not a detection: it counts on the page of the species, in the
 * life list and on the page Share, never in the trends nor in the activity.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const calls = require('./call-location');
const engineStatus = require('./engine-status');
const { family } = require('./detectors');
const { enginePython, clipPath } = require('../routes/audio/denoise');

const SCRIPT = path.join(__dirname, '..', '..', 'engine', 'others.py');
const MOST = 4, KEEP = 200, WAITING = 3, UNKNOWN = '?';
const _kept = new Map();
let _chain = Promise.resolve(), _waiting = 0;

/** models: [{ name, heard: [[sci, conf]] }] → [{ sci, by: [{ model, conf }] }], what several detectors say first. */
function merge(models) {
  const by = new Map();
  for (const m of models) for (const [sci, conf] of m.heard) {
    if (!by.has(sci)) by.set(sci, []);
    by.get(sci).push({ model: m.name, conf });
  }
  return [...by].map(([sci, l]) => ({ sci, by: l.sort((a, b) => b.conf - a.conf) }))
    .sort((a, b) => new Set(b.by.map(x => family(x.model))).size - new Set(a.by.map(x => family(x.model))).size || b.by[0].conf - a.by[0].conf).slice(0, MOST);
}

function run(q) {
  return new Promise((resolve, reject) => {
    const p = spawn('nice', ['-n', '10', enginePython(), SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 60000);
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer);
      try { if (code !== 0) throw new Error(err.trim().split('\n').pop() || 'stopped'); resolve(JSON.parse(out)); } catch (e) { reject(e); }
    });
    p.stdin.on('error', () => { /* said by close */ });
    p.stdin.end(JSON.stringify(q));
  });
}

/** { proposals, models } or { error }: not found, unavailable, slow, memory, busy, failed. */
async function propose(ctx, file, conf) {
  const d = calls.detectionOf(ctx.db, file), clip = clipPath(ctx.SONGS_DIR, file), offset = d && calls.offsetOf(file, d.Time);
  if (!d || !clip || offset === null || !fs.existsSync(clip)) return { error: 'not found' };
  if (_kept.has(clip)) return _kept.get(clip);
  const st = await engineStatus.read(), models = [], why = [];
  for (const name of new Set([d.Model, ...[st.primary, st.secondary, st.trial].map(m => m && m.name)].filter(Boolean))) {
    const w = await calls.obstacle(name);
    if (w) why.push(w); else models.push(name);
  }
  if (!models.length) return { error: why[0] || 'unavailable' };
  if (_waiting >= WAITING) return { error: 'busy' };
  const num = (v, or) => (v !== '' && Number.isFinite(Number(v)) ? Number(v) : or), lat = num(conf.LATITUDE, 0), lon = num(conf.LONGITUDE, 0);
  const q = { clip, offset, chunk: family(d.Model) === 'perch' ? 5 : 3, sci: d.Sci_Name, date: d.Date, models, ...(lat || lon ? { lat, lon } : {}),
    sf: num(conf.SF_THRESH, 0.03), sf3: num(conf.BIRDNET3_SF_THRESH, 0.1), sens: num(conf.SENSITIVITY, 1) };
  _waiting++;
  const mine = _chain.then(() => run(q));
  _chain = mine.catch(() => {}).finally(() => { _waiting--; });
  try {
    const r = await mine;
    if (!r.models.length) return { error: 'failed' };
    const out = { proposals: merge(r.models), models: r.models.map(m => m.name) };
    _kept.set(clip, out);
    if (_kept.size > KEEP) _kept.delete(_kept.keys().next().value);
    return out;
  } catch (e) { console.warn('[others]', e.message); return { error: 'failed' }; }
}

const HEARD = `v.status = 'rejected' AND v.heard IS NOT NULL AND v.heard != '${UNKNOWN}'`;

/**
 * Songs recognised by ear, newest first: [{ sci, date, time, said, com, conf, model, file }].
 * said: the species the detector proposed. One answer about several rows is one song.
 */
function songs(db, sci) {
  const out = new Map();
  const rows = db.prepare(`SELECT v.heard AS sci, v.date, v.time, v.sci_name AS said, v.updated_at AS at, d.Com_Name AS com, d.Confidence AS conf, d.Model AS model,
      CASE WHEN d.Audio_Purged_At IS NULL THEN d.File_Name END AS file
    FROM vdb.validations v LEFT JOIN detections d ON d.Date = v.date AND d.Time = v.time AND d.Sci_Name = v.sci_name
    WHERE ${HEARD}${sci ? ' AND v.heard = ?' : ''} ORDER BY v.date DESC, v.time DESC`).all(...(sci ? [sci] : []));
  for (const { at, ...r } of rows) {
    const k = [r.sci, r.date, r.said, at].join('|'), s = out.get(k);
    if (!s) { out.set(k, { ...r, com: r.com || r.said, file: r.file || '' }); continue; }
    if (r.file && (!s.file || r.conf > s.conf)) Object.assign(s, { time: r.time, conf: r.conf, model: r.model, file: r.file });
  }
  return [...out.values()];
}

/** What was heard instead of a species: [{ sci, n }], the most frequent first ('?' when nobody could say). */
function instead(db, sci) {
  return db.prepare(`SELECT heard AS sci, COUNT(DISTINCT date || updated_at) AS n FROM vdb.validations
    WHERE status = 'rejected' AND heard IS NOT NULL AND sci_name = ? GROUP BY heard ORDER BY n DESC, heard`).all(sci);
}

module.exports = { propose, merge, songs, instead, UNKNOWN };
