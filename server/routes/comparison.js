'use strict';
/**
 * Seasons page (server/lib/seasons.js).
 *
 *   GET /api/seasons/report?s=winter-2026&conf=      default: the season under way
 *       me, before    the season and the one a year earlier, same dates
 *       why           what prevents comparing them, [] when nothing does
 *       arrivals, departures   settled ones, with those of the other years
 *       expected      usual arrivals near or past, not heard yet
 *       years         the same season, every year
 *       species, fresh, best   share of the days, first times, richest days
 *
 * A winter is named by the year it starts in. Older links gave the season and
 * the year it ends in (?season=winter&year=2027): still understood.
 */
const lib = require('../lib/seasons');
const phenology = require('../lib/phenology');
const trendsRoute = require('./trends');
const { checksOf } = require('./quality');
const resultCache = require('../lib/result-cache');
const { localDateStr } = require('../lib/local-date');

const PHEN_TTL = 15 * 60 * 1000, TTL = 5 * 60 * 1000;

/** The phenology of every species, from the days it was heard in. */
function phenologies(idx, conf, today) {
  const key = `phenologies:${conf}:${today}`;
  let out = resultCache.get(key);
  if (!out) {
    const by = new Map();
    for (const r of idx.rows) { if (!by.has(r.s)) by.set(r.s, []); by.get(r.s).push({ d: r.d, h: 12, m: r.m, n: r.n }); }
    out = new Map([...by].map(([s, rows]) => { const { status, seasons, typicalArrival, typicalDeparture } = phenology.build(idx, rows, today); return [s, { status, seasons, typicalArrival, typicalDeparture }]; }));
    resultCache.set(key, out, PHEN_TTL);
  }
  return out;
}

function wanted(qs, today) {
  if (qs.has('s')) return lib.parse(qs.get('s'));
  if (!qs.has('season') && !qs.has('year')) return lib.current(today);
  const now = lib.current(today), season = qs.get('season') || now.season;
  if (!qs.has('year')) return lib.parse(`${season}-${now.year}`);
  return lib.parse(`${season}-${String(parseInt(qs.get('year'), 10) - (season === 'winter' ? 1 : 0))}`);
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET') return false;
  // An address of the first versions.
  if (pathname === '/api/comparison/weekly') { res.writeHead(301, { Location: '/api/seasons/report' }); res.end(); return true; }
  if (pathname !== '/api/seasons/report') return false;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  try {
    const qs = new URL(req.url, 'http://x').searchParams, today = localDateStr();
    const conf = require('../lib/config').confParam(qs.get('conf')), x = wanted(qs, today);
    if (!x || lib.range(x).from > today) { send(400, { error: 'unknown season: spring, summer, autumn or winter and a year, not in the future' }); return true; }
    const key = 'seasons:' + JSON.stringify([lib.keyOf(x), conf, today]);
    let out = resultCache.get(key);
    if (!out) {
      const idx = trendsRoute.indexed(ctx.db, conf, today);
      out = { conf, ...lib.report(idx, phenologies(idx, conf, today), checksOf(ctx.db), x, today) };
      resultCache.set(key, out, TTL);
    }
    send(200, out);
  } catch (e) {
    console.error('[seasons]', e.message);
    send(500, { error: 'seasons failed' });
  }
  return true;
}

module.exports = { handle };
