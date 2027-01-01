'use strict';
/**
 * Quality page (server/lib/quality.js) and its random draw.
 *
 *   GET /api/quality?from=&to=      without `from`, the whole history
 *       reliability   the rounds of random listens: right by detector and
 *                     confidence, at each threshold (whatever the period)
 *       species       those of the last 90 days, and how far each can be
 *                     believed from the listens (server/lib/listens.js)
 *       agreement     what BirdNET said of the Perch windows, counted by the
 *                     engine (quality_agreement), since it counts it
 *       chain         recordings analysed, set aside, kept
 *       days          kept and recorded, day by day or week by week
 *   GET /api/quality/species?sci=   one species, for its page
 *   GET /api/quality/marks          the species to be read with care
 *   GET /api/quality/random-sample?by=species&sci=
 *       ten clips of a species, or of the next two that lack listens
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
const trust = require('../lib/listens');
const { confParam } = require('../lib/config');
const resultCache = require('../lib/result-cache');
const { localDateStr, localDateOffset } = require('../lib/local-date');
const det = require('../lib/detectors');
const modelsLib = require('../lib/models-compare');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const TTL = 5 * 60 * 1000;
const HELD_DAYS = 90;          // what the station keeps "today"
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
    WHERE v.notes IN ('calibration', 'calibration-ref') AND v.status IN ('confirmed', 'rejected')`).all().map(r => ({ ...r, ok: !!r.ok }));
}

/** The round under way: listened to lately, of recordings the start date accepts. */
function underWay(all, since) {
  const last = all[0] || [];
  return last.length && Date.now() / 1000 - last[last.length - 1].at < quality.ROUND_GAP ? last.filter(x => !since || x.date >= since) : [];
}

function reliability(db, conf, since) {
  const counts = held(db), all = quality.rounds(listens(db));
  const now = Date.now() / 1000;
  const current = underWay(all, since);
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

/** The species of the last 90 days, and how far each one can be believed. */
function trusted(db, conf, since) {
  const known = trust.measures(db, conf, since), checks = trust.checksOf(db);
  const list = db.prepare(`SELECT Sci_Name as sci, MAX(Com_Name) as com, COUNT(*) as n FROM active_detections WHERE Date >= ? AND Confidence >= ?
    GROUP BY Sci_Name ORDER BY n DESC, sci`).all(localDateOffset(-(HELD_DAYS - 1)), conf);
  return list.map(s => { const m = known.get(s.sci) || trust.NOTHING; return { ...s, heard: m.n, ok: m.ok, unsure: m.unsure, p: m.p, lo: m.lo, hi: m.hi, level: m.level, batch: (checks.get(s.sci) || {}).batch || 0 }; });
}

/** { since, waiting }: waiting when the start date is still to come. */
const start = (since, today = localDateStr()) => ({ since, waiting: !!since && since > today });

/** One species, for its page: the measure, and what is seen without listening. */
function oneSpecies(db, sci, conf, since) {
  const from = localDateOffset(-(HELD_DAYS - 1)), c = trust.checksOf(db).get(sci) || {};
  const rows = db.prepare(`SELECT ${DETECTOR} as det, COUNT(*) as n, SUM(Confidence >= 0.95) as high FROM active_detections WHERE Sci_Name = ? AND Date >= ? AND Confidence >= ? GROUP BY det`).all(sci, from, conf);
  const n = rows.reduce((a, r) => a + r.n, 0), one = (q, ...p) => db.prepare(q).pluck().get(...p);
  return {
    ...start(since), conf, days: HELD_DAYS, wanted: trust.WANTED, measure: trust.measures(db, conf, since).get(sci) || trust.NOTHING,
    confirmed: (c.confirmed || 0) - (c.randomRight || 0), batch: c.batch || 0,
    free: one(`SELECT COUNT(*) ${trust.FREE} AND d.Sci_Name = ?`, since && since > from ? since : from, conf, sci),
    seen: { n, high: rows.reduce((a, r) => a + r.high, 0), by: rows.map(r => ({ det: r.det, n: r.n })).sort((a, b) => b.n - a.n),
      days: one('SELECT COUNT(DISTINCT Date) FROM active_detections WHERE Sci_Name = ? AND Date >= ? AND Confidence >= ?', sci, from, conf),
      recorded: one('SELECT COUNT(DISTINCT Date) FROM detections WHERE Date >= ?', from) },
  };
}

/** The species that deserve a mark wherever they are named: nothing on the others. */
function marks(db, conf, since) {
  const out = {};
  for (const [sci, m] of trust.measures(db, conf, since)) if (m.level === 'wrong' || m.level === 'uncertain') out[sci] = { level: m.level, ok: m.ok, n: m.n };
  return out;
}

/** The changes of settings the engine noted. */
const method = require('../lib/method');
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
  const conf = confParam(qs.get('conf')), today = localDateStr(), cfg = parseBirdnetConf ? await parseBirdnetConf() : {}, since = trust.sinceOf(cfg);
  const idx = trends.index(trendsRoute.rows(db, conf, today));
  let from = qs.get('from'), to = qs.get('to');
  if (!ISO.test(to || '') || to > today) to = today;
  if (!ISO.test(from || '') || (idx.first && from < idx.first)) from = idx.first || today;
  if (from > to) [from, to] = [to, from];
  const key = 'quality:' + JSON.stringify([from, to, conf, since]);
  const hit = resultCache.get(key);
  if (hit) return hit;

  const serving = await det.inService(cfg), pair = det.pairOf(serving);
  const hist = trends.history(idx);
  const inside = (a, b) => a <= to && b >= from;
  const out = {
    from, to, today, first: idx.first, conf,
    ...start(since, today), reliability: reliability(db, conf, since),
    references: trust.references(db, conf, since),
    species: trusted(db, conf, since), speciesDays: HELD_DAYS, wanted: trust.WANTED,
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
  const qs = new URL(req.url, 'http://x').searchParams, act = pathname.slice('/api/quality/'.length);
  if (pathname.startsWith('/api/quality/') && ['random-sample', 'species', 'marks'].includes(act)) {
    (async () => {
      const { db } = ctx, since = trust.sinceOf(ctx.parseBirdnetConf ? await ctx.parseBirdnetConf() : {}), conf = confParam(qs.get('conf'));
      if (act === 'random-sample') return send(200, randomSample(qs, ctx, since));
      if (act === 'species' && !qs.get('sci')) return send(400, { error: 'sci required' });
      const key = 'quality-' + act + ':' + JSON.stringify([qs.get('sci'), conf, since, localDateStr()]);
      let out = resultCache.get(key);
      if (!out) { out = act === 'marks' ? marks(db, conf, since) : oneSpecies(db, qs.get('sci'), conf, since); resultCache.set(key, out, TTL); }
      send(200, out);
    })().catch(e => { console.error('[quality]', e.message); send(500, { error: 'quality failed' }); });
    return true;
  }
  // What the station hears with and decides with, and each change (lib/method.js).
  if (pathname === '/api/method') {
    try {
      if (!ctx.birdashDb) return send(503, { error: 'birdash.db not available' }), true;
      send(200, { station: require('../lib/identity').station(ctx.birdashDb), ...method.history(ctx.birdashDb, journal(ctx.db)) });
    } catch (e) { console.error('[method]', e.message); send(500, { error: 'method failed' }); }
    return true;
  }
  if (pathname !== '/api/quality') return false;
  build(ctx, qs).then(d => send(200, d))
    .catch(e => { console.error('[quality]', e.message); send(500, { error: 'quality failed' }); });
  return true;
}

// ── Random draw ───────────────────────────────────────────────────────────
// Drawn evenly, unlike the review page which opens what looks suspicious.
// Balanced: some clips in every detector × confidence cell, so that a short
// session also tells about the detector that keeps fewer; the
// reading gives each cell its real weight back. Clips already listened to,
// or no longer on disk, are not drawn.
function randomSample(qs, { db }, since) {
  const int = (k, d, lo, hi) => { const x = parseInt(qs.get(k), 10); return Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : d)); };
  const days = int('days', 7, 1, 365), n = int('n', 50, 1, 500);
  const model = (qs.get('model') || '').toLowerCase(), ago = localDateOffset(-days), from = since && since > ago ? since : ago;
  if (start(since).waiting) return { flagged: [], sample: [], total: 0, returned: 0, n: 0, from_date: since, dateFrom: since, dateTo: localDateStr(), mode: 'calibration', ...start(since) };
  const cols = 'd.Date, d.Time, d.Sci_Name, d.Com_Name, d.Confidence, d.Model, d.File_Name';
  const free = `d.Date >= ? AND COALESCE(d.File_Name, '') != '' AND d.Audio_Purged_At IS NULL
    AND NOT EXISTS (SELECT 1 FROM vdb.validations v WHERE v.date = CAST(d.Date AS TEXT) AND v.time = CAST(d.Time AS TEXT) AND v.sci_name = d.Sci_Name)`;
  let rows;
  const bySpecies = qs.get('by') === 'species';
  if (bySpecies) {
    const conf = confParam(qs.get('conf')), sci = qs.get('sci') || '';
    rows = trust.drawSpecies(db, { from, conf, sci, list: sci ? [] : trusted(db, conf, since), measures: trust.measures(db, conf, since) });
  } else if (qs.get('balanced') === '1') {
    const current = underWay(quality.rounds(listens(db)), since);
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
  return { flagged, dateFrom: from, dateTo: localDateStr(), total: flagged.length, returned: flagged.length, mode: 'calibration', ...start(since), tag: bySpecies ? trust.SPECIES_TAG : 'calibration' };
}

module.exports = { handle, reliability, checksOf: trust.checksOf, dayBuckets, hasTable, journal };
