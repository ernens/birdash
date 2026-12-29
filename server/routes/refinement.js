'use strict';
/**
 * Where the call is in a clip.
 *
 *   GET  /api/detections/clip?file=<File_Name>
 *     → { known, offset, chunk, call, ask, stability }
 *       offset  seconds from the start of the recording to the analysed window
 *       chunk   length of that window (BirdNET 3 s, Perch 5 s)
 *       call    { found, t0, t1, heard, share } as found by the model, or null
 *       ask     whether the model can be asked now
 *   POST /api/detections/locate { file }
 *     → the same `call`, after a few seconds; { error } when it cannot be.
 *   POST /api/detections/others { file }
 *     → { proposals: [{ sci, by: [{ model, conf }] }], models } what else the models
 *       hear there, after a few seconds; { error } when they cannot be asked
 *   GET  /api/detections/heard?sci=<species>
 *     → { songs, instead }: the songs recognised by ear as this species, and what
 *       was heard when it was proposed; without sci, every song
 *   GET  /api/bird-search?q=<text>&lang=<fr>  → { birds: [{ sci, com, here }] }
 */
const calls = require('../lib/call-location');
const others = require('../lib/other-birds');
const birdNames = require('../lib/bird-names');

function handle(req, res, pathname, ctx) {
  const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const fail = e => { console.error('[locate]', e.message); json(500, { error: 'failed' }); };

  if (req.method === 'GET' && pathname === '/api/detections/clip') {
    const file = new URL(req.url, 'http://x').searchParams.get('file');
    if (!file) { json(400, { error: 'missing ?file=<File_Name>' }); return true; }
    calls.describe(ctx.db, file).then(d => json(200, d)).catch(fail);
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/bird-search') {
    const q = new URL(req.url, 'http://x').searchParams, lang = q.get('lang') || 'en';
    if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(lang)) { json(400, { error: 'invalid lang' }); return true; }
    try { json(200, { birds: birdNames.search(ctx.db, ctx.taxonomyDb, (q.get('q') || '').slice(0, 60), lang) }); } catch (e) { fail(e); }
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/detections/heard') {
    const sci = new URL(req.url, 'http://x').searchParams.get('sci') || '';
    try { json(200, { songs: others.songs(ctx.db, sci), instead: sci ? others.instead(ctx.db, sci) : [] }); } catch (e) { fail(e); }
    return true;
  }
  if (req.method === 'POST' && (pathname === '/api/detections/locate' || pathname === '/api/detections/others')) {
    if (!ctx.requireAuth(req, res)) return true;
    let body = '';
    req.on('data', c => { if (body.length < 4096) body += c; });
    req.on('end', () => {
      let file;
      try { file = JSON.parse(body || '{}').file; } catch { /* below */ }
      if (typeof file !== 'string' || !file) return json(400, { error: 'file required' });
      ctx.parseBirdnetConf().then(conf => (pathname.endsWith('/others') ? others.propose(ctx, file, conf) : calls.ask(ctx, file, conf))).then(r => json(200, r)).catch(fail);
    });
    return true;
  }
  return false;
}

module.exports = { handle };
