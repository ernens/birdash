'use strict';
/**
 * Two species side by side (server/lib/compare.js).
 *
 *   GET /api/compare?a=<sci>&b=<sci>&from=&to=&conf=
 *       how often the two are heard within a few seconds, against chance;
 *       moments to listen to; and for each species its figures, hours,
 *       confidence by detector, validations and weeks
 *   GET /api/compare/pairs
 *       the station's own pairs, heard together more than chance
 *
 * Being together is measured on every stored detection, whatever its
 * confidence: a wrong name often comes with a low one. The figures, hours
 * and weeks keep the station's threshold. Rejected detections are left out.
 */
const cmp = require('../lib/compare');
const trends = require('../lib/trends');
const phenology = require('../lib/phenology');
const { checksOf } = require('../lib/listens');
const trendsRoute = require('./trends');
const { localDateStr } = require('../lib/local-date');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PAIRS_TTL = 24 * 60 * 60 * 1000;

const recordedDays = db => new Set(
  db.prepare('SELECT DISTINCT Date FROM detections').pluck().all().map(d => cmp.secs(d, '00:00:00') / cmp.DAY));

function species(db, sci, from, to, conf, idx, today) {
  const stored = db.prepare(`
    SELECT Date as d, Time as t, Confidence as k, Model as m, File_Name as f
    FROM active_detections WHERE Sci_Name = ? AND Date BETWEEN ? AND ? ORDER BY Date, Time`).all(sci, from, to);
  for (const r of stored) r.T = cmp.secs(r.d, r.t);
  const kept = stored.filter(r => r.k >= conf);
  const weekRows = db.prepare(`
    SELECT Date as d, CAST(SUBSTR(Time,1,2) AS INTEGER) as h, Model as m, COUNT(*) as n
    FROM active_detections WHERE Sci_Name = ? AND Confidence >= ? GROUP BY Date, h, Model`).all(sci, conf);
  const ph = phenology.build(idx, weekRows, today);
  const c = checksOf(db).get(sci) || {}, v = { confirmed: c.confirmed || 0, rejected: c.rejected || 0, batch: c.batch || 0 };
  const known = idx.species.get(sci);
  const name = known ? known.com : db.prepare('SELECT MAX(Com_Name) FROM detections WHERE Sci_Name = ?').pluck().get(sci);
  return {
    stored,
    out: {
      sci, com: name || null,
      stored: stored.length, detections: kept.length,
      days: new Set(kept.map(r => r.d)).size,
      last: kept.length ? kept[kept.length - 1].d : null,
      validations: v,
      hours: cmp.hours(kept),
      confidence: cmp.confidence(stored, trends.family),
      weeks: {
        status: ph.status,
        typical: ph.typical.map(t => t && t.share),
        years: ph.years.map(y => ({ year: y.year, weeks: y.weeks.map(w => ({ from: w.from, to: w.to, rec: w.rec, heard: w.heard, state: w.state })) })),
      },
    },
  };
}

function compare(req, res, ctx) {
  const { db, JSON_CT } = ctx;
  const bad = msg => { res.writeHead(400, JSON_CT); res.end(JSON.stringify({ error: msg })); };
  const qs = new URL(req.url, 'http://x').searchParams;
  const a = (qs.get('a') || '').trim(), b = (qs.get('b') || '').trim();
  if (!a || !b || a.length > 120 || b.length > 120) return bad('a and b required');
  if (a === b) return bad('two different species required');
  const conf = require('../lib/config').confParam(qs.get('conf'));
  const today = localDateStr();
  const idx = trendsRoute.indexed(db, conf, today);
  let from = qs.get('from'), to = qs.get('to');
  if (!ISO.test(to || '')) to = today;
  if (!ISO.test(from || '')) from = '2000-01-01';
  if (from > to) [from, to] = [to, from];

  const A = species(db, a, from, to, conf, idx, today), B = species(db, b, from, to, conf, idx, today);
  const status = db.prepare('SELECT status FROM vdb.validations WHERE date = ? AND time = ? AND sci_name = ?').pluck();
  const side = (r, sci) => ({ date: r.d, time: r.t, conf: r.k, model: r.m, file: r.f, status: status.get(r.d, r.t, sci) || '' });
  const moments = cmp.moments(A.stored, B.stored)
    .map(m => ({ gap: m.gap, a: side(m.a, a), b: side(m.b, b) }));
  res.writeHead(200, JSON_CT);
  res.end(JSON.stringify({
    conf, from, to, window: cmp.WINDOW,
    recorded: idx.dates.filter(d => d >= from && d <= to).length,
    first: idx.first,
    together: cmp.together(A.stored.map(r => r.T), B.stored.map(r => r.T), recordedDays(db)),
    moments, a: A.out, b: B.out,
  }));
}

// ── The station's pairs ───────────────────────────────────────────────────
// The whole history is read month by month, giving the other requests their
// turn between two months; the result only feeds suggestions and is kept for
// the day, whatever is validated meanwhile.
const _pairs = new WeakMap();        // db -> { at, list, run }
async function computePairs(db) {
  const range = db.prepare('SELECT MIN(Date) as a, MAX(Date) as b FROM detections').get();
  if (!range.a) return [];
  const read = db.prepare(`SELECT Date, Time, Sci_Name, Com_Name FROM active_detections
    WHERE Date >= ? AND Date < ? ORDER BY Date, Time`).raw();
  const times = new Map(), names = new Map(), counter = cmp.pairCounter();
  let [y, m] = range.a.split('-').map(Number);
  for (;;) {
    const from = `${y}-${String(m).padStart(2, '0')}-01`;
    if (from > range.b) break;
    m++; if (m > 12) { m = 1; y++; }
    for (const [d, t, s, c] of read.all(from, `${y}-${String(m).padStart(2, '0')}-01`)) {
      const T = cmp.secs(d, t);
      let list = times.get(s);
      if (!list) times.set(s, list = []);
      list.push(T); names.set(s, c);
      counter.add(T, s);
    }
    await new Promise(r => setImmediate(r));
  }
  return (await cmp.stationPairs(times, counter.pairs, recordedDays(db)))
    .map(p => ({ ...p, comA: names.get(p.a), comB: names.get(p.b) }));
}
/** The list of yesterday is given at once while that of today is made: it only suggests. */
function pairs(db) {
  let p = _pairs.get(db);
  if (!p) _pairs.set(db, p = { at: 0, list: null, run: null });
  if (!p.run && Date.now() - p.at >= PAIRS_TTL) {
    p.run = computePairs(db).then(list => { p.at = Date.now(); p.list = list; return list; }).finally(() => { p.run = null; });
    p.run.catch(e => { if (p.list) console.error('[compare] pairs:', e.message); });
  }
  return p.list ? Promise.resolve(p.list) : p.run;
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || (pathname !== '/api/compare' && pathname !== '/api/compare/pairs')) return false;
  const fail = e => {
    console.error('[compare]', e.message);
    res.writeHead(500, ctx.JSON_CT);
    res.end(JSON.stringify({ error: 'compare failed' }));
  };
  if (pathname === '/api/compare/pairs') {
    pairs(ctx.db).then(list => { res.writeHead(200, ctx.JSON_CT); res.end(JSON.stringify({ pairs: list })); }).catch(fail);
    return true;
  }
  try { compare(req, res, ctx); } catch (e) { fail(e); }
  return true;
}

module.exports = { handle, pairs };
