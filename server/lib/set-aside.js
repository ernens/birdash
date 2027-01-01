'use strict';
/**
 * Songs set aside: a day bird that one detector alone names at night.
 *
 * On the station this was measured on, seven detections of the Raven out of ten
 * came at night, nearly all from Perch, and the other detectors, given the same
 * clips, heard no raven in 140 of them but three times: wind, rain, the
 * hum of the microphone. So the clips of the species listed under `night_alone`
 * in config/detection_rules.json, heard by Perch in the night of the sun, are
 * given to the other detectors of the station (engine/second_ear.py). Not one
 * hears the bird with SURE of confidence: the song is set aside.
 *
 * Set aside is not rejected, and nothing is deleted: the song is counted
 * nowhere and shown on the page Curiosities, where a « yes » brings it back. A song
 * whose sound is gone, or that nobody could check, stays where it was.
 *
 * The answers are kept in `set_aside` (birdash.db), the better score of the
 * others with them. config/set-aside.json holds the species a person turned off.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { only } = require('./detectors');

const ROOT = path.join(__dirname, '..', '..');
const RULES = path.join(ROOT, 'config', 'detection_rules.json'), CHOICE = path.join(ROOT, 'config', 'set-aside.json');
const SCRIPT = path.join(ROOT, 'engine', 'second_ear.py');
const SURE = 0.5;            // as in second_ear.py
const SAME = 15;             // seconds: two detectors, one song
const MOST = 40, EVERY_MS = 10 * 60 * 1000, LIMIT_MS = 8 * 60 * 1000;

const SCHEMA = `CREATE TABLE IF NOT EXISTS set_aside (
  date TEXT NOT NULL, time TEXT NOT NULL, sci_name TEXT NOT NULL, model TEXT NOT NULL,
  heard REAL NOT NULL, by TEXT NOT NULL DEFAULT '', at TEXT NOT NULL,
  PRIMARY KEY (date, time, sci_name, model))`;

// ── The view ───────────────────────────────────────────────────────────────
const table = conn => conn.exec('CREATE TEMP TABLE IF NOT EXISTS aside_rows (id INTEGER PRIMARY KEY)');
/** For the queries that read `detections d` themselves. */
const NOT_ASIDE = 'd.rowid NOT IN (SELECT id FROM temp.aside_rows)';

const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
/** { listed: species of the rule, off: those a person turned off }. */
function choice() {
  const r = ((readJson(RULES) || {}).rules || {}).night_alone, off = (readJson(CHOICE) || {}).off;
  return { listed: r && r.enabled && Array.isArray(r.species) ? r.species : [], off: Array.isArray(off) ? off.filter(x => typeof x === 'string') : [] };
}
const species = () => { const { listed, off } = choice(); return listed.filter(s => !off.includes(s)); };

/** Refreshes temp.aside_rows: checked, heard by nobody else, and not confirmed by a person. */
function fill(conn, list = species()) {
  conn.exec('DELETE FROM temp.aside_rows');
  if (!list.length || !conn.prepare("SELECT 1 FROM vdb.sqlite_master WHERE type = 'table' AND name = 'set_aside'").get()) return;
  conn.prepare(`INSERT OR IGNORE INTO temp.aside_rows
    SELECT d.rowid FROM vdb.set_aside s CROSS JOIN detections d ON d.Date = s.date AND d.Time = s.time AND d.Sci_Name = s.sci_name AND d.Model = s.model
    WHERE s.heard < ${SURE} AND s.sci_name IN (${list.map(() => '?').join(',')})
      AND NOT EXISTS (SELECT 1 FROM vdb.validations v WHERE v.date = s.date AND v.time = s.time AND v.sci_name = s.sci_name AND v.status = 'confirmed')`).run(...list);
}

// ── What is left to check ──────────────────────────────────────────────────
const secs = t => t.slice(0, 2) * 3600 + t.slice(3, 5) * 60 + +t.slice(6, 8);

/**
 * Songs of these species Perch heard at night and nobody checked, newest first.
 * isNight(date, time); → [{ date, time, sci, model, file, other }], other: the
 * confidence of another detector that heard the same song, or null.
 */
function left(db, list, isNight, conf = 0) {
  const out = [], done = db.prepare('SELECT date || time || model FROM vdb.set_aside WHERE sci_name = ?').pluck();
  const mine = db.prepare(`SELECT Date AS date, Time AS time, Model AS model, File_Name AS file, Audio_Purged_At AS gone FROM detections WHERE Sci_Name = ? AND Confidence >= ? AND ${only('perch')}`);
  const near = db.prepare(`SELECT Time AS time, Model AS model, Confidence AS conf FROM detections WHERE Date = ? AND Sci_Name = ? AND NOT ${only('perch')}`);
  for (const sci of list) {
    const known = new Set(done.all(sci)), days = new Map();
    for (const r of mine.all(sci, conf)) {
      if (known.has(r.date + r.time + r.model) || !isNight(r.date, r.time)) continue;
      if (!days.has(r.date)) days.set(r.date, near.all(r.date, sci));
      const o = days.get(r.date).filter(x => Math.abs(secs(x.time) - secs(r.time)) <= SAME).sort((a, b) => b.conf - a.conf)[0];
      if (!o && (r.gone || !r.file)) continue;      // nothing left to listen to
      out.push({ date: r.date, time: r.time, sci, model: r.model, file: r.file, other: o ? { conf: o.conf, model: o.model } : null });
    }
  }
  return out.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
}

function keep(birdashDb, rows) {
  const put = birdashDb.prepare('INSERT OR REPLACE INTO set_aside (date, time, sci_name, model, heard, by, at) VALUES (?, ?, ?, ?, ?, ?, ?)'), at = new Date().toISOString();
  birdashDb.transaction(() => { for (const r of rows) put.run(r.date, r.time, r.sci, r.model, r.heard, r.by, at); })();
}

// ── Asking the others ──────────────────────────────────────────────────────
/** list: [{ clip, sci }] → [{ i, heard, by }], none when no other detector is here. */
function ask(python, list, models, sens, { start = spawn, busy = () => false } = {}) {
  return new Promise(resolve => {
    const p = start('nice', ['-n', '19', python, SCRIPT, String(sens), ...models], { stdio: ['pipe', 'pipe', 'ignore'] });
    const stop = () => p.kill(), end = setTimeout(stop, LIMIT_MS), look = setInterval(() => { if (busy()) stop(); }, 5000);
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stdin.on('error', () => { /* said by close */ });
    p.stdin.end(list.map((x, i) => JSON.stringify({ id: i, clip: x.clip, sci: x.sci })).join('\n') + '\n');
    let over = false;
    const close = () => {
      if (over) return;
      over = true; clearTimeout(end); clearInterval(look);
      resolve(out.split('\n').flatMap(l => { try { const r = JSON.parse(l); return Number.isInteger(r.id) && Number.isFinite(r.heard) ? [{ i: r.id, heard: r.heard, by: r.by || '' }] : []; } catch { return []; } }));
    };
    p.on('error', close); p.on('close', close);
  });
}

let _busy = false, _timer = null, _left = 0;
const _mute = new Set();     // clips gone from the disk, or that nobody could read: not asked again before a restart
const keyOf = r => r.date + r.time + r.model + r.sci;
/** One pass over the newest songs. → { checked, days }: days whose totals changed. */
async function pass(ctx, { most = MOST, run = ask } = {}) {
  const none = { checked: 0, days: [] };
  if (_busy) return none;
  const list = species();
  if (!list.length) { _left = 0; return none; }
  _busy = true;
  let task = null;
  try {
    const calls = require('./call-location'), v3 = require('./birdnet-v3'), tasks = require('./tasks');
    const { timeRules } = require('./flagging'), { confParam } = require('./config');
    const { enginePython, clipPath } = require('../routes/audio/denoise');
    const conf = await ctx.parseBirdnetConf().catch(() => ({})), windows = timeRules({}, parseFloat(conf.LATITUDE), parseFloat(conf.LONGITUDE));
    const isNight = (d, t) => windows(d).isNight(secs(t) / 60);
    const all = left(ctx.db, list, isNight, confParam(null)).filter(r => !_mute.has(keyOf(r)));
    const rows = all.filter(r => r.other).map(r => ({ ...r, heard: r.other.conf, by: r.other.model }));
    const clips = [];
    for (const r of all) {
      if (clips.length >= most) break;
      const clip = !r.other && clipPath(ctx.SONGS_DIR, r.file);
      if (clip && fs.existsSync(clip)) clips.push({ ...r, clip }); else if (!r.other) _mute.add(keyOf(r));
    }
    // Every other detector here: BirdNET comes with Birdash, the V3 when it was installed.
    const models = [];
    for (const m of ['BirdNET', ...(v3.state().installed ? [v3.MODEL] : [])]) if (!await calls.obstacle(m)) models.push(m);
    if (clips.length && models.length && enginePython()) {
      task = tasks.begin('second_ear', { quiet: true });
      const sens = Number(conf.SENSITIVITY);
      const said = await run(enginePython(), clips, models, sens > 0 ? sens : 1, { busy: () => tasks.list().running.some(t => t.kind !== 'second_ear') }), answered = new Set(said.map(a => a.i));
      for (const a of said) if (clips[a.i]) rows.push({ ...clips[a.i], heard: a.heard, by: a.by });
      if (said.length) clips.forEach((c, i) => { if (!answered.has(i)) _mute.add(keyOf(c)); });
    }
    const got = new Set(rows.map(keyOf));
    _left = all.filter(r => !got.has(keyOf(r)) && !_mute.has(keyOf(r))).length;
    if (!rows.length) return none;
    keep(ctx.birdashDb, rows);
    const days = [...new Set(rows.filter(r => r.heard < SURE).map(r => r.date))];
    changed(ctx, rows.filter(r => r.heard < SURE).map(r => ({ date: r.date, sci_name: r.sci })));
    console.log(`[set-aside] ${rows.length} checked, ${rows.filter(r => r.heard < SURE).length} set aside, ${_left} left`);
    return { checked: rows.length, days };
  } finally { _busy = false; if (task) task.end(); }
}

/** The view, the answers kept in memory and the daily totals follow. */
function changed(ctx, dets) {
  if (!dets.length) return;
  const days = [...new Set(dets.map(d => d.date))];
  ctx.refreshRejected();
  require('../routes/data').clearQueryCache(dets);
  require('../routes/detections').refreshDaysLater(days, ctx.dbWrite);
}

/** Turns a species on or off; its songs come back, or go, at once. */
function turn(ctx, sci, on) {
  const { listed, off } = choice();
  if (!listed.includes(sci)) return false;
  ctx.writeJsonFileAtomic(CHOICE, { off: [...new Set(off.filter(s => s !== sci).concat(on ? [] : [sci]))].sort() });
  changed(ctx, ctx.birdashDb.prepare('SELECT DISTINCT date, sci_name FROM set_aside WHERE sci_name = ? AND heard < ?').all(sci, SURE));
  return true;
}

/** [{ sci, com, on, n, nights, kept }]: kept, the songs another detector heard too. */
function summary(db) {
  const { listed, off } = choice(), com = db.prepare('SELECT Com_Name FROM detections WHERE Sci_Name = ? LIMIT 1').pluck();
  const sum = db.prepare(`SELECT COUNT(*) AS checked, COALESCE(SUM(heard >= ${SURE}), 0) AS kept, MIN(date) AS first, MAX(date) AS last FROM vdb.set_aside WHERE sci_name = ?`);
  const out = db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT d.Date) AS days FROM temp.aside_rows a CROSS JOIN detections d ON d.rowid = a.id WHERE d.Sci_Name = ?');
  return listed.map(sci => ({ sci, com: com.get(sci) || null, on: !off.includes(sci), ...sum.get(sci), ...out.get(sci) })).filter(x => x.checked && x.com);
}

/** The songs set aside, newest first, or the ones another detector heard too (kept). */
function songs(db, sci, { kept = false, offset = 0, limit = 20 } = {}) {
  return db.prepare(`SELECT s.date, s.time, s.sci_name AS sci, d.Com_Name AS com, d.Confidence AS conf, s.model, s.heard, s.by, CASE WHEN d.Audio_Purged_At IS NULL THEN d.File_Name END AS file
    FROM vdb.set_aside s CROSS JOIN detections d ON d.Date = s.date AND d.Time = s.time AND d.Sci_Name = s.sci_name AND d.Model = s.model
    WHERE s.sci_name = ? AND ${kept ? `s.heard >= ${SURE} AND d.rowid NOT IN (SELECT id FROM temp.rejected_rows)` : 'd.rowid IN (SELECT id FROM temp.aside_rows)'}
    ORDER BY s.date DESC, s.time DESC LIMIT ? OFFSET ?`).all(sci, limit, offset);
}

/** Every ten minutes, a few clips, when the station does nothing else. */
function start(ctx) {
  if (_timer) return;
  const once = () => { if (!require('./tasks').list().running.length) pass(ctx).catch(e => console.warn('[set-aside]', e.message)); };
  _timer = setInterval(once, EVERY_MS);
  _timer.unref();
}
function stop() { clearInterval(_timer); _timer = null; }

module.exports = { SCHEMA, SURE, NOT_ASIDE, table, fill, choice, species, left, keep, ask, pass, turn, summary, songs, waiting: () => _left, start, stop };
