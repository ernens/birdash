'use strict';
/** Settings > Services: room taken by the recordings, and what may be deleted. */
const cleanup = require('../lib/cleanup');
const sizes = require('../lib/backup/sizes');
const images = require('../lib/spectro-images');
const clipSize = require('../lib/clip-size');

const monthOf = db => { try { return clipSize.month(db); } catch (e) { console.warn('[clip-size]', e.message); return null; } };

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function handle(req, res, pathname, ctx) {
  const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const answer = p => p.then(d => json(200, d), e => json(e instanceof SyntaxError ? 400 : 500, { error: e.message }));

  if (req.method === 'GET' && pathname === '/api/storage') {
    answer((async () => ({ disk: await cleanup.disk(ctx.SONGS_DIR), media: sizes.media(), backedUp: cleanup.backedUp(), images: images.status(), clips: monthOf(ctx.db), ...cleanup.status() }))());
    return true;
  }

  // What the settings on screen would delete, saved or not. Deletes nothing.
  if (req.method === 'POST' && pathname === '/api/storage/preview') {
    if (!ctx.requireAuth(req, res)) return true;
    answer(readJsonBody(req).then(b => cleanup.preview(ctx, cleanup.policy(b))));
    return true;
  }

  // Deletes for good, with the saved settings. The page asks first; `confirm`
  // keeps a stray call from doing it.
  if (req.method === 'POST' && pathname === '/api/storage/clean') {
    if (!ctx.requireAuth(req, res)) return true;
    readJsonBody(req).then(async b => {
      if (b.confirm !== true) return json(400, { error: 'confirm required' });
      if (cleanup.status().running) return json(409, { error: 'already running' });
      if (cleanup.policy(await ctx.parseBirdnetConf()).mode === 'keep') return json(409, { error: 'set to keep everything' });
      cleanup.clean(ctx).catch(e => console.error('[cleanup]', e.message));
      json(202, { started: true });
    }).catch(e => json(e instanceof SyntaxError ? 400 : 500, { error: e.message }));
    return true;
  }

  // The spectrogram pictures, for good. `confirm` as above.
  if (req.method === 'POST' && pathname === '/api/storage/images') {
    if (!ctx.requireAuth(req, res)) return true;
    readJsonBody(req).then(async b => {
      if (b.confirm !== true) return json(400, { error: 'confirm required' });
      if (images.status().running) return json(409, { error: 'already running' });
      if ((await ctx.parseBirdnetConf()).SPECTRO_IMAGES === '1') return json(409, { error: 'set to keep the pictures' });
      images.clean(ctx.SONGS_DIR, sizes.recount).catch(e => console.error('[images]', e.message));
      json(202, { started: true });
    }).catch(e => json(e instanceof SyntaxError ? 400 : 500, { error: e.message }));
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/storage/images/stop') {
    if (!ctx.requireAuth(req, res)) return true;
    json(200, { ok: images.stop() });
    return true;
  }
  return false;
}

module.exports = { handle };
