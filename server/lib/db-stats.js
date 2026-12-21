'use strict';
/**
 * Keeps SQLite's statistics up to date (ANALYZE), once a night.
 *
 * With statistics left from a smaller database, SQLite chose the species
 * index for "detections per species since a date": it read the whole table,
 * about 0.7 s, instead of a few days of it, about 1 ms. The rows are the same;
 * only equal counts may come in another order.
 *
 * Takes about 1.5 s on 490 000 detections, during which the engine waits to
 * write (it waits up to 30 s). Also runs a few minutes after start when the
 * last run is more than a week old, so that an update does not wait a night.
 */
const fs = require('fs');
const path = require('path');

const STATE = path.join(__dirname, '..', '..', 'config', 'db-stats.json');
const WEEK = 7 * 24 * 3600 * 1000;
let _timer = null, _boot = null;

const lastRun = () => { try { return new Date(JSON.parse(fs.readFileSync(STATE, 'utf8')).at).getTime() || 0; } catch { return 0; } };

function analyze(dbWrite) {
  const t = Date.now();
  dbWrite.exec('ANALYZE');
  const ms = Date.now() - t;
  try { fs.writeFileSync(STATE, JSON.stringify({ at: new Date().toISOString(), ms })); } catch { /* next time */ }
  console.log(`[db-stats] ANALYZE in ${ms} ms`);
  return ms;
}

function start(dbWrite, { now = () => new Date() } = {}) {
  if (_timer) return;
  const tryRun = () => { try { analyze(dbWrite); } catch (e) { console.warn('[db-stats] ANALYZE failed:', e.message); } };
  _boot = setTimeout(() => { if (Date.now() - lastRun() > WEEK) tryRun(); }, 5 * 60 * 1000);
  _timer = setInterval(() => {
    if (now().getHours() === 4 && Date.now() - lastRun() > 20 * 3600 * 1000) tryRun();
  }, 10 * 60 * 1000);
  _boot.unref(); _timer.unref();
}
function stop() { clearTimeout(_boot); clearInterval(_timer); _timer = null; }

module.exports = { analyze, start, stop, lastRun };
