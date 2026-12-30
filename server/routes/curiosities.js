'use strict';
/**
 * Page Curiosities (server/lib/curiosities.js) and the songs set aside
 * (server/lib/set-aside.js).
 *
 *   GET  /api/curiosities?conf=   { conf, night, pairs, flight, best, singers, aside, waiting }
 *   GET  /api/set-aside?sci=&kept=&offset=   the songs set aside, 20 at a time;
 *                                 kept=1: those another detector heard too
 *   POST /api/set-aside { sci, on }   sets this species aside at night, or no more
 */
const lib = require('../lib/curiosities');
const aside = require('../lib/set-aside');
const resultCache = require('../lib/result-cache');
const { timeRules, sunMinutes } = require('../lib/flagging');
const { confParam } = require('../lib/config');
const { localDateStr } = require('../lib/local-date');
const path = require('path');

const RULES = path.join(__dirname, '..', '..', 'config', 'detection_rules.json');
const KEEP_MS = 6 * 60 * 60 * 1000, PAGE = 20, SCI = /^[A-Z][a-z]+( [a-z-]+){1,2}$/;
let _underWay = null;

/** The whole history, a few hundred thousand rows by their species: kept until a listen or the next day. */
async function read(ctx, conf) {
  const key = `curiosities:${conf}:${localDateStr()}`, had = resultCache.get(key);
  if (had) return had;
  if (_underWay && _underWay.key === key) return _underWay.job;
  const job = (async () => {
    const c = await ctx.parseBirdnetConf(), lat = parseFloat(c.LATITUDE || c.LAT), lon = parseFloat(c.LONGITUDE || c.LON), rules = (ctx.readJsonFile(RULES) || {}).rules || {};
    const sunKept = new Map(), sun = d => { if (!sunKept.has(d)) sunKept.set(d, Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? sunMinutes(d, lat, lon) : null); return sunKept.get(d); };
    const out = await lib.build(ctx.db, { conf, windows: timeRules({}, lat, lon), sun, nightBirds: (rules.nocturnal_day || {}).species || [] });
    resultCache.set(key, out, KEEP_MS);
    return out;
  })();
  _underWay = { key, job };
  try { return await job; } finally { if (_underWay && _underWay.job === job) _underWay = null; }
}

function handle(req, res, pathname, ctx) {
  if (pathname !== '/api/curiosities' && pathname !== '/api/set-aside') return false;
  const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); return true; };
  const qs = new URL(req.url, 'http://x').searchParams;
  if (req.method === 'GET' && pathname === '/api/curiosities') {
    const conf = confParam(qs.get('conf'));
    read(ctx, conf).then(d => json(200, { conf, ...d, aside: aside.summary(ctx.db), waiting: aside.waiting() }), e => { console.error('[curiosities]', e.message); json(500, { error: 'curiosities failed' }); });
    return true;
  }
  if (req.method === 'GET') {
    const sci = qs.get('sci') || '', offset = Math.max(0, parseInt(qs.get('offset') || '0', 10) || 0);
    if (!SCI.test(sci)) return json(400, { error: 'sci required' });
    try { return json(200, { sci, offset, songs: aside.songs(ctx.db, sci, { kept: qs.get('kept') === '1', offset, limit: PAGE }) }); }
    catch (e) { console.error('[set-aside]', e.message); return json(500, { error: 'set-aside failed' }); }
  }
  if (req.method !== 'POST' || pathname !== '/api/set-aside') return false;
  if (!ctx.requireAuth(req, res)) return true;
  let body = '';
  req.on('data', x => { if (body.length < 4096) body += x; });
  req.on('end', () => {
    let b; try { b = JSON.parse(body || '{}') || {}; } catch { return json(400, { error: 'JSON expected' }); }
    if (!SCI.test(b.sci || '') || typeof b.on !== 'boolean') return json(400, { error: 'sci, and on: true or false' });
    try { if (!aside.turn(ctx, b.sci, b.on)) return json(404, { error: 'not a species of this rule' }); json(200, { ok: true }); }
    catch (e) { console.error('[set-aside]', e.message); json(500, { error: 'set-aside failed' }); }
  });
  return true;
}

module.exports = { handle };
