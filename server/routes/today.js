'use strict';
/**
 * Today page (server/lib/today.js).
 *
 *   GET /api/today?date=&conf=          default: today at the station
 *       recorded         false: nothing was kept that day, the station was off
 *       near             the recorded days before and after such a day
 *       listening        hours listened and covered by the weather, gaps; null
 *                        when that day was not counted (routes/listening.js)
 *       species          moments, hours, detectors, listens, first time or
 *                        back, rare, and how many songs wait on the review page
 *       aside            songs set aside that day (lib/set-aside.js), by species
 *   GET /api/today/moments?sci=&date=&conf=
 *       every moment of one species, newest first, with why it is flagged
 *   GET /api/today/usual?date=&conf=
 *       the thirty days before: hour by hour, and whether the day has more or
 *       fewer birds than usual; null without seven recorded days. Asked apart:
 *       it reads a month, the page does not wait for it.
 */
const lib = require('../lib/today');
const { checksOf } = require('./quality');
const { toReview } = require('./detections');
const { raresOf } = require('./data');
const { against, sunOf } = require('./home');
const { localDateStr, localTimeStr } = require('../lib/local-date');
const { confParam } = require('../lib/config');
const { dayOf } = require('./listening');
const { NOT_ASIDE } = require('../lib/set-aside');

const ROWS = `SELECT d.Sci_Name as s, d.Com_Name as c, d.Time as t, d.Model as m, d.Confidence as k, d.File_Name as f, d.Audio_Purged_At as gone, v.status as st, v.heard as h
  FROM detections d LEFT JOIN vdb.validations v ON v.date = CAST(d.Date AS TEXT) AND v.time = CAST(d.Time AS TEXT) AND v.sci_name = d.Sci_Name
  WHERE d.Date = ? AND d.Confidence >= ? AND ${NOT_ASIDE}`;

/** Last day a species was heard before this one, and the recorded days since. */
function earlier(db, date, conf) {
  const last = db.prepare('SELECT MAX(date) FROM daily_stats WHERE sci_name = ? AND date < ? AND max_conf >= ?').pluck();
  const since = db.prepare('SELECT COUNT(DISTINCT date) FROM daily_stats WHERE date > ? AND date < ?').pluck();
  const away = new Map();
  return sci => {
    const d = last.get(sci, date, conf);
    if (!d) return null;
    if (!away.has(d)) away.set(d, since.get(d, date));
    return { last: d, away: away.get(d) };
  };
}

async function day(ctx, date, conf, today) {
  const { db } = ctx;
  const rows = db.prepare(ROWS + ' ORDER BY d.Time').all(date, conf);
  const aside = db.prepare('SELECT d.Sci_Name AS sci, MAX(d.Com_Name) AS com, COUNT(*) AS n FROM temp.aside_rows a CROSS JOIN detections d ON d.rowid = a.id WHERE d.Date = ? AND d.Confidence >= ? GROUP BY d.Sci_Name ORDER BY n DESC').all(date, conf);
  const recorded = rows.length > 0 || !!db.prepare('SELECT 1 FROM detections WHERE Date = ? LIMIT 1').get(date);
  const near = recorded ? null : {
    before: db.prepare('SELECT MAX(Date) FROM detections WHERE Date < ?').pluck().get(date) || null,
    after: db.prepare('SELECT MIN(Date) FROM detections WHERE Date > ?').pluck().get(date) || null,
  };
  const flagged = new Map();
  for (const d of (await toReview(ctx, date, date, conf)).open) flagged.set(d.sci_name, (flagged.get(d.sci_name) || 0) + 1);
  const rare = new Set(rows.length ? raresOf(ctx, date, conf).map(r => r.Sci_Name) : []);
  const species = lib.build(rows, { checks: checksOf(db), rare, flagged, before: earlier(db, date, conf) });
  return { date, today, now: localTimeStr().slice(0, 5), conf, recorded, near, listening: await dayOf(ctx, date), ...(await sunOf(ctx.parseBirdnetConf, new Date(date + 'T12:00:00'))), first: db.prepare('SELECT MIN(Date) FROM detections').pluck().get() || null, moments: species.reduce((n, s) => n + s.n, 0), species, aside };
}

async function ofSpecies(ctx, date, conf, sci) {
  const all = ctx.db.prepare(ROWS + ' AND d.Sci_Name = ? ORDER BY d.Time').all(date, 0, sci), rows = all.filter(r => r.k >= conf);
  // Same songs, same threshold: a moment is found by its time.
  const why = new Map((await toReview(ctx, date, date, conf)).open.filter(d => d.sci_name === sci).map(d => [d.time, d.reason_codes]));
  const whole = lib.wholeSong(all, conf);
  const list = lib.moments(rows), best = lib.bestOf(list);
  return { date, sci, best: best && best.time, moments: list.map(m => ({ ...m, times: [...new Set(whole(m).map(r => r.time))], why: (m.status !== 'confirmed' && m.status !== 'rejected' && why.get(m.time)) || [] })).reverse() };
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || !['/api/today', '/api/today/moments', '/api/today/usual'].includes(pathname)) return false;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const qs = new URL(req.url, 'http://x').searchParams, today = localDateStr();
  const date = qs.get('date') || today, conf = confParam(qs.get('conf')), sci = qs.get('sci');
  if (!lib.realDate(date) || date > today) { send(400, { error: 'date must be a day of the calendar, not in the future' }); return true; }
  if (pathname === '/api/today/moments' && !sci) { send(400, { error: 'sci required' }); return true; }
  (pathname === '/api/today' ? day(ctx, date, conf, today) : pathname === '/api/today/usual' ? against(ctx, date, conf).then(usual => ({ date, usual })) : ofSpecies(ctx, date, conf, sci))
    .then(b => send(200, b), e => { console.error('[today]', e.message); send(500, { error: 'today failed' }); });
  return true;
}

module.exports = { handle };
