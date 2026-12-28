'use strict';
/**
 * Recordings to compare a clip with (server/lib/reference-sounds.js).
 *
 *   GET  /api/reference?sci=            { on, sci, com, kinds, like, months, more }
 *          kinds  { song, call, drumming }: [{ xc, kind, type, seconds, by, country, date, licence, here, start }]
 *          like   species close by ear, those of the station first: [{ sci, com, how }]
 *          months when birds sing here
 *          more   whether a recording that is not here yet can be fetched
 *   POST /api/reference/prepare { sci, xc }   fetches it: { start, heard }
 *   GET  /api/reference/sound?xc=       the recording, once it is here
 *
 * REFERENCE_SOUNDS=0 in birdnet.conf turns all of it off. A visitor of a station
 * open for reading hears what is already here, and makes it fetch nothing.
 */
const fs = require('fs');
const lib = require('../lib/reference-sounds');
const auth = require('../lib/auth');
const { BIRDASH_LOOKALIKES } = require('../../public/js/bird-lookalikes');

const LIKE = 4;

/** Species close by ear, the most heard here first: [{ sci, com, how }]. */
function likeOf(db, sci) {
  const n = db.prepare('SELECT COUNT(*) AS n, MAX(Com_Name) AS com FROM detections WHERE Sci_Name = ?');
  return BIRDASH_LOOKALIKES.filter(l => l[0] === sci || l[1] === sci)
    .map(([a, b, how]) => { const other = a === sci ? b : a, r = n.get(other); return { sci: other, com: r.com || other, how, n: r.n }; })
    .sort((a, b) => b.n - a.n).slice(0, LIKE).map(({ n: _n, ...x }) => x);
}
const known = (db, sci) => lib.NAME.test(sci || '') && (!!db.prepare('SELECT 1 FROM detections WHERE Sci_Name = ? LIMIT 1').get(sci) || BIRDASH_LOOKALIKES.some(l => l.slice(0, 2).includes(sci)));

function handle(req, res, pathname, ctx) {
  if (!/^\/api\/reference(\/(prepare|sound))?$/.test(pathname)) return false;
  const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
  const q = new URL(req.url, 'http://x').searchParams;
  const start = async () => {
    const conf = await ctx.parseBirdnetConf();
    return { on: String(conf.REFERENCE_SOUNDS ?? '1') !== '0', lat: parseFloat(conf.LATITUDE), lon: parseFloat(conf.LONGITUDE) };
  };
  const fail = e => { console.warn('[reference]', e.message); json(502, { error: 'unreachable' }); };

  if (req.method === 'GET' && pathname === '/api/reference') {
    (async () => {
      const sci = q.get('sci'), c = await start(), more = auth.effectiveMode() === 'off' || !!req.user;
      if (!c.on) return json(200, { on: false });
      if (!known(ctx.db, sci)) return json(404, { error: 'unknown species' });
      const list = await lib.listOf(sci, c.lat, c.lon, { ask: more }), kinds = {};
      for (const k of Object.keys(lib.KINDS)) {
        const all = await Promise.all(((list && list.kinds[k]) || []).map(async ({ url: _url, ...s }) => { const here = lib.isHere(s.xc), at = here ? await lib.startOf(s.xc) : null; return { ...s, here, start: at ? at.start : null }; }));
        kinds[k] = more ? all : all.filter(s => s.here);
      }
      json(200, { on: true, sci, com: ctx.db.prepare('SELECT MAX(Com_Name) FROM detections WHERE Sci_Name = ?').pluck().get(sci) || sci, kinds, like: likeOf(ctx.db, sci), months: lib.songMonths(c.lat), more });
    })().catch(fail);
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/reference/sound') {
    const xc = q.get('xc') || '';
    if (!lib.NUMBER.test(xc) || !lib.isHere(xc)) { json(404, { error: 'not here' }); return true; }
    fs.readFile(lib.soundFile(xc), (e, data) => {
      if (e) return fail(e);
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': data.length, 'Cache-Control': 'private, max-age=86400' }); res.end(data);
    });
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/reference/prepare') {
    if (!ctx.requireAuth(req, res)) return true;
    let body = '';
    req.on('data', x => { if (body.length < 4096) body += x; });
    req.on('end', () => {
      (async () => {
        let b; try { b = JSON.parse(body || '{}') || {}; } catch { return json(400, { error: 'JSON expected' }); }
        const c = await start();
        if (!c.on) return json(403, { error: 'off' });
        if (!lib.NUMBER.test(b.xc || '') || !known(ctx.db, b.sci)) return json(400, { error: 'sci and xc required' });
        // Only a recording of the list: the address never comes from the page.
        const list = await lib.listOf(b.sci, c.lat, c.lon, { ask: false }), sound = list && Object.values(list.kinds).flat().find(s => s.xc === b.xc);
        if (!sound) return json(404, { error: 'not in the list' });
        json(200, await lib.prepare(sound, b.sci));
      })().catch(fail);
    });
    return true;
  }
  json(405, { error: 'method' });
  return true;
}

module.exports = { handle, likeOf };
