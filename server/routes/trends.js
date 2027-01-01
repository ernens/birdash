'use strict';
/**
 * GET /api/trends — the Statistics page in one call (and /api/phenology below).
 *
 *   ?from=YYYY-MM-DD&to=YYYY-MM-DD   the period (default: the last 12 months)
 *   &conf=0.7                         the threshold (default: the station's)
 *   &fdow=1                           first day of the week for weekly buckets
 *
 * Returns { history, period, long }: the model phases and outages, the
 * figures of the period, and the long-term views (year by year, months,
 * year lists, species rising and falling). Rejected detections are left out.
 */
const resultCache = require('../lib/result-cache');
const trends = require('../lib/trends');
const dayRows = require('../lib/day-rows');
const { localDateStr } = require('../lib/local-date');
const { listChanges } = require('../lib/species-list');
const { displayConfidence } = require('../lib/config');

const LONG_TTL = 5 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const ROWS = { kind: 'trends', row: ([d, s, c, m, n, sc, mx]) => ({ d, s, c, m, n, sc, mx }), sql: `
  SELECT Date, Sci_Name, Com_Name, Model, COUNT(*), SUM(Confidence), MAX(Confidence)
  FROM active_detections
  WHERE Confidence >= ? AND Date BETWEEN ? AND ?
  GROUP BY Date, Sci_Name, Com_Name, Model` };

/** The days before today are kept one by one (lib/day-rows.js); today is read each time. */
const rows = (db, conf, today) => dayRows.past(db, ROWS, conf, today).concat(dayRows.now(db, ROWS, conf, today));
const warm = db => dayRows.warm(db, ROWS, displayConfidence(), localDateStr());

/** The station's index, with the days its species list changed (for arrivals). */
function indexed(db, conf, today) {
  const idx = trends.index(rows(db, conf, today));
  idx.lists = listChanges(db);
  return idx;
}

/**
 * GET /api/phenology?sci=&conf= — one species week by week (lib/phenology.js),
 * against the days the station recorded and the detectors it used.
 */
function phenology(req, res, ctx) {
  const { db, JSON_CT } = ctx;
  try {
    const qs = new URL(req.url, 'http://x').searchParams;
    const conf = require('../lib/config').confParam(qs.get('conf'));
    const sci = (qs.get('sci') || '').trim();
    if (!sci || sci.length > 120) {
      res.writeHead(400, JSON_CT);
      res.end(JSON.stringify({ error: 'sci required' }));
      return;
    }
    const today = localDateStr();
    const idx = indexed(db, conf, today);
    const sp = db.prepare(`
      SELECT Date as d, CAST(SUBSTR(Time,1,2) AS INTEGER) as h, Model as m, COUNT(*) as n
      FROM active_detections WHERE Sci_Name = ? AND Confidence >= ?
      GROUP BY Date, h, Model`).all(sci, conf);
    const out = require('../lib/phenology').build(idx, sp, today);
    const known = idx.species.get(sci);
    res.writeHead(200, JSON_CT);
    res.end(JSON.stringify({ sci, com: known ? known.com : null, conf, changes: trends.history(idx).changes, lists: idx.lists, ...out }));
  } catch (e) {
    console.error('[phenology]', e.message);
    res.writeHead(500, JSON_CT);
    res.end(JSON.stringify({ error: 'phenology failed' }));
  }
}

function handle(req, res, pathname, ctx) {
  if (req.method === 'GET' && pathname === '/api/phenology') { phenology(req, res, ctx); return true; }
  if (req.method !== 'GET' || pathname !== '/api/trends') return false;
  const { db, JSON_CT } = ctx;
  try {
    const qs = new URL(req.url, 'http://x').searchParams;
    const conf = require('../lib/config').confParam(qs.get('conf'));
    const today = localDateStr();
    let from = qs.get('from'), to = qs.get('to');
    if (!ISO.test(to || '')) to = today;
    if (!ISO.test(from || '')) from = trends._addDays(today, -364);
    if (from > to) [from, to] = [to, from];
    const fdow = qs.get('fdow') === '0' ? 0 : 1;

    const idx = trends.index(rows(db, conf, today));
    const history = trends.history(idx);
    const period = trends.period(idx, history, from, to, { fdow, today });
    if (period.resolution === 'hourly') {
      period.series = db.prepare(`
        SELECT CAST(SUBSTR(Time,1,2) AS INTEGER) as key, COUNT(*) as det, COUNT(DISTINCT Sci_Name) as sp
        FROM active_detections WHERE Date = ? AND Confidence >= ?
        GROUP BY key ORDER BY key`).all(period.from, conf);
    }
    const longKey = `trends-long:${conf}:${today}`;
    let long = resultCache.get(longKey);
    if (!long) { long = trends.longTerm(idx, history, today); resultCache.set(longKey, long, LONG_TTL); }

    res.writeHead(200, JSON_CT);
    res.end(JSON.stringify({ conf, today, history, period, long }));
  } catch (e) {
    console.error('[trends]', e.message);
    res.writeHead(500, JSON_CT);
    res.end(JSON.stringify({ error: 'trends failed' }));
  }
  return true;
}

module.exports = { handle, rows, indexed, warm };
