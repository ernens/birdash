'use strict';
/**
 * The report of a period (server/lib/report.js, report.html).
 *
 *   GET /api/report?from=&to=    without them, the year under way; a year at most
 *       first, last       the days the station can report on
 *       version, station, place    of the software; its identifier; { lat, lon, accuracy } as the setting
 *                         SHARE_EXACT lets it leave, or null
 *       method            { now, list }: how it listens, the changes of the period
 *       and what report.js builds
 */
const lib = require('../lib/report');
const method = require('../lib/method');
const { station } = require('../lib/identity');
const { isExact, placeOut } = require('../lib/share');
const { sinceOf } = require('../lib/listens');
const { confParam } = require('../lib/config');
const { localDateStr } = require('../lib/local-date');
const { spanOf } = require('./listening');
const { journal } = require('./quality');
const { placeOf } = require('./share');
const resultCache = require('../lib/result-cache');

const RULES = require('path').join(__dirname, '..', '..', 'config', 'detection_rules.json');
const DAY = /^\d{4}-\d{2}-\d{2}$/, TTL = 5 * 60 * 1000;
const real = d => DAY.test(d || '') && localDateStr(new Date(d + 'T12:00:00')) === d;

async function read(ctx, q) {
  const last = localDateStr(), first = ctx.db.prepare('SELECT MIN(Date) FROM detections').pluck().get();
  if (!first) return { first: null, last };
  const asked = [q.get('from') || last.slice(0, 4) + '-01-01', q.get('to') || last];
  if (!asked.every(real) || asked[0] > asked[1] || lib.lengthOf(...asked) > lib.MOST_DAYS) return null;
  const from = asked[0] < first ? first : asked[0], to = asked[1] > last ? last : asked[1];
  if (from > to) return null;
  const conf = confParam(null), key = `report:${from}:${to}:${conf}`;
  let built = resultCache.get(key);
  const settings = await ctx.parseBirdnetConf(), place = placeOf(settings), log = ctx.birdashDb ? method.history(ctx.birdashDb, journal(ctx.db)) : { now: null, list: [] };
  const local = at => localDateStr(new Date(at));
  if (!built) resultCache.set(key, built = lib.build(ctx.db, { from, to, conf, span: await spanOf(ctx), since: sinceOf(settings), rules: ctx.readJsonFile(RULES) || {}, lat: place && place.lat, lon: place && place.lon, calendar: require('../lib/migration-data').current() }), TTL);
  return {
    first, last, version: require('../../package.json').version, asked: { from: asked[0], to: asked[1] }, station: ctx.birdashDb ? station(ctx.birdashDb) : null, place: place && placeOut(place.lat, place.lon, isExact(settings)),
    method: { now: log.now, list: log.list.filter(x => local(x.at) >= from && local(x.at) <= to).reverse() },
    ...built,
  };
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || pathname !== '/api/report') return false;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  read(ctx, new URL(req.url, 'http://x').searchParams)
    .then(d => (d ? send(200, d) : send(400, { error: 'from and to: two days, a year apart at most, with recordings' })))
    .catch(e => { console.error('[report]', e.message); send(500, { error: 'report failed' }); });
  return true;
}

module.exports = { handle };
