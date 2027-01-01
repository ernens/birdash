'use strict';
/**
 * The songs to check, kept day by day.
 *
 * Everything that decides whether a song is asked (the rules of flagging.js, the
 * grouping of review-queue.js) stays inside one day. So the list of a
 * period is the lists of its days, and an answer makes one day to read again, not
 * the whole history: on a station with 490 000 detections, 3.4 s became 0.05 s
 * after each answer given on the sheet.
 *
 * A day is read again when something changed it (forget(), called with the
 * cache of the queries), after a minute for the last two, where the
 * station still writes, and after half an hour for the others.
 */
const { flagDetections } = require('./flagging');
const reviewQueue = require('./review-queue');
const { localDateOffset } = require('./local-date');

const LIVE_MS = 60 * 1000, PAST_MS = 30 * 60 * 1000, COUNT_MS = 5 * 60 * 1000;
const FEW = 4;               // days of a month read one by one; above, in one read

const MOST = 4;              // databases: the station, and the places looked at last

const _stores = new Map();
let _turn = 0;
/** The last two sets of rules, or of choices, of one database. */
function store(db, kind, key) {
  let s = _stores.get(db);
  if (!s && _stores.size >= MOST) _stores.delete(_stores.keys().next().value);
  if (!s) _stores.set(db, s = { flagged: new Map(), songs: new Map(), counts: new Map() });
  const m = s[kind];
  if (!m.has(key)) { if (m.size > 1) m.delete(m.keys().next().value); m.set(key, new Map()); }
  return m.get(key);
}

const fresh = (e, day, live) => !!e && Date.now() - e.at < (day >= live ? LIVE_MS : PAST_MS);

/** [from, to] spans to read for the days that are missing: a whole month, or a few days alone. */
function spans(days) {
  const months = new Map(), out = [];
  for (const d of days) { const k = d.slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(d); }
  for (const l of months.values()) if (l.length > FEW) out.push([l[0], l[l.length - 1]]); else for (const d of l) out.push([d, d]);
  return out;
}

const breathe = () => new Promise(r => setImmediate(r));
const byDay = (list, of) => { const m = new Map(); for (const x of list) { const d = of(x); if (!m.has(d)) m.set(d, []); m.get(d).push(x); } return m; };

/**
 * rulesKey, songsKey: what the answer depends on beside the days; o: { rules, lat,
 * lon, calendar, conf, quiet }. → { open, below }, newest first.
 */
async function read(db, { dateFrom, dateTo, rulesKey, songsKey, ...o }) {
  const live = localDateOffset(-1), flagged = store(db, 'flagged', rulesKey), songs = store(db, 'songs', rulesKey + songsKey);
  const days = db.prepare('SELECT DISTINCT Date FROM detections WHERE Date BETWEEN ? AND ? ORDER BY Date').pluck().all(dateFrom, dateTo);
  const got = new Map();       // what this answer is made of, even when a day is forgotten meanwhile
  for (const d of days) if (fresh(songs.get(d), d, live)) got.set(d, songs.get(d));
  for (const [a, b] of spans(days.filter(d => !got.has(d)))) {
    const turn = _turn, at = Date.now(), here = days.filter(d => d >= a && d <= b);
    if (!here.every(d => fresh(flagged.get(d), d, live))) {
      const l = byDay(flagDetections(db, o.rules, { dateFrom: a, dateTo: b, lat: o.lat, lon: o.lon, calendar: o.calendar }), x => x.date);
      for (const d of here) flagged.set(d, { at, list: l.get(d) || [] });
    }
    const { open, below } = await reviewQueue.songs(db, here.flatMap(d => flagged.get(d).list), { conf: o.conf, quiet: o.quiet });
    const op = byDay(open, x => x.date), be = byDay(below, x => x.date);
    for (const d of here) {
      const e = { at, open: op.get(d) || [], below: be.get(d) || [] };
      got.set(d, e);
      if (turn === _turn) songs.set(d, e);     // an answer came while it was read: read again next time
    }
    await breathe();
  }
  const out = { open: [], below: [] };
  for (let i = days.length - 1; i >= 0; i--) { const e = got.get(days[i]); out.open.push(...e.open); out.below.push(...e.below); }
  return out;
}

/** The number of songs nobody judged, by species (review-queue.js, unjudged). After an answer, its species alone is counted again. */
async function unjudgedCounts(db, { dateFrom, dateTo, conf, status }) {
  const m = store(db, 'counts', [dateFrom, dateTo, conf, status].join('|'));
  let c = m.get('all');
  if (!c || Date.now() - c.at > COUNT_MS) {
    const turn = _turn;
    c = { at: Date.now(), by: new Map(), again: new Set() };
    for (const x of await reviewQueue.unjudged(db, { dateFrom, dateTo, conf, status })) c.by.set(x.sci_name, x);
    if (turn === _turn) m.set('all', c);
  }
  for (const sci of [...c.again]) {
    c.again.delete(sci);
    const l = await reviewQueue.unjudged(db, { dateFrom, dateTo, conf, status, sci });
    if (l.length) c.by.set(sci, { sci_name: sci, com_name: (c.by.get(sci) || l[0]).com_name, count: l.length }); else c.by.delete(sci);
  }
  return [...c.by.values()].sort((a, b) => b.count - a.count || a.sci_name.localeCompare(b.sci_name));
}

/** Something changed. dets: [{ date, sci_name }], the songs concerned; nothing when it can be anywhere. */
function forget(dets) {
  _turn++;
  if (!dets) { _stores.clear(); return; }
  for (const x of _stores.values()) {
    for (const m of [...x.flagged.values(), ...x.songs.values()]) for (const d of dets) m.delete(d.date);
    for (const m of x.counts.values()) { const c = m.get('all'); if (c) for (const d of dets) c.again.add(d.sci_name); }
  }
}

module.exports = { read, unjudgedCounts, forget, spans };
