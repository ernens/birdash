'use strict';
/**
 * Biodiversity page (server/lib/biodiversity.js).
 *
 *   GET /api/biodiversity?from=&to=&conf=&lang=     without `from`, everything
 *       diversity    of the period, on the hours each species was heard in
 *       months       month by month: species per day, diversity, BirdNET alone
 *       species      each one: days, share of the days recorded, class
 *                    (regular, frequent, occasional, brief), listens
 *       recorded     days recorded in each month of the year
 *       turnover     species gained and lost from one month to the next
 *       tree         orders, families, species
 *
 * Rejected detections are left out.
 */
const lib = require('../lib/biodiversity');
const trends = require('../lib/trends');
const trendsRoute = require('./trends');
const models = require('../lib/models-compare');
const { checksOf, hasTable } = require('./quality');
const { taxonomyOf } = require('./groups');
const { familyNames } = require('../lib/family-names');
const resultCache = require('../lib/result-cache');
const { only, signature } = require('../lib/detectors');
const dayRows = require('../lib/day-rows');
const { localDateStr } = require('../lib/local-date');
const { displayConfidence } = require('../lib/config');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const LANG = /^[a-z]{2}$/;
const TTL = 5 * 60 * 1000;

const HOURS = { kind: 'biodiversity', row: ([d, s, h, hb]) => ({ d, s, h, hb }), sql: `
  SELECT Date, Sci_Name, COUNT(DISTINCT SUBSTR(Time, 1, 2)),
         COUNT(DISTINCT CASE WHEN ${only('birdnet')} THEN SUBSTR(Time, 1, 2) END)
  FROM active_detections WHERE Confidence >= ? AND Date BETWEEN ? AND ? GROUP BY Date, Sci_Name` };

/** Hours heard per day and species; the days before today are kept one by one (lib/day-rows.js). */
const hours = (db, conf, today) => dayRows.past(db, HOURS, conf, today).concat(dayRows.now(db, HOURS, conf, today));
const warm = db => dayRows.warm(db, HOURS, displayConfidence(), localDateStr());

function build(ctx, qs) {
  const { db, taxonomyDb } = ctx;
  const conf = require('../lib/config').confParam(qs.get('conf')), today = localDateStr();
  const lang = LANG.test(qs.get('lang') || '') ? qs.get('lang') : 'en';
  const idx = trends.index(trendsRoute.rows(db, conf, today));
  let from = qs.get('from'), to = qs.get('to');
  if (!ISO.test(to || '') || to > today) to = today;
  if (!ISO.test(from || '') || (idx.first && from < idx.first)) from = idx.first || today;
  if (from > to) [from, to] = [to, from];
  const key = 'biodiversity:' + JSON.stringify([from, to, conf, lang]);
  const hit = resultCache.get(key);
  if (hit) return hit;

  const rows = hours(db, conf, today), mine = rows.filter(r => r.d >= from && r.d <= to);
  const journal = hasTable(db, 'engine_settings') ? models.journal(db.prepare('SELECT At, Kind, Changed, Settings FROM engine_settings').all()) : [];
  const alike = models.since(journal), changed = journal.filter(x => x.kind === 'change' && models.since([x]).why.length).map(x => x.at.slice(0, 10)).reverse();
  const list = lib.species(idx, mine, from, to, checksOf(db)), hist = trends.history(idx), names = familyNames(taxonomyDb, lang);
  const english = taxonomyDb ? taxonomyDb.prepare('SELECT family_com FROM species_taxonomy WHERE family_sci = ? LIMIT 1').pluck() : null;
  const out = {
    from, to, today, first: idx.first, conf,
    days: idx.dates.filter(d => d >= from && d <= to).length,
    enough: lib.STRUCT_DAYS,
    diversity: lib.diversity(lib.sumBy(mine, 'h').values()),
    months: lib.months(idx, mine, from, to, alike && alike.at),
    species: list,
    recorded: lib.recordedMonths(idx, from, to),
    turnover: lib.turnover(idx, mine, from, to, changed),
    tree: lib.tree(list, sci => taxonomyOf(taxonomyDb, sci), f => names[f] || (f && english && english.get(f)) || f),
    changes: hist.changes.filter(c => c.date >= from && c.date <= to),
    outages: hist.outages.filter(o => o.from <= to && o.to >= from),
    others: idx.dates.some(d => d >= from && d <= to && signature(idx.days.get(d).fam)),
  };
  resultCache.set(key, out, TTL);
  return out;
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || pathname !== '/api/biodiversity') return false;
  try {
    const body = JSON.stringify(build(ctx, new URL(req.url, 'http://x').searchParams));
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(body);
  } catch (e) {
    console.error('[biodiversity]', e.message);
    res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'biodiversity failed' }));
  }
  return true;
}

module.exports = { handle, warm };
