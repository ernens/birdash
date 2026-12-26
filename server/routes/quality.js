'use strict';
/**
 * Quality page (server/lib/quality.js) and its random draw.
 *
 *   GET /api/quality?from=&to=      without `from`, the whole history
 *       reliability   the rounds of random listens: right by detector and
 *                     confidence, at each threshold (whatever the period)
 *       species       the ones the listens speak against, the ones never
 *                     listened to, with their best clip
 *       agreement     what BirdNET said of the Perch windows, counted by the
 *                     engine (quality_agreement), since it counts it
 *       chain         recordings analysed, set aside, kept
 *       days          kept and recorded, day by day or week by week
 *   GET /api/quality/random-sample?n=&days=&model=&shape=review&balanced=1
 *       detections drawn at random; balanced: some of each detector and
 *       confidence slice; never one already listened to
 *
 * Counters come from the engine and start at different dates: each one is
 * given with the day it starts, never as if it covered the whole period.
 */
const quality = require('../lib/quality');
const trends = require('../lib/trends');
const trendsRoute = require('./trends');
const groupsRoute = require('./groups');
const resultCache = require('../lib/result-cache');
const { localDateStr, localDateOffset } = require('../lib/local-date');
const det = require('../lib/detectors');
const modelsLib = require('../lib/models-compare');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const TTL = 5 * 60 * 1000;
const HELD_DAYS = 90;          // what the station keeps "today"
const CARDS = 12;              // species shown with a clip in each list
const DETECTOR = det.familySql('Model');
const NOW_DAYS = 7;            // a detector silent that long is not one of today's

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

/** What the station holds in each detector × confidence cell, last 90 days.
 *  A detector it no longer uses does not count: the share is that of today. */
function held(db) {
  const read = from => new Map(db.prepare(`
    SELECT ${DETECTOR} || ':' || CASE WHEN Confidence < 0.6 THEN 0 WHEN Confidence < 0.7 THEN 1 WHEN Confidence < 0.85 THEN 2 ELSE 3 END as c, COUNT(*) as n
    FROM detections WHERE Date >= ? GROUP BY c`).all(from).map(r => [r.c, r.n]));
  const recent = read(localDateOffset(-(HELD_DAYS - 1)));
  const now = db.prepare(`SELECT DISTINCT ${DETECTOR} FROM detections WHERE Date >= ?`).pluck().all(localDateOffset(-(NOW_DAYS - 1)));
  if (now.length) for (const c of [...recent.keys()]) if (!now.includes(c.split(':')[0])) recent.delete(c);
  return recent.size ? recent : read('0000-00-00');
}

/** Random listens settled right or wrong; a clip both detectors kept counts for both. */
function listens(db) {
  return db.prepare(`
    SELECT d.Confidence as k, ${det.familySql('d.Model')} as det, v.status = 'confirmed' as ok, v.date as date, strftime('%s', v.updated_at) + 0 as at
    FROM vdb.validations v CROSS JOIN detections d ON d.Date = v.date AND d.Time = v.time AND d.Sci_Name = v.sci_name
    WHERE v.notes = 'calibration' AND v.status IN ('confirmed', 'rejected')`).all().map(r => ({ ...r, ok: !!r.ok }));
}

function reliability(db, conf) {
  const counts = held(db), all = quality.rounds(listens(db));
  const now = Date.now() / 1000;
  const current = all.length && now - all[0][all[0].length - 1].at < quality.ROUND_GAP ? all[0] : [];
  const need = [...quality.quotas(current, counts).values()].reduce((a, b) => a + b, 0);
  const span = (l, k) => { const v = l.map(x => x[k]); return [v.reduce((a, b) => (a < b ? a : b)), v.reduce((a, b) => (a > b ? a : b))]; };
  return {
    target: quality.DRAW, done: current.length ? quality.DRAW - need : 0,
    rounds: all.filter(l => l.length >= quality.ROUND_MIN).map(l => {
      const [a0, a1] = span(l, 'at'), [d0, d1] = span(l, 'date');
      return { from: localDateStr(new Date(a0 * 1000)), to: localDateStr(new Date(a1 * 1000)), detFrom: d0, detTo: d1,
        age: Math.floor((now - a1) / 86400), n: l.length, right: l.filter(x => x.ok).length,
        shown: quality.atThreshold(l, counts, conf), ...quality.measure(l, counts) };
    }),
  };
}

function checksOf(db) {
  const out = new Map();
  for (const r of db.prepare(`SELECT sci_name as s, SUM(status='confirmed') as confirmed, SUM(status='rejected') as rejected,
      SUM(status='confirmed' AND notes='calibration') as randomRight, SUM(status='rejected' AND notes='calibration') as randomWrong
    FROM vdb.validations GROUP BY sci_name`).all()) { const { s, ...c } = r; out.set(s, c); }
  return out;
}

/** The two lists, the first species of each with their best clip. */
async function speciesToReview(db, from, to, conf) {
  const list = db.prepare(`SELECT Sci_Name as sci, MAX(Com_Name) as com, COUNT(*) as n, COUNT(DISTINCT Date) as days
    FROM active_detections WHERE Date BETWEEN ? AND ? AND Confidence >= ? GROUP BY Sci_Name`).all(from, to, conf);
  const out = quality.toReview(list, checksOf(db));
  for (const k of ['doubted', 'never']) {
    out[k + 'Total'] = out[k].length;
    out[k] = out[k].slice(0, CARDS);
    for (const s of out[k]) {
      s.best = groupsRoute.scanSpecies(db, s.sci, from, to, conf).best;
      await new Promise(r => setImmediate(r));
    }
  }
  return out;
}

/** The changes of settings the engine noted. */
const journal = db => modelsLib.journal(hasTable(db, 'engine_settings') ? db.prepare('SELECT At, Kind, Changed, Settings FROM engine_settings').all() : []);

/** Between the two models at work, since they work together. */
function agreement(db, from, to, pair) {
  const table = det.agreementTable(pair);
  if (!hasTable(db, table)) return { since: null, species: [] };
  const start = modelsLib.pairStart(journal(db));
  if (start > from) from = start;
  const since = db.prepare(`SELECT MIN(Date) FROM ${table} WHERE Date >= ?`).pluck().get(start);
  const rows = db.prepare(`SELECT a.Sci_Name as sci, SUM(confirmed) as confirmed, SUM(unconfirmed) as unconfirmed, SUM(sure_heard) as sureHeard, SUM(sure_alone) as sureAlone
    FROM ${table} a WHERE Date BETWEEN ? AND ? GROUP BY a.Sci_Name`).all(from, to);
  const name = db.prepare('SELECT Com_Name FROM detections WHERE Sci_Name = ? ORDER BY rowid DESC LIMIT 1').pluck();
  const sum = k => rows.reduce((s, r) => s + r[k], 0);
  return {
    since, confirmed: sum('confirmed'), unconfirmed: sum('unconfirmed'), sureHeard: sum('sureHeard'), sureAlone: sum('sureAlone'),
    species: rows.map(r => ({ ...r, windows: r.confirmed + r.unconfirmed + r.sureHeard + r.sureAlone })).filter(r => r.windows >= 20)
      .sort((a, b) => b.windows - a.windows).slice(0, 40).map(r => ({ ...r, com: name.get(r.sci) || r.sci })),
  };
}

const COUNTERS = { files: 'files_processed', voice: 'privacy_dropped', dog: 'dog_dropped', unconfirmed: 'cross_confirm_rejected', paused: 'throttle_dropped' };
function chain(db, from, to, today) {
  if (!hasTable(db, 'quality_events')) return null;
  const since = db.prepare('SELECT MIN(Date) FROM quality_events').pluck().get();
  if (!since || since > to) return null;
  const a = since > from ? since : from, week = localDateOffset(-7);
  const out = { from: a, to, kept: db.prepare('SELECT COUNT(*) FROM detections WHERE Date BETWEEN ? AND ?').pluck().get(a, to), counters: {} };
  for (const [k, col] of Object.entries(COUNTERS)) {
    // A counter that starts later than the others says since when.
    const first = db.prepare(`SELECT MIN(Date) FROM quality_events WHERE ${col} > 0`).pluck().get();
    const n = db.prepare(`SELECT COALESCE(SUM(${col}), 0) FROM quality_events WHERE Date BETWEEN ? AND ?`).pluck();
    out.counters[k] = { n: n.get(a, to), since: first && first > a ? first : null, perDay: Math.round(n.get(week, trends._addDays(today, -1)) / 7) };
  }
  return out;
}

/** Kept and recorded, day by day or week by week. */
function dayBuckets(db, from, to, today, cfg) {
  const expected = 86400 / (parseInt(cfg.RECORDING_LENGTH, 10) || 45);
  const days = new Map();
  for (const r of db.prepare(`SELECT Date as d, ${DETECTOR} as det, COUNT(*) as n FROM detections WHERE Date BETWEEN ? AND ? GROUP BY d, det`).all(from, to)) {
    if (!days.has(r.d)) days.set(r.d, {});
    days.get(r.d)[r.det] = r.n;
  }
  const files = { by: new Map(), first: null, today };
  if (hasTable(db, 'quality_events')) {
    for (const r of db.prepare('SELECT Date as d, SUM(files_processed) as n FROM quality_events GROUP BY Date').all()) files.by.set(r.d, r.n);
    // The first day was counted from the hour the counter came in.
    const first = db.prepare('SELECT MIN(Date) FROM quality_events').pluck().get();
    files.first = first && trends._addDays(first, 1);
  }
  return quality.buckets(from, to, days, files, expected, trends._addDays);
}

async function build(ctx, qs) {
  const { db, parseBirdnetConf } = ctx;
  const conf = require('../lib/config').confParam(qs.get('conf')), today = localDateStr();
  const idx = trends.index(trendsRoute.rows(db, conf, today));
  let from = qs.get('from'), to = qs.get('to');
  if (!ISO.test(to || '') || to > today) to = today;
  if (!ISO.test(from || '') || (idx.first && from < idx.first)) from = idx.first || today;
  if (from > to) [from, to] = [to, from];
  const key = 'quality:' + JSON.stringify([from, to, conf]);
  const hit = resultCache.get(key);
  if (hit) return hit;

  const cfg = parseBirdnetConf ? await parseBirdnetConf() : {};
  const serving = await det.inService(cfg), pair = det.pairOf(serving);
  const hist = trends.history(idx);
  const inside = (a, b) => a <= to && b >= from;
  const out = {
    from, to, today, first: idx.first, conf,
    reliability: reliability(db, conf),
    species: await speciesToReview(db, from, to, conf),
    pair, serving: serving.map(m => m.det),
    agreement: agreement(db, from, to, pair),
    chain: chain(db, from, to, today),
    rules: { ...det.rulesOf(pair, cfg),
      pause: cfg.NOISY_THROTTLE_ENABLED === '1' ? parseInt(cfg.THROTTLE_COOLDOWN_SECONDS, 10) || 0 : 0 },
    days: dayBuckets(db, from, to, today, cfg),
    changes: hist.changes.filter(c => c.date >= from && c.date <= to),
    outages: hist.outages.filter(o => inside(o.from, o.to)),
  };
  resultCache.set(key, out, TTL);
  return out;
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET') return false;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (pathname === '/api/quality/random-sample') {
    try { send(200, randomSample(new URL(req.url, 'http://x').searchParams, ctx)); } catch (e) {
      console.error('[quality/random-sample]', e.message); send(500, { error: 'random sample failed' });
    }
    return true;
  }
  if (pathname !== '/api/quality') return false;
  build(ctx, new URL(req.url, 'http://x').searchParams).then(d => send(200, d))
    .catch(e => { console.error('[quality]', e.message); send(500, { error: 'quality failed' }); });
  return true;
}

// ── Random draw ───────────────────────────────────────────────────────────
// Drawn evenly, unlike the review page which opens what looks suspicious.
// Balanced: some clips in every detector × confidence cell, so that a short
// session also tells about the detector that keeps fewer; the
// reading gives each cell its real weight back. Clips already listened to,
// or no longer on disk, are not drawn.
function randomSample(qs, { db }) {
  const int = (k, d, lo, hi) => { const x = parseInt(qs.get(k), 10); return Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : d)); };
  const days = int('days', 7, 1, 365), n = int('n', 50, 1, 500);
  const model = (qs.get('model') || '').toLowerCase(), from = localDateOffset(-days);
  const cols = 'd.Date, d.Time, d.Sci_Name, d.Com_Name, d.Confidence, d.Model, d.File_Name';
  const free = `d.Date >= ? AND COALESCE(d.File_Name, '') != '' AND d.Audio_Purged_At IS NULL
    AND NOT EXISTS (SELECT 1 FROM vdb.validations v WHERE v.date = d.Date AND v.time = d.Time AND v.sci_name = d.Sci_Name)`;
  let rows;
  if (qs.get('balanced') === '1') {
    const all = quality.rounds(listens(db)), now = Date.now() / 1000;
    const current = all.length && now - all[0][all[0].length - 1].at < quality.ROUND_GAP ? all[0] : [];
    const counts = held(db);
    let need = quality.quotas(current, counts);
    // A finished round can go on: another turn of the same size.
    if (![...need.values()].some(Boolean)) need = quality.quotas([], counts);
    rows = [];
    for (const [cell, k] of need) {
      if (!k) continue;
      const [who, i] = cell.split(':'), [lo, hi] = quality.SLICES[i];
      rows.push(...db.prepare(`SELECT ${cols} FROM detections d WHERE ${free} AND ${det.only(who, 'd.Model')}
        AND d.Confidence >= ? AND d.Confidence < ? ORDER BY RANDOM() LIMIT ?`).all(from, lo, hi, k));
    }
    // Shuffled: the order must not tell the detector or the confidence.
    for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
    const seen = new Set();
    rows = rows.filter(r => { const k = r.Date + r.Time + r.Sci_Name; return !seen.has(k) && seen.add(k); });
  } else {
    rows = db.prepare(`SELECT ${cols} FROM detections d WHERE ${free} AND ${det.only(model, 'd.Model')} ORDER BY RANDOM() LIMIT ?`).all(from, n);
  }
  const base = rows.map(r => ({ date: r.Date, time: r.Time, sci_name: r.Sci_Name, com_name: r.Com_Name, confidence: r.Confidence, model: r.Model, file_name: r.File_Name }));
  if (qs.get('shape') !== 'review') return { days, n: base.length, from_date: from, sample: base };
  // Same shape as /api/flagged-detections, for review.html.
  const flagged = base.map(r => ({ ...r, reasons: ['calibration_random'], reason_codes: ['calibration'],
    models: [{ model: r.model, confidence: r.confidence, file_name: r.file_name }], stability_status: null, validation: 'unreviewed' }));
  return { flagged, dateFrom: from, dateTo: localDateStr(), total: flagged.length, returned: flagged.length, mode: 'calibration' };
}

module.exports = { handle, reliability, checksOf, dayBuckets, hasTable, journal };
