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
 * Species already on disk, or marked "no photo" in the last 7 days, are
 * skipped without any network call.
 */
const { ensurePhotoCached } = require('../routes/photos');

const FIRST_RUN_DELAY_MS = 60 * 1000;
const TICK_MS = 5 * 60 * 1000;
const PAUSE_MS = 1500;
const MAX_PER_RUN = 25;

let _timer = null;
let _firstTimer = null;
let _running = false;
let _db = null;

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
  const stats = { checked: 0, fetched: 0, notfound: 0, errors: 0 };
  try {
    const list = _speciesToCheck(full);
    for (const sci of list) {
      if (stats.fetched + stats.notfound + stats.errors >= MAX_PER_RUN) break;
      stats.checked++;
      let r;
      try { r = await ensurePhotoCached(sci); }
      catch (e) { r = 'error'; console.error('[photo-prefetch]', sci, e.message); }
      if (r === 'fetched') stats.fetched++;
      else if (r === 'error') stats.errors++;
      if (r === 'fetched' || r === 'error') await sleep(PAUSE_MS);
    }
    if (stats.fetched || stats.errors) {
      console.log(`[photo-prefetch] ${full ? 'backfill' : 'tick'}: ${stats.fetched} fetched, ${stats.errors} errors, ${stats.checked} checked`);
    }
  } catch (e) {
    console.error('[photo-prefetch]', e.message);
  } finally {
    _running = false;
  }
  return stats;
}

function start(db) {
  if (_timer) return;
  _db = db;
  _firstTimer = setTimeout(() => run(true), FIRST_RUN_DELAY_MS);
  _timer = setInterval(() => run(false), TICK_MS);
}

function stop() {
  if (_firstTimer) { clearTimeout(_firstTimer); _firstTimer = null; }
  if (_timer) { clearInterval(_timer); _timer = null; }
}

module.exports = { start, stop, run };
