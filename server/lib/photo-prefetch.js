'use strict';
/**
 * Photo prefetch — downloads the main photo of a species in the background
 * as soon as it is detected, so every page shows it instantly from the
 * local photo-cache instead of waiting on iNaturalist/Wikipedia the first
 * time someone opens a page with that species.
 *
 * - First run (shortly after start): every species ever detected
 *   (backfill; usually only a handful are missing).
 * - Then every TICK_MS: species detected since yesterday.
 * - Sequential, with a pause between downloads, capped per run, so the
 *   Pi and the external APIs are never hammered.
 * - The photos and the text of the species page too, one species every half
 *   minute: nobody waits for them on opening it (infoTick).
 * Species already on disk, or marked "no photo" in the last 7 days, are
 * skipped without any network call.
 */
const fs = require('fs');
const path = require('path');
const { ensurePhotoCached, refreshInfo, infoDue, PHOTO_CACHE_DIR } = require('../routes/photos');
const { displayConfidence, parseBirdnetConf } = require('./config');
const tasks = require('./tasks');

// One-time cleanup of photo-cache orphans left by an April 2026 version
// that keyed photos by a single word ("Cuculus.jpg", "livia.jpg").
// Current keys are always "Genus_species[_n]", so a file whose name is
// one word with no underscore is never served. Some were multi-MB
// originals. Runs once per station (marker file), deletes only that
// exact pattern; a species still requested would simply be re-fetched.
const ORPHAN_RE = /^[A-Za-z]+\.(jpg|json|notfound)$/;
const ORPHAN_MARKER = path.join(PHOTO_CACHE_DIR, '_orphans-cleaned-v1');
function cleanupOrphansOnce() {
  try {
    if (fs.existsSync(ORPHAN_MARKER)) return 0;
    let n = 0, bytes = 0;
    for (const f of fs.readdirSync(PHOTO_CACHE_DIR)) {
      if (!ORPHAN_RE.test(f)) continue;
      const fp = path.join(PHOTO_CACHE_DIR, f);
      try { bytes += fs.statSync(fp).size; fs.unlinkSync(fp); n++; } catch { /* skip */ }
    }
    fs.writeFileSync(ORPHAN_MARKER, new Date().toISOString() + ' removed ' + n + '\n');
    if (n) console.log(`[photo-prefetch] removed ${n} orphan photo-cache files (${Math.round(bytes / 1048576)} MB)`);
    return n;
  } catch (e) {
    console.error('[photo-prefetch] orphan cleanup:', e.message);
    return 0;
  }
}

const FIRST_RUN_DELAY_MS = 60 * 1000;
const TICK_MS = 5 * 60 * 1000;
const PAUSE_MS = 1500;
const MAX_PER_RUN = 25;

let _timer = null;
let _firstTimer = null;
let _running = false;
let _db = null;
let _upgradePending = true;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function _speciesToCheck(full) {
  const sql = full
    ? `SELECT DISTINCT Sci_Name AS sci FROM detections WHERE Sci_Name IS NOT NULL`
    : `SELECT DISTINCT Sci_Name AS sci FROM detections
       WHERE Sci_Name IS NOT NULL AND Date >= date('now','localtime','-1 day')`;
  return _db.prepare(sql).all().map(r => r.sci);
}

async function run(full = false) {
  if (_running || !_db) return { skipped: true };
  _running = true;
  let task = null;
  const stats = { checked: 0, fetched: 0, upgraded: 0, notfound: 0, errors: 0 };
  try {
    const list = _speciesToCheck(full);
    for (const sci of list) {
      if (task) task.progress(stats.checked);
      if (stats.fetched + stats.upgraded + stats.errors >= MAX_PER_RUN) break;
      stats.checked++;
      let r;
      try { r = await ensurePhotoCached(sci, { db: _db }); }
      catch (e) { r = 'error'; console.error('[photo-prefetch]', sci, e.message); }
      if (r === 'fetched') stats.fetched++;
      else if (r === 'upgraded') stats.upgraded++;
      else if (r === 'notfound') stats.notfound++;
      else if (r === 'error') stats.errors++;
      // Most rounds have nothing to fetch: a task only from the first photo on.
      if (!task && (r === 'fetched' || r === 'upgraded')) task = tasks.begin('photos', { total: list.length, quiet: true });
      if (r !== 'cached') await sleep(PAUSE_MS);
    }
    if (stats.fetched || stats.upgraded || stats.errors) {
      console.log(`[photo-prefetch] ${full ? 'backfill' : 'tick'}: ${stats.fetched} fetched, ${stats.upgraded} upgraded, ${stats.errors} errors, ${stats.checked} checked`);
    }
  } catch (e) {
    console.error('[photo-prefetch]', e.message);
  } finally {
    _running = false;
    if (task) task.end();
  }
  return stats;
}

// ── The sheets of the species page ──────────────────────────────────────────
const INFO_FIRST_MS = 3 * 60 * 1000, INFO_MS = 30 * 1000, INFO_LIST_MS = 6 * 60 * 60 * 1000;
let _infoTimer = null, _infoBusy = false, _infoList = null;
const _infoTried = new Map();           // one that fails is tried again hours later, not in a loop
async function infoTick(db = _db, now = Date.now()) {
  if (_infoBusy || !db) return null;
  _infoBusy = true;
  try {
    if (!_infoList || now - _infoList.at > INFO_LIST_MS) {
      const lang = String((await parseBirdnetConf()).DATABASE_LANG || 'en').slice(0, 2);
      _infoList = { at: now, lang, species: db.prepare('SELECT Sci_Name FROM detections WHERE Confidence >= ? GROUP BY Sci_Name ORDER BY MAX(Date) DESC').pluck().all(displayConfidence()) };
    }
    const next = infoDue(_infoList.species, _infoList.lang, now).find(x => !(now - _infoTried.get(x.sci + x.lang) < INFO_LIST_MS));
    if (!next) return null;
    _infoTried.set(next.sci + next.lang, now);
    await refreshInfo(db, next.sci, next.lang);
    return next;
  } catch (e) { console.error('[photo-prefetch] sheet:', e.message); return null; } finally { _infoBusy = false; }
}

function start(db) {
  if (_timer) return;
  _db = db;
  _firstTimer = setTimeout(() => { cleanupOrphansOnce(); run(true); }, FIRST_RUN_DELAY_MS);
  // Full scan each tick while the one-time upgrade of old 330 px photos is
  // still running (ensurePhotoCached returns 'cached' immediately for
  // up-to-date species, so a full scan without work costs no network).
  _timer = setInterval(async () => {
    const s = await run(_upgradePending);
    if (_upgradePending && s && !s.skipped && !s.upgraded && !s.fetched && !s.errors) _upgradePending = false;
  }, TICK_MS);
  _infoTimer = setTimeout(() => { _infoTimer = setInterval(infoTick, INFO_MS); }, INFO_FIRST_MS);
}

function stop() {
  if (_firstTimer) { clearTimeout(_firstTimer); _firstTimer = null; }
  if (_timer) { clearInterval(_timer); _timer = null; }
  if (_infoTimer) { clearTimeout(_infoTimer); clearInterval(_infoTimer); _infoTimer = null; }
}

module.exports = { start, stop, run, infoTick, cleanupOrphansOnce, ORPHAN_RE };
