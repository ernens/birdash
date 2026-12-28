'use strict';
/**
 * The model on trial (server/lib/trial.js, engine/trial.py).
 *
 *   GET  /api/trial?conf=          { on, model, engine, ... } and, once it has
 *                                  heard something, what it brings
 *   GET  /api/trial/songs?sci=&conf=   songs only it heard, surest first
 *   POST /api/trial/judge { date, time, sci, verdict: right | wrong | '' }
 *        Kept with the trial: it validates no detection of the station.
 *   /api/trial/blind...            songs drawn on both sides (trial-blind.js)
 */
const lib = require('../lib/trial');
const engineStatus = require('../lib/engine-status');
const resultCache = require('../lib/result-cache');
const { confParam } = require('../lib/config');
const blind = require('./trial-blind');
const { sinceOf } = require('../lib/listens');
const { localDateStr, localDateOffset } = require('../lib/local-date');

let judged = 0;            // an answer makes the result kept in memory old
const DAYS = 60, SONGS = 40, TTL = 60 * 1000;
const hasTable = db => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'trial_heard'").get();
const pauseOf = c => (c.NOISY_THROTTLE_ENABLED === '1' ? parseInt(c.THROTTLE_COOLDOWN_SECONDS, 10) || 300 : 0);
const scoreOf = (v, c) => { const n = parseFloat(v || c.BIRDNET3_CONFIDENCE); return n >= 0.5 && n < 1 ? n : 0.65; };

/** The rows a comparison needs, of the last model on trial. sci: one species. */
function rowsOf(db, model, conf, shown, since, sci) {
  // From the start date on, once it has come (server/lib/listens.js).
  const ago = localDateOffset(-DAYS), from = since && since > ago && since <= localDateStr() ? since : ago, only = sci ? 'AND Sci_Name = ?' : '', more = sci ? [sci] : [];
  return {
    files: db.prepare('SELECT Date, Time, Seconds FROM trial_files WHERE Model = ? AND Date >= ?').all(model, from),
    heard: db.prepare(`SELECT Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Verdict FROM trial_heard WHERE Model = ? AND Date >= ? AND Confidence >= ? ${only}`).all(model, from, conf, ...more),
    station: db.prepare(`SELECT Date AS d, Time AS t, Sci_Name AS sci, Com_Name AS com, File_Name AS file, Audio_Purged_At AS purged FROM active_detections WHERE Date >= ? AND Confidence >= ? ${only}`).all(from, shown, ...more),
  };
}

/** A song also written by the station, under the display threshold, has the
 *  station's clip and not one of its own. */
function soundOf(db, r) {
  if (r.File_Name) return { file: r.File_Name };
  const f = blind.stationClip(db, r);
  return { file: f, own: !!f };
}

function handle(req, res, pathname, ctx) {
  if (!pathname.startsWith('/api/trial')) return false;
  const { db, dbWrite, parseBirdnetConf } = ctx, qs = new URL(req.url, 'http://x').searchParams;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }); res.end(JSON.stringify(body)); };
  const fail = e => { console.error('[trial]', e.message); send(500, { error: 'failed' }); };
  const last = () => hasTable(db) && db.prepare('SELECT Model FROM trial_files ORDER BY Date DESC, Time DESC LIMIT 1').pluck().get();

  if (pathname.startsWith('/api/trial/blind')) return blind.handle(req, res, pathname, ctx, { send, fail, last, qs,
    // Every score is asked: a song drawn at 65 % also tells about 50 %.
    rows: async model => { const cfg = await parseBirdnetConf(); return { ...rowsOf(db, model, 0.5, confParam(null), sinceOf(cfg)), pause: pauseOf(cfg), conf: scoreOf(qs.get('conf'), cfg), since: sinceOf(cfg) }; } });
  if (req.method === 'GET' && pathname === '/api/trial') {
    (async () => {
      const cfg = await parseBirdnetConf(), st = await engineStatus.read(), conf = scoreOf(qs.get('conf'), cfg), shown = confParam(null);
      const out = { on: !!cfg.TRIAL_MODEL, model: cfg.TRIAL_MODEL || null, conf, shown, engine: (st.running && st.trial) || null };
      const model = last(), since = sinceOf(cfg);
      if (!model) return send(200, out);
      const key = 'trial:' + JSON.stringify([model, conf, shown, judged, since]);
      let c = resultCache.get(key);
      if (!c) {
        const rows = rowsOf(db, model, conf, shown, since);
        c = { heardBy: model, from: rows.files.reduce((m, f) => (m && m < f.Date ? m : f.Date), ''), to: rows.files.reduce((m, f) => (m > f.Date ? m : f.Date), ''),
          days: new Set(rows.files.map(f => f.Date)).size, recordings: rows.files.length, ...lib.compare({ ...rows, pause: pauseOf(cfg) }) };
        resultCache.set(key, c, TTL);
      }
      send(200, { ...out, result: c });
    })().catch(fail);
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/trial/songs') {
    (async () => {
      const cfg = await parseBirdnetConf(), sci = qs.get('sci') || '', model = last();
      if (!model || !sci) return send(400, { error: 'sci required' });
      const list = lib.alone({ ...rowsOf(db, model, scoreOf(qs.get('conf'), cfg), confParam(null), sinceOf(cfg), sci), pause: pauseOf(cfg) });
      send(200, { total: list.length, songs: list.slice(0, SONGS).map(r => ({ date: r.Date, time: r.Time, sci: r.Sci_Name, com: r.Com_Name, conf: r.Confidence, ...soundOf(db, r), verdict: r.Verdict || '' })) });
    })().catch(fail);
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/trial/judge') {
    if (!ctx.requireAuth(req, res)) return true;
    let body = '';
    req.on('data', c => { if (body.length < 4096) body += c; });
    req.on('end', () => {
      try {
        const { date, time, sci, verdict } = JSON.parse(body || '{}');
        if (![date, time, sci].every(x => typeof x === 'string' && x) || !['right', 'wrong', ''].includes(verdict)) return send(400, { error: 'date, time, sci and verdict required' });
        const n = hasTable(db) ? dbWrite.prepare('UPDATE trial_heard SET Verdict = ? WHERE Date = ? AND Time = ? AND Sci_Name = ?').run(verdict, date, time, sci).changes : 0;
        judged++;
        send(n ? 200 : 404, n ? { ok: true } : { error: 'not found' });
      } catch (e) { fail(e); }
    });
    return true;
  }
  return false;
}

module.exports = { handle };
