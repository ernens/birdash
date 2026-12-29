'use strict';
/**
 * Room for the recordings (Settings > Services).
 *
 * AUDIO_CLEANUP in birdnet.conf:
 *   keep  nothing is ever deleted. Also what happens when the key is missing,
 *         unknown, or the file cannot be read.
 *   full  once the disk is used at PURGE_THRESHOLD %, the oldest recordings go,
 *         just enough to come back under it.
 *   age   recordings older than AUDIO_RETENTION_DAYS go; then as `full`.
 *
 * A recording and its spectrogram are often the only copy there is, so:
 *   - the detections themselves always stay in the database;
 *   - favourite species, recordings confirmed or marked doubtful, recordings
 *     with a note and those of the last 7 days are never deleted;
 *   - without the list of validations, nothing is deleted;
 *   - the number of files to delete is decided beforehand from their sizes. It
 *     does not loop until the disk looks better: when something else fills the
 *     disk, that would delete everything.
 *
 * Runs once a night, between 3 and 4.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { localDateOffset } = require('./local-date');
const tasks = require('./tasks');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');
const STATE_FILE = path.join(CONFIG_DIR, 'auto-purge.json');
const LOG_FILE = path.join(CONFIG_DIR, 'auto-purge.log');
const BACKUP_FILE = path.join(CONFIG_DIR, 'backup.json');
const MODES = ['keep', 'full', 'age'];
const ALWAYS_KEPT_DAYS = 7;
const MARGIN = 1;                  // stops one point under the threshold, not to start again the next day
const BATCH = 200;                 // then lets the detections be written
const SAMPLE = 1500;

let _timer = null, _running = false;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function saveState(patch) {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readJson(STATE_FILE), ...patch }, null, 2)); }
  catch (e) { console.warn('[cleanup] state:', e.message); }
}
function log(msg) {
  try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`); } catch {}
  console.log(`[cleanup] ${msg}`);
}

const within = (v, min, max, def) => { const n = parseInt(v, 10); return n >= min && n <= max ? n : def; };
/** From birdnet.conf, or from what is typed in the page. */
function policy(conf) {
  const c = conf || {};
  return {
    mode: MODES.includes(c.AUDIO_CLEANUP) ? c.AUDIO_CLEANUP : 'keep',
    days: within(c.AUDIO_RETENTION_DAYS, ALWAYS_KEPT_DAYS, 365, 365),
    threshold: within(c.PURGE_THRESHOLD, 50, 99, 99),
  };
}

/** The disk that holds the recordings; null when the folder is not there. */
async function disk(songsDir) {
  try {
    const s = await fsp.statfs(songsDir);
    const used = (s.blocks - s.bfree) * s.bsize, free = s.bavail * s.bsize;
    return { used, free, total: used + free, percent: Math.ceil(used / (used + free) * 100) };
  } catch { return null; }
}

function fileOf(name, songsDir) {
  const m = String(name || '').match(/^([^/]+?)-\d+-(\d{4}-\d{2}-\d{2})-[^/]+$/);
  return m && path.join(songsDir, m[2], m[1], name);
}
const sizeOf = f => fsp.stat(f).then(s => s.size, e => { if (e.code === 'ENOENT') return 0; throw e; });

/** Oldest first, without what is always kept. A month at a time, to let the rest of the server work. */
async function candidates(ctx, before) {
  if (!ctx.birdashDb) throw new Error('the validations cannot be read');
  const { db } = ctx;
  // By scientific name too: the common one changes with the language.
  const favourites = new Set();
  for (const r of db.prepare('SELECT com_name, sci_name FROM favorites').all()) { favourites.add(r.com_name); if (r.sci_name) favourites.add(r.sci_name); }
  const key = (d, t, s) => `${d}|${t}|${s}`;
  const reviewed = new Set(ctx.birdashDb.prepare(
    "SELECT date, time, sci_name FROM validations WHERE status IN ('confirmed','doubtful') OR COALESCE(notes,'') != '' OR heard IS NOT NULL"
  ).all().map(r => key(r.date, r.time, r.sci_name)));
  const limit = [before, localDateOffset(-ALWAYS_KEPT_DAYS)].sort()[0];
  const found = [], keptFiles = new Set();
  const first = db.prepare('SELECT MIN(Date) d FROM detections').get().d;
  const read = db.prepare(`SELECT rowid AS id, Date, Time, Com_Name, Sci_Name, File_Name FROM detections
      WHERE Date >= ? AND Date < ? AND Audio_Purged_At IS NULL AND COALESCE(File_Name,'') != '' ORDER BY Date, Time`);
  for (let from = first; from && from < limit;) {
    const [y, m] = from.split('-').map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    for (const r of read.all(from, next < limit ? next : limit)) {
      const favourite = favourites.has(r.Com_Name) || favourites.has(r.Sci_Name);
      if (favourite || reviewed.has(key(r.Date, r.Time, r.Sci_Name))) { if (favourite) favourites.add(r.Sci_Name); keptFiles.add(r.File_Name); continue; }
      const file = fileOf(r.File_Name, ctx.SONGS_DIR);
      if (file) found.push({ id: r.id, date: r.Date, name: r.Com_Name, sci: r.Sci_Name, base: r.File_Name, file });
    }
    if (!/^\d{4}-\d{2}/.test(from)) break;
    from = next;
    await new Promise(r => setImmediate(r));
  }
  // Two detections can share a file: one to keep is enough.
  const rows = found.filter(r => !keptFiles.has(r.base) && !favourites.has(r.sci)), kept = keptFiles.size;
  return { rows, kept };
}

const bytesOf = async r => (await sizeOf(r.file)) + (await sizeOf(r.file + '.png'));

/** The oldest recordings that make up `bytes`. */
async function oldestFor(rows, bytes) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < rows.length && sum < bytes; i++) {
    const b = await bytesOf(rows[i]);
    if (b) { out.push(rows[i]); sum += b; }
  }
  return { rows: out, bytes: sum };
}

/**
 * What a policy would delete now. `exact` reads the size of every file, as the
 * real run does; otherwise the size of an age limit is estimated from a sample,
 * since hundreds of thousands of files take a while.
 */
async function plan(ctx, p, exact) {
  const now = await disk(ctx.SONGS_DIR);
  if (!now) throw new Error('the recordings folder is not there');
  const res = { mode: p.mode, disk: now, rows: [], count: 0, bytes: 0, kept: 0, estimated: false, short: false };
  if (p.mode === 'keep') return res;
  if (p.mode === 'age') {
    const old = await candidates(ctx, localDateOffset(-p.days));
    res.kept = old.kept;
    if (exact) {
      Object.assign(res, await oldestFor(old.rows, Infinity));
    } else {
      const step = Math.max(1, Math.floor(old.rows.length / SAMPLE));
      let n = 0, there = 0, bytes = 0;
      for (let i = 0; i < old.rows.length; i += step) { const b = await bytesOf(old.rows[i]); n++; if (b) there++; bytes += b; }
      Object.assign(res, { rows: old.rows, bytes: n ? Math.round(bytes / n * old.rows.length) : 0, estimated: step > 1 });
      res.count = n ? Math.round(there / n * old.rows.length) : 0;
    }
  }
  const missing = now.used - res.bytes - now.total * (p.threshold - MARGIN) / 100;
  if (now.percent >= p.threshold && missing > 0) {
    const all = await candidates(ctx, '9999-12-31');
    const seen = new Set(res.rows.map(r => r.id));
    const more = await oldestFor(all.rows.filter(r => !seen.has(r.id)), missing);
    res.kept = all.kept;
    res.rows = res.rows.concat(more.rows);
    res.bytes += more.bytes;
    res.short = more.bytes < missing;
    if (!exact) res.count += more.rows.length;
  }
  if (exact || p.mode === 'full') res.count = res.rows.length;
  return res;
}

/** For the page: counts only, nothing is touched. */
async function preview(ctx, p) {
  const r = await plan(ctx, p, false);
  return {
    mode: r.mode, count: r.count, bytes: r.bytes, kept: r.kept, estimated: r.estimated, short: r.short,
    species: new Set(r.rows.map(x => x.name)).size,
    from: r.rows.length ? r.rows[0].date : null, to: r.rows.length ? r.rows.reduce((a, x) => x.date > a ? x.date : a, '') : null,
    backedUp: backedUp(),
  };
}

async function remove(f) {
  try { await fsp.unlink(f); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

/** Deletes according to the saved settings, never to what a page sent. */
async function clean(ctx) {
  if (_running) return { skipped: 'running' };
  _running = true;
  let task = null;
  try {
    const p = policy(await ctx.parseBirdnetConf());
    if (p.mode === 'keep') return { skipped: 'keep' };
    const todo = await plan(ctx, p, true);
    const mark = ctx.dbWrite.prepare('UPDATE detections SET Audio_Purged_At = ? WHERE rowid = ? AND Audio_Purged_At IS NULL');
    let count = 0, errors = 0, stopped = false;
    task = todo.rows.length ? tasks.begin('sounds', { total: todo.rows.length }) : null;
    if (todo.rows.length) log(`start mode=${p.mode} days=${p.days} threshold=${p.threshold} disk=${todo.disk.percent}% files=${todo.rows.length} until=${todo.rows[todo.rows.length - 1].date}`);
    for (let i = 0; i < todo.rows.length; i++) {
      // Back to "keep everything" in the page: stop there.
      if (i % BATCH === 0 && policy(await ctx.parseBirdnetConf()).mode === 'keep') { log('stopped: set to keep everything'); stopped = true; break; }
      if (i % BATCH === 0) task.progress(i);
      const r = todo.rows[i];
      try {
        const sound = await remove(r.file);
        await remove(r.file + '.png');
        if (sound) count++;
        mark.run(Math.floor(Date.now() / 1000), r.id);
      } catch (e) { if (!errors++) log(`cannot delete: ${e.message}`); }
    }
    const after = await disk(ctx.SONGS_DIR);
    const res = { count, bytes: count ? todo.bytes : 0, errors, short: todo.short, percent: after && after.percent };
    if (count || errors || todo.short) log(`done deleted=${count} bytes=${res.bytes} errors=${errors} disk=${res.percent}%${todo.short ? ' (nothing more may be deleted)' : ''}`);
    saveState({ last_run_at: new Date().toISOString(), last_run_mode: p.mode, last_run_count: count, last_run_bytes: res.bytes, last_run_errored: errors, last_run_short: todo.short });
    if (task) task.end(stopped ? 'stopped' : errors ? 'partial' : 'ok');
    return res;
  } finally { _running = false; if (task) task.end('failed'); }
}

/** Are the sounds part of the backup made from Settings > Backup? */
function backedUp() {
  const b = readJson(BACKUP_FILE);
  return !!b && Array.isArray(b.content) && b.content.includes('audio') && b.schedule !== 'manual';
}

function status() {
  const s = readJson(STATE_FILE) || {};
  return { running: _running, last: s.last_run_at ? { at: s.last_run_at, count: s.last_run_count || 0, bytes: s.last_run_bytes || 0, errors: s.last_run_errored || 0, short: !!s.last_run_short } : null };
}

function start(ctx) {
  if (_timer) return;
  const tick = async () => {
    if (new Date().getHours() !== 3) return;
    const last = (readJson(STATE_FILE) || {}).last_run_at;
    if (last && Date.now() - new Date(last).getTime() < 20 * 3600 * 1000) return;
    try { await clean(ctx); } catch (e) { log(`failed, nothing more deleted: ${e.message}`); }
  };
  _timer = setInterval(tick, 10 * 60 * 1000);
  _timer.unref();
}
function stop() { clearInterval(_timer); _timer = null; }

module.exports = { MODES, policy, disk, plan, preview, clean, status, backedUp, start, stop };
