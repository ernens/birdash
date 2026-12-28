'use strict';
/**
 * Listening without knowing who heard (server/lib/trial-blind.js).
 *
 *   GET  /api/trial/blind?conf=          { least, result, round, last }
 *          round: the songs drawn and their answers, without the side
 *          last:  the round that is over, with the side of each song
 *   POST /api/trial/blind/draw { conf }  { round }: a new one, or the open one
 *   GET  /api/trial/blind/sound?id=      the clip, under an address that says nothing
 *   POST /api/trial/blind/answer { id, verdict: right | wrong | unsure | '', ref }
 *          ref: compared with a reference recording before the answer
 *
 * The answers stay in their own table of birdash.db, trial_blind. They
 * validate nothing: rejecting a detection would take it out of the
 * comparison, and the station would look better with every mistake found.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lib = require('../lib/trial-blind');
const { clipPath } = require('./audio/denoise');
const { localDateStr } = require('../lib/local-date');

const VERDICTS = ['right', 'wrong', 'unsure', ''];
const trialDir = songsDir => path.resolve(songsDir, '..', 'Trial');

function table(ctx, make) {
  const b = ctx.birdashDb;
  if (!b) return null;
  if (make) {
    b.exec(`CREATE TABLE IF NOT EXISTS trial_blind (
      id TEXT PRIMARY KEY, round INTEGER NOT NULL, rank INTEGER NOT NULL, model TEXT NOT NULL,
      date TEXT NOT NULL, time TEXT NOT NULL, sci_name TEXT NOT NULL, com_name TEXT NOT NULL,
      side TEXT NOT NULL, score REAL NOT NULL, clip TEXT NOT NULL, verdict TEXT NOT NULL DEFAULT '', answered_at INTEGER)`);
    if (!b.pragma('table_info(trial_blind)').some(c => c.name === 'ref')) b.exec('ALTER TABLE trial_blind ADD COLUMN ref INTEGER NOT NULL DEFAULT 0');
    return b;
  }
  return b.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'trial_blind'").get() ? b : null;
}

/** The station's own clip of a song the model on trial heard at the same moment. */
function stationClip(db, r) {
  const x = db.prepare(`SELECT File_Name FROM detections WHERE Date = ? AND Sci_Name = ? AND File_Name != '' AND Audio_Purged_At IS NULL
    AND ABS(strftime('%s', Date || ' ' || Time) - strftime('%s', ? || ' ' || ?)) <= 15 ORDER BY ABS(strftime('%s', Date || ' ' || Time) - strftime('%s', ? || ' ' || ?)) LIMIT 1`)
    .get(r.Date, r.Sci_Name, r.Date, r.Time, r.Date, r.Time);
  return x ? x.File_Name : null;
}

const NAME = /^[^/\\\0]+\.mp3$/;
/** 'Trial/<day>/<file>' or '<file>' of a detection -> its path, null when it is gone. */
function soundPath(songsDir, clip) {
  const m = /^Trial\/(\d{4}-\d{2}-\d{2})\/([^/\\\0]+\.mp3)$/.exec(clip || '');
  const p = m ? path.join(trialDir(songsDir), m[1], m[2]) : NAME.test(clip || '') ? clipPath(songsDir, clip) : null;
  try { return p && fs.statSync(p).size > 0 ? p : null; } catch { return null; }
}

/** The clip of a song, when it still exists. */
function clipOf(ctx, s) {
  const list = s.side === 'station' ? s.rows.filter(r => r.file && !r.purged).map(r => r.file) : [s.row.File_Name ? `Trial/${s.d}/${s.row.File_Name}` : stationClip(ctx.db, s.row)];
  return list.find(c => c && soundPath(ctx.SONGS_DIR, c)) || null;
}

const shown = r => ({ id: r.id, date: r.date, time: r.time, sci: r.sci_name, com: r.com_name, verdict: r.verdict });

function state(ctx, model, x) {
  // With a start date, only the songs recorded from that day count.
  const { since } = x, today = localDateStr(), waiting = !!since && since > today;
  const b = table(ctx), all = b ? b.prepare('SELECT * FROM trial_blind WHERE model = ? AND date >= ? ORDER BY round, rank').all(model, since || '0000') : [];
  const now = all.filter(r => r.round === all[all.length - 1].round), over = now.length > 0 && now.every(r => r.verdict);
  return { since, waiting, least: lib.LEAST, size: lib.ROUND, rounds: new Set(all.map(r => r.round)).size,
    // Not the round under way: a count that moves would tell the side of the song.
    result: lib.read(lib.disagreements(x, x.conf), over ? all : all.filter(r => r.round !== now[0].round), x.conf),
    refs: (over ? all : all.filter(r => r.round !== now[0].round)).filter(r => r.verdict && r.ref).length,
    round: over || !now.length ? null : now.map(shown),
    last: over ? now.map(r => ({ ...shown(r), side: r.side, score: r.score })) : null };
}

/** t: what trial.js shares: { send, fail, last, qs, rows }. */
function handle(req, res, pathname, ctx, t) {
  const act = pathname.slice('/api/trial/blind'.length);
  if (req.method === 'GET' && act === '') {
    (async () => { const model = t.last(); if (!model) return t.send(404, { error: 'no trial' }); t.send(200, state(ctx, model, await t.rows(model))); })().catch(t.fail);
    return true;
  }
  if (req.method === 'GET' && act === '/sound') {
    const b = table(ctx), r = b && b.prepare('SELECT clip FROM trial_blind WHERE id = ?').get(t.qs.get('id') || ''), file = r && soundPath(ctx.SONGS_DIR, r.clip);
    if (!file) { t.send(404, { error: 'gone' }); return true; }
    fs.readFile(file, (e, data) => {
      if (e) return t.fail(e);
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': data.length, 'Cache-Control': 'private, max-age=3600' }); res.end(data);
    });
    return true;
  }
  if (req.method === 'POST' && (act === '/draw' || act === '/answer')) {
    if (!ctx.requireAuth(req, res)) return true;
    let body = '';
    req.on('data', c => { if (body.length < 4096) body += c; });
    req.on('end', () => {
      (async () => {
        let q; try { q = JSON.parse(body || '{}'); } catch { return t.send(400, { error: 'JSON expected' }); }
        if (act === '/answer') {
          if (typeof q.id !== 'string' || !VERDICTS.includes(q.verdict)) return t.send(400, { error: 'id and verdict required' });
          const b = table(ctx) && table(ctx, true), n = b ? b.prepare('UPDATE trial_blind SET verdict = ?, answered_at = ?, ref = ? WHERE id = ?').run(q.verdict, Date.now(), q.ref ? 1 : 0, q.id).changes : 0;
          return t.send(n ? 200 : 404, n ? { ok: true } : { error: 'not found' });
        }
        const model = t.last();
        if (!model) return t.send(404, { error: 'no trial' });
        const b = table(ctx, true);
        if (!b) return t.send(503, { error: 'birdash.db unavailable' });
        t.qs.set('conf', String(q.conf || ''));
        const x = await t.rows(model), old = state(ctx, model, x);
        if (old.round || old.waiting) return t.send(200, old);
        const taken = b.prepare('SELECT side, sci_name AS sci, date AS d, time AS t FROM trial_blind WHERE model = ?').all(model);
        const list = lib.draw(lib.disagreements(x, x.conf), taken, s => clipOf(ctx, s));
        const round = (b.prepare('SELECT MAX(round) FROM trial_blind').pluck().get() || 0) + 1;
        const add = b.prepare('INSERT INTO trial_blind (id, round, rank, model, date, time, sci_name, com_name, side, score, clip) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
        b.transaction(() => list.forEach((s, i) => add.run(crypto.randomBytes(9).toString('hex'), round, i, model, s.d, s.t, s.sci, s.com, s.side, s.score, s.clip)))();
        t.send(200, state(ctx, model, x));
      })().catch(t.fail);
    });
    return true;
  }
  t.send(404, { error: 'not found' });
  return true;
}

module.exports = { handle, stationClip, soundPath };
