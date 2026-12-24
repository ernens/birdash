'use strict';
/**
 * The spectrogram pictures stored next to the sounds (<clip>.mp3.png).
 *
 * No page shows them any more: spectrograms are drawn from the sound. The
 * engine makes new ones only with SPECTRO_IMAGES=1. This deletes the others,
 * on request, never by itself:
 *   - a picture goes only when its sound is there and not empty: without it,
 *     the picture is all that is left of the detection;
 *   - nothing else is touched, sounds least of all;
 *   - it can be stopped and taken up again: what is done is done.
 * A file with other hard links gives no room back until those go too: it is
 * said, not to announce room that does not come.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { trashRoot } = require('./purge');
const { STATE_DIR } = require('./backup/config');
const tasks = require('./tasks');

const STATE_FILE = path.join(STATE_DIR, 'spectro-images.json');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAUSE = 400;             // pictures, then the detections get their turn
let _job = null;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const dirs = async d => (await fsp.readdir(d, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory()).map(e => e.name).sort();
const fresh = () => ({ removed: 0, bytes: 0, linked: 0, kept: 0, errors: 0, day: null, share: 0 });

function status() { return { running: !!_job, now: _job ? _job.n : null, last: readJson(STATE_FILE) }; }
function stop() { if (_job) _job.stop = true; return !!_job; }

/** One species folder of one day. */
async function folder(dir, job) {
  const names = await fsp.readdir(dir).catch(() => []), n = job.n;
  for (const f of names) {
    if (job.stop) return;
    if (!f.endsWith('.mp3.png')) continue;
    const png = path.join(dir, f);
    try {
      const sound = await fsp.stat(png.slice(0, -4)).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
      if (!sound || !sound.isFile() || !sound.size) { n.kept++; continue; }
      const s = await fsp.lstat(png);
      if (!s.isFile()) continue;
      await fsp.unlink(png);
      n.removed++;
      if (s.nlink > 1) n.linked += s.size; else n.bytes += s.size;
    } catch (e) { if (e.code === 'ENOENT') continue; if (!n.errors++) console.warn('[images]', e.message); if (n.errors > 200) throw e; }
    if (n.removed % PAUSE === 0) await new Promise(r => setTimeout(r, 25));
  }
}

/** Deletes the pictures whose sound is there. One at a time. */
async function clean(songsDir, onEnd = () => {}) {
  if (_job) return { skipped: 'running' };
  const job = _job = { stop: false, n: fresh() };
  const startedAt = new Date().toISOString(), task = tasks.begin('images', { total: 1, count: false });
  let error;
  try {
    const roots = [songsDir, trashRoot(songsDir)], days = [];
    for (const r of roots) for (const d of await dirs(r)) if (DAY.test(d)) days.push(path.join(r, d));
    for (let i = 0; i < days.length && !job.stop; i++) {
      job.n.day = path.basename(days[i]); job.n.share = i / days.length;
      task.progress(job.n.share);
      for (const sp of await dirs(days[i])) { if (job.stop) break; await folder(path.join(days[i], sp), job); }
    }
  } catch (e) { error = e.message; }
  const { share, day, ...n } = job.n;
  const res = { startedAt, at: new Date().toISOString(), ...n, stopped: job.stop, ...(job.stop && { day, share }), ...(error && { error }) };
  try { fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 }); fs.writeFileSync(STATE_FILE, JSON.stringify(res, null, 2)); } catch (e) { console.warn('[images] state:', e.message); }
  console.log(`[images] ${res.removed} pictures deleted, ${res.kept} kept without a sound, ${res.errors} errors${res.stopped ? ', stopped' : ''}`);
  _job = null;
  task.end(error ? 'failed' : job.stop ? 'stopped' : res.errors ? 'partial' : 'ok');
  onEnd();
  return res;
}

module.exports = { clean, status, stop, STATE_FILE };
