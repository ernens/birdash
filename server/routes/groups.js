'use strict';
/**
 * Groups of species, for the Analyses page (server/lib/groups.js).
 *
 *   GET /api/groups?by=guild|family|order&from=&to=&conf=
 *       one card per group: species, days heard, change over a year, checks
 *   GET /api/groups/detail?by=guild|family|order&key=…
 *   GET /api/groups/detail?by=favorites
 *   GET /api/groups/detail?by=list&key=<sci>,<sci>…
 *       the species of one group: weeks, hours, years, checks, best clip
 *   GET /api/groups/clip?sci=&from=&to=&conf=&avoid=<date>T<time>
 *       the best clip of one species not rejected yet, from another moment
 *       than the one just rejected
 *
 * Without `from`, the whole history. Rejected detections are left out.
 */
const groups = require('../lib/groups');
const guilds = require('../../public/js/bird-guilds.js');
const trends = require('../lib/trends');
const trendsRoute = require('./trends');
const resultCache = require('../lib/result-cache');
const { toEbird } = require('../lib/taxonomy-synonyms');
const { sunMinutes } = require('../lib/flagging');
const { localDateStr } = require('../lib/local-date');

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ['guild', 'family', 'order'];
const LIST_MAX = 60;
const DETAIL_TTL = 10 * 60 * 1000;

/** Order and family of the species heard here (does not change while running). */
const _tax = new Map();
function taxonomyOf(taxonomyDb, sci) {
  let x = _tax.get(sci);
  if (x === undefined) {
    const q = taxonomyDb ? taxonomyDb.prepare('SELECT order_name as o, family_sci as f FROM species_taxonomy WHERE sci_name = ?') : null;
    x = (q && (q.get(sci) || q.get(toEbird[sci] || ''))) || { o: null, f: null };
    _tax.set(sci, x);
  }
  return x;
}
const keyOf = (by, x) => (by === 'guild' ? guilds.of(x.o, x.f) : (by === 'family' ? x.f : x.o) || 'none');

function checksOf(db) {
  const out = new Map();
  for (const r of db.prepare(`SELECT sci_name as s, SUM(status='confirmed') as confirmed, SUM(status='rejected') as rejected
    FROM vdb.validations GROUP BY sci_name`).all()) out.set(r.s, { confirmed: r.confirmed, rejected: r.rejected });
  return out;
}

function params(req, db) {
  const qs = new URL(req.url, 'http://x').searchParams;
  const conf = require('../lib/config').confParam(qs.get('conf'));
  const today = localDateStr();
  const idx = trends.index(trendsRoute.rows(db, conf, today));
  let from = qs.get('from'), to = qs.get('to');
  const all = !ISO.test(from || '');
  if (!ISO.test(to || '') || to > today) to = today;
  if (all) from = idx.first || today;
  if (from > to) [from, to] = [to, from];
  return { qs, conf, today, idx, from, to, all };
}

const CLIP_SQL = `SELECT Date, Time, Confidence, Model, File_Name, Audio_Purged_At FROM active_detections
  WHERE Sci_Name = ? AND Date BETWEEN ? AND ? AND Confidence >= ?`;
function scanSpecies(db, sci, from, to, conf, avoid) {
  const confirmed = new Set(db.prepare("SELECT date || ' ' || time FROM vdb.validations WHERE sci_name = ? AND status = 'confirmed'").pluck().all(sci));
  return groups.scan(db.prepare(CLIP_SQL).raw().iterate(sci, from, to, conf), confirmed, avoid);
}

function overview(req, ctx) {
  const { db, taxonomyDb } = ctx;
  const p = params(req, db);
  const by = KINDS.includes(p.qs.get('by')) ? p.qs.get('by') : 'guild';
  const map = new Map();
  for (const sci of p.idx.species.keys()) {
    const k = keyOf(by, taxonomyOf(taxonomyDb, sci));
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(sci);
  }
  return { by, conf: p.conf, from: p.from, to: p.to, all: p.all, first: p.idx.first,
    ...groups.overview(p.idx, map, { from: p.from, to: p.to, compareYear: !p.all }, checksOf(db)) };
}

async function detail(req, ctx) {
  const { db, taxonomyDb, parseBirdnetConf } = ctx;
  const p = params(req, db), { idx, from, to, conf } = p;
  const by = p.qs.get('by') || 'guild', key = (p.qs.get('key') || '').trim();
  let scis;
  if (by === 'list') scis = [...new Set(key.split(',').map(s => s.trim()))].filter(s => idx.species.has(s)).slice(0, LIST_MAX);
  else if (by === 'favorites') scis = db.prepare('SELECT DISTINCT sci_name FROM favorites').pluck().all().filter(s => idx.species.has(s));
  else if (KINDS.includes(by)) scis = [...idx.species.keys()].filter(s => keyOf(by, taxonomyOf(taxonomyDb, s)) === key);
  else return null;

  const cacheKey = 'groups:' + JSON.stringify([by, scis, from, to, p.all, conf, p.today]);
  const hit = resultCache.get(cacheKey);
  if (hit) return hit;

  const checks = checksOf(db);
  const { rec, list } = groups.species(idx, scis, from, to, p.today);
  // Species by species, the other requests get their turn in between: the
  // largest groups hold several hundred thousand detections.
  for (const s of list) {
    const c = checks.get(s.sci) || {};
    s.family = taxonomyOf(taxonomyDb, s.sci).f;
    s.validations = { confirmed: c.confirmed || 0, rejected: c.rejected || 0 };
    Object.assign(s, s.days ? scanSpecies(db, s.sci, from, to, conf) : { hours: Array(24).fill(0), best: null });
    await new Promise(r => setImmediate(r));
  }
  const cfg = parseBirdnetConf ? await parseBirdnetConf() : {};
  const lat = parseFloat(cfg.LATITUDE), lon = parseFloat(cfg.LONGITUDE);
  const dates = idx.dates.filter(d => d >= from && d <= to);
  const hasSun = Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0);
  const set = new Set(scis);
  const heardDays = dates.filter(d => { for (const s of idx.days.get(d).sp) if (set.has(s)) return true; return false; }).length;
  const out = {
    by, key, conf, from, to, all: p.all, today: p.today, first: idx.first,
    recorded: dates.length, days: heardDays,
    species: list, rec, sun: hasSun ? groups.daylight(dates, d => sunMinutes(d, lat, lon)) : null,
    years: groups.years(idx, set, from, to, p.all),
  };
  resultCache.set(cacheKey, out, DETAIL_TTL);
  return out;
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || !/^\/api\/groups(\/detail|\/clip)?$/.test(pathname)) return false;
  const send = (code, body) => { res.writeHead(code, ctx.JSON_CT); res.end(JSON.stringify(body)); };
  const fail = e => { console.error('[groups]', e.message); send(500, { error: 'groups failed' }); };
  try {
    if (pathname === '/api/groups') send(200, overview(req, ctx));
    else if (pathname === '/api/groups/clip') {
      const qs = new URL(req.url, 'http://x').searchParams, sci = (qs.get('sci') || '').trim();
      const day = (k, d) => (ISO.test(qs.get(k) || '') ? qs.get(k) : d);
      if (!sci || sci.length > 120) send(400, { error: 'sci required' });
      else {
        const a = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})$/.exec(qs.get('avoid') || '');
        send(200, { best: scanSpecies(ctx.db, sci, day('from', '2000-01-01'), day('to', localDateStr()), require('../lib/config').confParam(qs.get('conf')), a && { date: a[1], time: a[2] }).best });
      }
    } else detail(req, ctx).then(d => (d ? send(200, d) : send(400, { error: 'unknown group' }))).catch(fail);
  } catch (e) { fail(e); }
  return true;
}

module.exports = { handle, scanSpecies, taxonomyOf, _reset() { _tax.clear(); } };
