'use strict';
/**
 * Purge page: the only way out for a detection (server/lib/purge.js).
 *
 *   GET  /api/purge/stats     the quick choices with their numbers, the batches
 *                             in the trash, the days whose totals wait, what
 *                             was deleted for good (lib/deletions.js)
 *   GET  /api/purge/species   every species, for the search
 *   GET  /api/purge/list      one page of a filter
 *   GET  /api/purge/summary   what a filter would move: species, days, size, and
 *                             what is protected
 *   GET  /api/purge/file      sound or picture of a trashed row
 *   POST /api/purge/trash     { items: [{ id, key }] } or { filter, expect },
 *                             force: also the protected ones
 *   POST /api/purge/restore   { ids } or { batch }
 *   POST /api/purge/delete    { confirm: 'DELETE', ids | batch | all: true }
 *   POST /api/purge/stop      stops the one under way
 *
 * With `Accept: text/event-stream` a POST streams { progress, total }, then the
 * answer, the only event with `done` (how many rows). One at a time; it goes on
 * when the page is closed.
 */
const fs = require('fs');
const lib = require('../lib/purge');
const resultCache = require('../lib/result-cache');
const { refreshDaysLater, pendingDays } = require('./detections');
const { displayConfidence } = require('../lib/config');
const { openStream } = require('../lib/event-stream');
const tasks = require('../lib/tasks');
const deletions = require('../lib/deletions');
const { whoIs, mayName } = require('../lib/auth');

const FILTER_KEYS = ['view', 'status', 'sci', 'from', 'to', 'min', 'max', 'det', 'nosound', 'batch'];
let _job = null;   // { stop }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function stats(db) {
  const hit = resultCache.get('purge:stats');
  if (hit) return hit;
  const one = (s, ...p) => db.prepare(s).pluck().get(...p), th = displayConfidence();
  const judged = where => one(`SELECT COUNT(*) FROM vdb.validations v CROSS JOIN detections d ON v.date = d.Date AND v.time = d.Time AND v.sci_name = d.Sci_Name WHERE ${where}`);
  const out = {
    threshold: th, retentionDays: lib.RETENTION_DAYS(), total: one('SELECT COUNT(*) FROM detections'),
    rejected: judged("v.status = 'rejected'"), below: one('SELECT COUNT(*) FROM detections WHERE Confidence < ?', th),
    nosound: one(`SELECT COUNT(*) FROM detections d WHERE ${lib.NO_NAME}`), held: judged(lib.PROTECTED), trash: 0, batches: [],
  };
  try {
    out.trash = one('SELECT COUNT(*) FROM detections_trashed');
    out.batches = db.prepare(`SELECT trashed_at as at, COUNT(*) as n, COUNT(DISTINCT Sci_Name) as species, MIN(Sci_Name) as sci, MIN(Com_Name) as com, MIN(Date) as "from", MAX(Date) as "to"
      FROM detections_trashed GROUP BY trashed_at ORDER BY trashed_at DESC LIMIT 50`).all();
  } catch (e) { if (!/no such table/i.test(e.message)) throw e; }   // created 5 s after the first start
  resultCache.set('purge:stats', out, 60 * 1000);
  return out;
}

function handle(req, res, pathname, ctx) {
  if (!pathname.startsWith('/api/purge/')) return false;
  const { requireAuth, db, dbWrite, SONGS_DIR } = ctx;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const fail = e => { console.error('[purge]', e.message); if (!res.headersSent) send(500, { error: e.message }); else res.end(); };
  const what = pathname.slice('/api/purge/'.length);

  if (req.method === 'GET') {
    const qs = new URL(req.url, 'http://x').searchParams;
    if (what === 'stats') { try { send(200, { ...stats(db), deleted: deletions.list(ctx.birdashDb).map(d => (mayName(req) ? d : { ...d, who: '' })), pending: pendingDays(), busy: !!_job }); } catch (e) { fail(e); } return true; }
    if (what === 'species') {
      try {
        let out = resultCache.get('purge:species');
        if (!out) {
          out = db.prepare('SELECT Sci_Name as sci, MAX(Com_Name) as com, COUNT(*) as n FROM detections GROUP BY Sci_Name ORDER BY n DESC').all();
          resultCache.set('purge:species', out, 5 * 60 * 1000);
        }
        send(200, { species: out });
      } catch (e) { fail(e); }
      return true;
    }
    if (what === 'list') {
      const limit = Math.min(200, Math.max(1, parseInt(qs.get('limit') || '50', 10) || 50)), offset = Math.max(0, parseInt(qs.get('offset') || '0', 10) || 0);
      lib.list(db, lib.readFilter(qs), SONGS_DIR, limit, offset).then(r => send(200, { ...r, limit, offset }), fail);
      return true;
    }
    if (what === 'summary') {
      const f = lib.readFilter(qs);
      if (f.empty) { send(400, { error: 'a filter is required' }); return true; }
      lib.summary(db, f, SONGS_DIR).then(r => send(200, r), fail);
      return true;
    }
    if (what === 'file') {
      // Caddy serves the live clips; it does not know the trash.
      const id = parseInt(qs.get('id'), 10), png = qs.get('type') === 'png';
      const row = Number.isInteger(id) ? db.prepare('SELECT File_Name FROM detections_trashed WHERE id = ?').get(id) : null;
      const p = row && lib.pathsOf(row.File_Name, SONGS_DIR);
      if (!p) { send(404, { error: 'not in the trash' }); return true; }
      const file = p.trash + (png ? '.png' : '');
      fs.promises.stat(file).then(s => {
        res.writeHead(200, { 'Content-Type': png ? 'image/png' : 'audio/mpeg', 'Content-Length': s.size, 'Cache-Control': 'private, max-age=300' });
        fs.createReadStream(file).pipe(res);
      }, () => send(404, { error: 'no file' }));
      return true;
    }
    return false;
  }

  if (req.method !== 'POST' || !['trash', 'restore', 'delete', 'stop'].includes(what)) return false;
  if (!requireAuth(req, res)) return true;
  if (what === 'stop') { if (_job) _job.stop = true; send(200, { ok: true, running: !!_job }); return true; }

  const stream = (req.headers.accept || '').includes('text/event-stream');
  readBody(req).then(async body => {
    if (_job) return send(409, { error: 'busy' });
    const job = _job = { stop: false };
    let task = null;
    try {
      const numbers = l => (Array.isArray(l) ? l.filter(Number.isInteger) : []);
      let items;
      if (what === 'trash') {
        if (body.filter) {
          const f = lib.readFilter(Object.fromEntries(FILTER_KEYS.map(k => [k, body.filter[k]])));
          if (f.empty || f.view !== 'active') return send(400, { error: 'a filter is required' });
          const rows = await lib.all(db, f, SONGS_DIR), go = body.force ? rows : rows.filter(r => !lib.isProtected(r));
          // What was announced, or nothing: detections keep coming in.
          if (go.length !== body.expect) return send(409, { error: 'changed', n: go.length });
          items = go.map(r => ({ id: r.id, key: lib.keyOf(r) }));
        } else items = (Array.isArray(body.items) ? body.items : []).filter(x => x && Number.isInteger(x.id) && typeof x.key === 'string');
        if (!items.length) return send(400, { error: 'items [{ id, key }] or a filter required' });
      } else {
        if (what === 'delete' && body.confirm !== 'DELETE') return send(400, { error: "confirm must equal 'DELETE'" });
        items = Number.isInteger(body.batch) ? dbWrite.prepare('SELECT id FROM detections_trashed WHERE trashed_at = ?').pluck().all(body.batch)
          : what === 'delete' && body.all === true ? dbWrite.prepare('SELECT id FROM detections_trashed').pluck().all() : numbers(body.ids);
        if (!items.length) return send(404, { error: 'nothing to do' });
      }

      if (stream) openStream(res);
      const say = o => { if (stream && !res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(o)}\n\n`); };
      let told = 0;
      task = tasks.begin(what, { total: items.length });
      say({ progress: 0, total: items.length });
      const opts = {
        force: body.force === true, who: whoIs(req),
        tick: n => { task.progress(n); const now = Date.now(); if (now - told > 120 || n === items.length) { told = now; say({ progress: n, total: items.length }); } return !job.stop; },
        // The numbers of the rejected rows are read again: a restored one has a
        // new number, and a freed number may serve again.
        step: () => { if (ctx.refreshRejected) ctx.refreshRejected(); },
      };
      const out = await (what === 'trash' ? lib.trash(ctx, items, opts) : what === 'restore' ? lib.restore(ctx, items, opts) : lib.destroy(ctx, items, opts));
      require('./data').clearQueryCache();
      if (out.days) refreshDaysLater([...out.days], dbWrite);
      const { days, failed, ...rest } = out;
      task.end(job.stop ? 'stopped' : failed.length ? 'partial' : 'ok');
      const answer = { ok: true, ...rest, asked: items.length, failed: failed.length, why: failed.slice(0, 5), days: days ? days.size : 0 };
      console.log('[purge]', { trash: 'trash', restore: 'restore', delete: 'delete' }[what], ':', out.done, 'done,', failed.length, 'failed');
      if (stream) { say(answer); res.end(); } else send(200, answer);
    } finally { _job = null; if (task) task.end('failed'); }   // already ended when all went well
  }).catch(e => {
    console.error('[purge]', e.message);
    if (!res.headersSent) send(e instanceof SyntaxError ? 400 : 500, { error: e.message });
    else if (!res.writableEnded) { res.write(`data: ${JSON.stringify({ done: 0, error: e.message })}\n\n`); res.end(); }
  });
  return true;
}

/** Daily: what outlived the retention goes, with the empty folders. */
const runRetention = ctx => lib.expire(ctx).then(r => { if (r.done) console.log(`[purge] retention: ${r.done} rows, ${r.files} files`); return { purged: r.done, removed: r.files }; });

module.exports = { handle, runRetention };
