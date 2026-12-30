'use strict';
/**
 * Live processing page (server/lib/live-engine.js).
 *
 *   GET /api/live/engine          server-sent events: `all` with the last hour
 *                                 of recordings, then `recording` for each step
 *                                 of one, and `health` every 10 s. Each carries
 *                                 the clock of the station, the figures of the
 *                                 day and the state of the analysis.
 *   GET /api/live/last?n=&conf=   the latest moments kept, newest first, with
 *                                 their clips and what the listen said
 *   GET /api/live/day?conf=       the day in songs, for the wall screens
 */
const live = require('../lib/live-engine');
const { openStream } = require('../lib/event-stream');
const { moments } = require('../lib/today');
const { confParam } = require('../lib/config');
const { NOT_ASIDE } = require('../lib/set-aside');
const { localDateStr, localTimeStr } = require('../lib/local-date');

const LAST = `SELECT d.Date as d, d.Sci_Name as s, d.Com_Name as c, d.Time as t, d.Model as m, d.Confidence as k, d.File_Name as f, d.Audio_Purged_At as gone, v.status as st
  FROM detections d LEFT JOIN vdb.validations v ON v.date = CAST(d.Date AS TEXT) AND v.time = CAST(d.Time AS TEXT) AND v.sci_name = d.Sci_Name
  WHERE d.Confidence >= ? AND ${NOT_ASIDE} ORDER BY d.Date DESC, d.Time DESC LIMIT ?`;

function last(db, conf, n) {
  const by = new Map();
  for (const r of db.prepare(LAST).all(conf, n * 6).reverse()) { const k = r.d + '|' + r.s; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return [...by.values()].flatMap(rows => moments(rows).map(m => ({ date: rows[0].d, sci: rows[0].s, com: rows[rows.length - 1].c, ...m })))
    .sort((a, b) => (a.date + a.time < b.date + b.time ? 1 : -1)).slice(0, n);
}

const DAY = `SELECT d.Date as d, d.Sci_Name as s, d.Com_Name as c, d.Time as t, d.Model as m, d.Confidence as k, d.File_Name as f, d.Audio_Purged_At as gone, v.status as st
  FROM detections d LEFT JOIN vdb.validations v ON v.date = CAST(d.Date AS TEXT) AND v.time = CAST(d.Time AS TEXT) AND v.sci_name = d.Sci_Name
  WHERE d.Date = ? AND d.Confidence >= ? AND ${NOT_ASIDE} ORDER BY d.Time`;

/** The day in songs, as Today counts them: { songs, lastHour, species: [{ sci, com, n, last }] }, the latest species first. */
function day(db, conf, now = new Date()) {
  const songsOf = date => {
    const by = new Map();
    for (const r of db.prepare(DAY).all(date, conf)) { if (!by.has(r.s)) by.set(r.s, []); by.get(r.s).push(r); }
    return [...by.values()].map(rows => ({ sci: rows[0].s, com: rows[rows.length - 1].c, list: moments(rows).filter(m => m.status !== 'rejected') })).filter(x => x.list.length);
  };
  const hourAgo = new Date(now.getTime() - 3600 * 1000), today = localDateStr(now), from = localDateStr(hourAgo), at = localTimeStr(hourAgo);
  const list = songsOf(today), since = l => l.reduce((n, x) => n + x.list.filter(m => m.time >= at).length, 0);
  return {
    date: today, songs: list.reduce((n, x) => n + x.list.length, 0),
    // Just after midnight, the last hour started the day before.
    lastHour: from === today ? since(list) : list.reduce((n, x) => n + x.list.length, 0) + since(songsOf(from)),
    species: list.map(x => ({ sci: x.sci, com: x.com, n: x.list.length, last: x.list[x.list.length - 1].time })).sort((a, b) => b.last.localeCompare(a.last) || a.sci.localeCompare(b.sci)),
  };
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || !pathname.startsWith('/api/live/')) return false;
  if (pathname === '/api/live/engine') {
    openStream(res);
    res.write(':\n\n');
    req.on('close', live.subscribe(ctx.parseBirdnetConf, s => res.write(`data: ${s}\n\n`)));
    return true;
  }
  if (pathname === '/api/live/day') {
    const conf = confParam(new URL(req.url, 'http://x').searchParams.get('conf'));
    try { const out = day(ctx.db, conf); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); }
    catch (e) { console.error('[live]', e.message); res.statusCode = 500; res.end(JSON.stringify({ error: 'live failed' })); }
    return true;
  }
  if (pathname === '/api/live/last') {
    const qs = new URL(req.url, 'http://x').searchParams, n = Math.min(20, Math.max(1, parseInt(qs.get('n') || '6', 10) || 6));
    try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ moments: last(ctx.db, confParam(qs.get('conf')), n) })); }
    catch (e) { console.error('[live]', e.message); res.statusCode = 500; res.end(JSON.stringify({ error: 'live failed' })); }
    return true;
  }
  return false;
}

module.exports = { handle, last, day };
