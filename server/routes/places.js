'use strict';
/**
 * Recorders left elsewhere (server/lib/places.js, recorders.html).
 *
 *   GET    /api/places                       { places, engine }, each place with its cards
 *   POST   /api/places                       { name, lat, lon } → { id }
 *   POST   /api/places/<id>                  the same, to change it
 *   DELETE /api/places/<id>                  the place and all it holds
 *   GET    /api/places/readers               cards plugged into the Pi
 *   POST   /api/places/<id>/cards            { reader } or {} → { card }
 *   GET    /api/places/<id>/cards/<card>     what it holds; ?files=1: those still to send
 *   POST   /api/places/<id>/cards/<card>     { files: [{ name, size, head, tail }] } in base64, { clock }, { state: go | pause }
 *   DELETE /api/places/<id>/cards/<card>     forgets it
 *   PUT    /api/places/<id>/cards/<card>/<n> one file, as it is
 *
 * And for the page Report, the same answers as for the station, about a place:
 *   /api/places/<id>/report, /bulk-validate, /answers, /detections/others,
 *   /audio/denoise; /sound?file= gives a clip.
 *
 * Where a recorder hangs is nobody else's business: nothing here is for a
 * visitor who is not signed in, even on a station open for reading.
 */
const fs = require('fs');
const lib = require('../lib/places');
const readers = require('../lib/card-readers');
const rec = require('../lib/recordings');
const { mayName } = require('../lib/auth');
const { confParam } = require('../lib/config');
const { clipPath } = require('./audio/denoise');

const CODES = { no_place: 404, no_card: 404, no_file: 404, running: 409, started: 409, state: 409, room: 507, position_used: 409, card_gone: 404 };
const FILES_AT_ONCE = 120;
// Written for the station, they answer about whatever the context they receive holds.
const SAME = { report: './report', 'bulk-validate': './detections', answers: './detections', 'detections/others': './refinement', 'audio/denoise': './audio' };

/** A clip, whole or the part a player asks for. */
function sound(req, res, file) {
  let size;
  try { size = fs.statSync(file).size; } catch { res.writeHead(404); return res.end(); }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''), head = { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
  let a = 0, b = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(b, +m[2]); } else a = Math.max(0, size - +m[2]);
    if (a > b) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 });
  } else res.writeHead(200, { ...head, 'Content-Length': size });
  fs.createReadStream(file, { start: a, end: b }).on('error', () => res.destroy()).pipe(res);
}

function body(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    req.on('data', c => parts.push(c)); req.on('error', reject);
    req.on('end', () => { try { const b = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); resolve(b && typeof b === 'object' ? b : {}); } catch { reject(Object.assign(new Error('JSON expected'), { code: 'json', known: true })); } });
  });
}

function handle(req, res, pathname, ctx) {
  if (pathname !== '/api/places' && !pathname.startsWith('/api/places/')) return false;
  const send = (code, data) => { if (res.headersSent) return; res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
  const fail = e => { if (e.known || CODES[e.code]) return send(CODES[e.code] || 400, { error: e.code }); console.error('[places]', e.message); send(500, { error: 'failed' }); };
  if (!mayName(req)) { send(401, { error: 'unauthenticated', code: 'AUTH_REQUIRED' }); return true; }
  if (req.method !== 'GET' && !ctx.requireAuth(req, res)) return true;
  const [id, ...rest] = pathname.slice('/api/places'.length).split('/').filter(Boolean), what = rest.join('/'), M = req.method;

  if (id && Object.hasOwn(SAME, what)) {
    try {
      const c = lib.contextOf(ctx, id);
      if (!c) send(404, { error: 'nothing' });
      else if (!require(SAME[what]).handle(req, res, '/api/' + what, c)) send(404, { error: 'unknown' });
    } catch (e) { fail(e); }
    return true;
  }
  (async () => {
    const length = async () => parseInt((await ctx.parseBirdnetConf().catch(() => ({}))).RECORDING_LENGTH, 10) || 45;
    if (!id) {
      if (M === 'GET') return send(200, await lib.list(ctx, confParam(null), await length()));
      if (M === 'POST') return send(200, { id: lib.create(await body(req)) });
    } else if (id === 'readers' && M === 'GET') return send(200, { readers: (await readers.list()).map(({ uuid, label, bytes }) => ({ uuid, label, bytes })) });
    else if (!what) {
      if (M === 'POST') { lib.change(id, await body(req)); return send(200, { ok: true }); }
      if (M === 'DELETE') { await lib.remove(id); return send(200, { ok: true }); }
    } else if (what === 'sound' && M === 'GET') {
      const c = lib.contextOf(ctx, id), file = c && clipPath(c.SONGS_DIR, new URL(req.url, 'http://x').searchParams.get('file'));
      if (!file) return send(404, { error: 'no_file' });
      return sound(req, res, file);
    } else if (rest[0] === 'cards') {
      const [, card, n] = rest;
      if (!card && M === 'POST') {
        const b = await body(req);
        lib.placeOf(id);
        if (b.reader) return send(200, { card: (await lib.fromReader(id, String(b.reader))).card });
        return send(200, { card: lib.newCard(id) });
      }
      if (card && n && M === 'PUT') { await lib.receive(id, card, +n, req, +req.headers['content-length']); return send(200, { ok: true }); }
      if (card && !n && M === 'GET') {
        if (new URL(req.url, 'http://x').searchParams.get('files')) return send(200, { files: lib.waiting(id, card) });
        return send(200, await lib.cardView(id, card, await require('../lib/engine-status').read(), await length()));
      }
      if (card && !n && M === 'DELETE') { lib.dropCard(id, card); return send(200, { ok: true }); }
      if (card && !n && M === 'POST') {
        const b = await body(req);
        if (Array.isArray(b.files)) {
          if (b.files.length > FILES_AT_ONCE || !b.files.every(f => f && typeof f.name === 'string' && Number.isSafeInteger(f.size) && f.size >= 0 && typeof f.head === 'string' && typeof f.tail === 'string')) return send(400, { error: 'files' });
          lib.addFiles(id, card, b.files.map(f => ({ name: f.name, size: f.size, head: Buffer.from(f.head, 'base64').subarray(0, rec.HEAD), tail: Buffer.from(f.tail, 'base64').subarray(0, rec.TAIL) })));
          if (b.last) lib.settle(id, card);
          return send(200, { ok: true });
        }
        if (b.clock === 'utc' || b.clock === 'station') lib.settle(id, card, b.clock);
        else if (b.state === 'go' || b.state === 'pause') lib.setState(id, card, b.state);
        else return send(400, { error: 'nothing asked' });
        return send(200, await lib.cardView(id, card, await require('../lib/engine-status').read(), await length()));
      }
    }
    send(404, { error: 'unknown' });
  })().catch(fail);
  return true;
}

module.exports = { handle };
