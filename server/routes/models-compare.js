'use strict';
/**
 * Models page (server/lib/models-compare.js).
 *
 *   GET /api/models/compare?from=&to=       without `from`, the whole history
 *       engines   the detectors in service: threshold, time per recording,
 *                 share right when listened to, in service since
 *       compare   species by species over the days counted alike, a clip for
 *                 those only one detector heard, how confidences spread
 *       checks    what each one says of the other's detections, counted by
 *                 the engine (quality_agreement, quality_agreement_v3)
 *       days, changes, settings, outages: the period, with what changed
 */
const lib = require('../lib/models-compare');
const trends = require('../lib/trends');
const trendsRoute = require('./trends');
const qualityRoute = require('./quality');
const groupsRoute = require('./groups');
const det = require('../lib/detectors');
const resultCache = require('../lib/result-cache');
const { toEbird } = require('../lib/taxonomy-synonyms');
const { localDateStr } = require('../lib/local-date');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const TTL = 5 * 60 * 1000;
const CLIPS = 60;            // species with a clip to listen to
const ROUND_ENOUGH = 40;     // listens a round needs, as on the Quality page

const MIN = { birdnet: 'BIRDNET_CONFIDENCE', birdnet3: 'BIRDNET3_CONFIDENCE', perch: 'PERCH_CONFIDENCE' };

async function engines(db, conf, cfg, phases) {
  const models = await det.inService(cfg);
  const { rounds } = qualityRoute.reliability(db, conf);
  const round = rounds.find(r => r.shown.both && !r.shown.both.few && r.n >= ROUND_ENOUGH) || rounds[0];
  return models.map((m, i) => {
    const min = parseFloat(cfg[MIN[m.det]]);
    return { ...m, first: i === 0, min: Number.isFinite(min) ? min : null,
      since: lib.serviceSince(phases, m.det),
      right: round && round.shown[m.det] ? { ...round.shown[m.det], from: round.from, to: round.to } : null };
  });
}

/** Kept and nearly kept, per species, detector and day, since that moment. */
function rowsSince(db, conf, at, to, names) {
  const late = names && names > at ? Object.keys(toEbird) : [];
  return db.prepare(`SELECT Sci_Name as sci, MAX(Com_Name) as com, ${det.familySql()} as det, Date as d, SUM(Confidence >= ?) as n, SUM(Confidence < ?) as low
    FROM active_detections WHERE Date BETWEEN ? AND ? AND (Date > ? OR Time >= ?)
    ${late.length ? `AND NOT (Sci_Name IN (${late.map(() => '?').join(',')}) AND Date || ' ' || Time < ?)` : ''}
    GROUP BY sci, det, d`).all(conf, conf, at.slice(0, 10), to, at.slice(0, 10), at.slice(11), ...late, ...(late.length ? [names] : []));
}

/** What the second model of the pair hears, the first one hears too, and back. */
function checks(db, from, to, pair, start) {
  const table = det.agreementTable(pair);
  if (!pair || !qualityRoute.hasTable(db, table)) return null;
  const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
  if (!cols.has('bn_heard')) return null;
  if (start > from) from = start;
  const rows = db.prepare(`SELECT Sci_Name as sci, SUM(confirmed + sure_heard) as secondBoth, SUM(unconfirmed + sure_alone) as secondAlone,
      SUM(bn_heard + bn_faint) as firstBoth, SUM(bn_alone) as firstAlone
    FROM ${table} WHERE Date BETWEEN ? AND ? GROUP BY Sci_Name`).all(from, to);
  const sum = k => rows.reduce((s, r) => s + r[k], 0);
  const name = db.prepare('SELECT Com_Name FROM detections WHERE Sci_Name = ? ORDER BY rowid DESC LIMIT 1').pluck();
  return {
    // The two counters did not start together.
    sinceSecond: db.prepare(`SELECT MIN(Date) FROM ${table} WHERE Date >= ?`).pluck().get(start),
    sinceFirst: db.prepare(`SELECT MIN(Date) FROM ${table} WHERE Date >= ? AND bn_heard + bn_faint + bn_alone > 0`).pluck().get(start),
    secondBoth: sum('secondBoth'), secondAlone: sum('secondAlone'), firstBoth: sum('firstBoth'), firstAlone: sum('firstAlone'),
    species: rows.filter(r => r.firstBoth + r.firstAlone >= 10).sort((a, b) => (b.firstBoth + b.firstAlone) - (a.firstBoth + a.firstAlone)).slice(0, 40)
      .map(r => ({ ...r, com: name.get(r.sci) || r.sci })),
  };
}

async function build(ctx, qs) {
  const { db, parseBirdnetConf } = ctx;
  const conf = require('../lib/config').confParam(qs.get('conf')), today = localDateStr();
  const idx = trends.index(trendsRoute.rows(db, conf, today));
  let from = qs.get('from'), to = qs.get('to');
  if (!ISO.test(to || '') || to > today) to = today;
  if (!ISO.test(from || '') || (idx.first && from < idx.first)) from = idx.first || today;
  if (from > to) [from, to] = [to, from];
  const cfg = parseBirdnetConf ? await parseBirdnetConf() : {};
  const list = qualityRoute.journal(db);
  const hist = trends.history(idx), running = await engines(db, conf, cfg, hist.phases), pair = det.pairOf(running);

  const key = 'models:' + JSON.stringify([from, to, conf, list.length, pair]);
  let out = resultCache.get(key);
  if (!out) {
    const alike = lib.since(list);
    const start = from + ' 00:00:00', at = alike && alike.at > start ? alike.at : start;
    let compare = null;
    if (pair && alike && at.slice(0, 10) <= to) {
      const rows = rowsSince(db, conf, at, to, lib.namesAt(list));
      const species = lib.species(rows, qualityRoute.checksOf(db), pair);
      for (const s of species.filter(x => x.kind !== 'both').slice(0, CLIPS)) {
        s.best = groupsRoute.scanSpecies(db, s.sci, at.slice(0, 10), to, conf).best;
        await new Promise(r => setImmediate(r));
      }
      const names = lib.namesAt(list);
      compare = { at, cut: at !== start, why: alike.why, days: new Set(rows.map(r => r.d)).size, names: names && names > at ? names : null, species,
        histogram: lib.histogram(db.prepare(`SELECT ${det.familySql()} as det, CAST(Confidence * 10 + 1e-6 AS INTEGER) as b, COUNT(*) as n
          FROM active_detections WHERE Date BETWEEN ? AND ? AND (Date > ? OR Time >= ?) GROUP BY det, b`).all(at.slice(0, 10), to, at.slice(0, 10), at.slice(11)).filter(r => pair.includes(r.det))) };
    }
    out = {
      from, to, today, first: idx.first, conf, recording: parseInt(cfg.RECORDING_LENGTH, 10) || 45,
      pair, alone: pair && det.rulesOf(pair, cfg).dual ? det.rulesOf(pair, cfg).alone : null, journal: list.length > 0, compare,
      checks: checks(db, from, to, pair, lib.pairStart(list)),
      days: qualityRoute.dayBuckets(db, from, to, today, cfg),
      settings: list.filter(x => x.kind === 'change' && x.at.slice(0, 10) >= from && x.at.slice(0, 10) <= to),
      changes: hist.changes.filter(c => c.date >= from && c.date <= to),
      outages: hist.outages.filter(o => o.from <= to && o.to >= from),
    };
    resultCache.set(key, out, TTL);
  }
  return { ...out, engines: running };
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || pathname !== '/api/models/compare') return false;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  build(ctx, new URL(req.url, 'http://x').searchParams).then(d => send(200, d))
    .catch(e => { console.error('[models]', e.message); send(500, { error: 'models failed' }); });
  return true;
}

module.exports = { handle };
