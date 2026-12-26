'use strict';
/**
 * Finds, at night, where the call is in the clips that wait to be checked.
 *
 * The box a page draws at once from the sound is right about six times out of
 * ten, the one the model gives about nine. Asking the model takes a few seconds
 * a clip, mostly to load it: one process does the whole list (locate.py
 * --batch), newest first, and what it finds is kept (detection_bbox_v1).
 *
 * Between 1 and 5 in the morning, once a night, for an hour at most, at the
 * lowest priority; it stops as soon as another task of the station starts.
 * Nothing on a station too slow or short of memory (call-location.js).
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const calls = require('./call-location');
const tasks = require('./tasks');
const { family } = require('./detectors');
const { enginePython, clipPath } = require('../routes/audio/denoise');
const { STATE_DIR } = require('./backup/config');

const STATE = path.join(STATE_DIR, 'locate-ahead.json');
const FROM_H = 1, TO_H = 5, MOST_MS = 60 * 60 * 1000, MOST = 600;
let _timer = null, _busy = false;

/** What is left to look for: [{ clip, sci, model, offset, file }], grouped by model so that each is loaded once. */
function left(db, items, songsDir, most = MOST) {
  const out = [], done = db.prepare('SELECT 1 FROM detection_bbox_v1 WHERE file_name = ? AND algorithm_version IN (?, ?)');
  for (const d of items) {
    if (out.length >= most) break;
    if (!d.file_name || done.get(d.file_name, calls.FOUND, calls.NOT_FOUND)) continue;
    const row = calls.detectionOf(db, d.file_name), clip = clipPath(songsDir, d.file_name), offset = row && calls.offsetOf(d.file_name, row.Time);
    if (row && clip && offset !== null && fs.existsSync(clip)) out.push({ file: d.file_name, clip, sci: row.Sci_Name, model: row.Model || '', offset });
  }
  return out.sort((a, b) => (family(b.model) === 'perch') - (family(a.model) === 'perch') || a.model.localeCompare(b.model));
}

/** One pass. items: the songs to check, newest first. → how many clips got an answer. */
async function run(ctx, items, { most = MOST, ms = MOST_MS, busy = () => tasks.list().running.some(t => t.kind !== 'calls') } = {}) {
  if (_busy) return 0;
  _busy = true;
  let task = null;
  try {
    let list = left(ctx.db, items, ctx.SONGS_DIR, most);
    const able = new Map();
    for (const m of new Set(list.map(x => x.model))) able.set(m, !await calls.obstacle(m));
    list = list.filter(x => able.get(x.model));
    if (!list.length) return 0;
    const conf = await ctx.parseBirdnetConf().catch(() => ({})), sens = Number(conf.SENSITIVITY);
    task = tasks.begin('calls', { total: list.length, quiet: true });
    const p = spawn('nice', ['-n', '19', enginePython(), calls.SCRIPT, '--batch', String(sens > 0 ? sens : 1)], { stdio: ['pipe', 'pipe', 'ignore'] });
    const stop = () => p.kill(), end = setTimeout(stop, ms), look = setInterval(() => { if (busy()) stop(); }, 5000);
    p.stdin.on('error', () => {});
    p.stdin.end(list.map(x => JSON.stringify(x)).join('\n') + '\n');
    let n = 0, rest = '';
    p.stdout.on('data', d => {
      const lines = (rest + d).split('\n'); rest = lines.pop();
      for (const l of lines) {
        try { const r = JSON.parse(l); if (r.file && !r.error) { calls.keep(ctx.dbWrite, r.file, r); n++; } } catch (e) { console.warn('[calls]', e.message); }
        task.progress(n);
      }
    });
    await new Promise(r => { p.on('error', r); p.on('close', r); });
    clearTimeout(end); clearInterval(look);
    console.log(`[calls] ${n} of ${list.length} clips to check located`);
    return n;
  } finally { _busy = false; if (task) task.end(); }
}

/** toCheck(): the songs to check over the whole history, newest first. */
function start(ctx, toCheck, { now = () => new Date() } = {}) {
  if (_timer) return;
  const last = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')).day; } catch { return null; } };
  _timer = setInterval(async () => {
    const d = now(), day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    if (d.getHours() < FROM_H || d.getHours() >= TO_H || _busy || last() === day || !enginePython() || tasks.list().running.length) return;
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(STATE, JSON.stringify({ day }));
      await run(ctx, await toCheck());
    } catch (e) { console.warn('[calls]', e.message); }
  }, 10 * 60 * 1000);
  _timer.unref();
}
function stop() { clearInterval(_timer); _timer = null; }

module.exports = { left, run, start, stop };
