'use strict';
/**
 * The figures of each day, kept in memory.
 *
 * Statistics, Seasons, Biodiversity, Quality, the weather… start from the same
 * kind of reading: so many detections per day and species, over the whole
 * history. It takes one to two seconds on a station with 490 000 detections, and
 * a day that is over no longer changes, except for an answer. So each day is
 * read once: an answer makes its day to be read again (forget(), called with the
 * cache of the queries), and today is read by whoever asks.
 *
 * Nothing says so when a program beside Birdash writes or deletes. So
 * before each use: rows added since (their days are read again), and a total that
 * does not add up (everything is). Two small queries, and only when the file
 * changed. Every night or so, warm() reads it all again, in case.
 */
const MOST = 2;                    // thresholds kept for each kind of figure
const FEW = 4;                     // days of a month read one by one; above, in one read
const AGE = 20 * 60 * 60 * 1000;

const STORES = 4;                  // databases

const _kept = new Map();           // db -> { version, top, n, dates:Set, kinds: Map kind -> Map conf -> Map day -> { at, rows } }
const _words = new Map();          // one copy of each name, not one per row
const word = w => { if (typeof w !== 'string') return w; const k = _words.get(w); if (k !== undefined) return k; if (_words.size > 20000) _words.clear(); _words.set(w, w); return w; };

/** [from, to] spans to read for these days: a whole month, or a few days alone. */
function spans(days) {
  const months = new Map(), out = [];
  for (const d of days) { const k = d.slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(d); }
  for (const l of months.values()) if (l.length > FEW) out.push([l[0], l[l.length - 1]]); else for (const d of l) out.push([d, d]);
  return out;
}

const drop = (k, day) => { for (const m of k.kinds.values()) for (const days of m.values()) days.delete(day); };

/** What is known of this database, set right with what was written since. */
function state(db) {
  let k = _kept.get(db);
  // Written by another connection, or by this one.
  const version = db.pragma('data_version', { simple: true }) + ':' + db.prepare('SELECT total_changes()').pluck().get();
  if (k && k.version === version) return k;
  const n = db.prepare('SELECT COUNT(*) FROM detections').pluck().get();
  if (k) {
    const added = db.prepare('SELECT Date AS d, COUNT(*) AS n, MAX(rowid) AS top FROM detections WHERE rowid > ? GROUP BY Date').all(k.top);
    if (k.n + added.reduce((s, x) => s + x.n, 0) === n) {
      for (const x of added) { drop(k, x.d); k.dates.add(x.d); k.top = Math.max(k.top, x.top); }
      k.n = n; k.version = version;
      return k;
    }
  }
  k = { version, n, top: db.prepare('SELECT MAX(rowid) FROM detections').pluck().get() || 0, kinds: new Map(),
    dates: new Set(db.prepare('SELECT DISTINCT Date FROM detections').pluck().all()) };
  if (!_kept.has(db) && _kept.size >= STORES) _kept.delete(_kept.keys().next().value);
  _kept.set(db, k);
  return k;
}

function store(k, kind, conf) {
  if (!k.kinds.has(kind)) k.kinds.set(kind, new Map());
  const m = k.kinds.get(kind);
  if (!m.has(conf)) { if (m.size >= MOST) m.delete(m.keys().next().value); m.set(conf, new Map()); }
  return m.get(conf);
}

function fill(db, days, here, from, to, { sql, row }, conf) {
  const at = Date.now(), by = new Map(here.map(d => [d, []]));
  for (const values of db.prepare(sql).raw().iterate(conf, from, to)) {
    const l = by.get(values[0]);
    if (l) l.push(row(values.map(word)));
  }
  for (const [d, rows] of by) days.set(d, { at, rows });
}

/**
 * The rows of every day before `today`, oldest first. what: { kind, sql, row }.
 * sql takes three values (the threshold, the first and the last day) and gives the
 * day first; row() makes one object of the columns: four times less memory
 * than those of SQLite, and read faster.
 */
function past(db, what, conf, today) {
  const k = state(db), days = store(k, what.kind, conf), dates = [...k.dates].filter(d => d < today).sort();
  const missing = dates.filter(d => !days.has(d));
  for (const [a, b] of spans(missing)) fill(db, days, missing.filter(d => d >= a && d <= b), a, b, what, conf);
  const out = [];
  for (const d of dates) for (const r of days.get(d).rows) out.push(r);
  return out;
}
/** Those of today, never kept. */
const now = (db, { sql, row }, conf, today) => db.prepare(sql).raw().all(conf, today, today).map(row);

/** The same reading ahead of need, a month at a time with a rest between: the station keeps its turn. */
async function warm(db, what, conf, today, rest = 60) {
  const first = state(db), dates = [...first.dates].filter(d => d < today).sort();
  for (const m of new Set(dates.map(d => d.slice(0, 7)))) {
    const days = store(state(db), what.kind, conf), old = dates.filter(d => d.startsWith(m) && !(days.has(d) && Date.now() - days.get(d).at < AGE));
    if (!old.length) continue;
    fill(db, days, old, old[0], old[old.length - 1], what, conf);
    await new Promise(r => setTimeout(r, rest));
  }
}

/** Something changed. dets: [{ date }], the songs concerned; nothing when it can be anywhere. */
function forget(dets) {
  if (!dets) { _kept.clear(); return; }
  for (const k of _kept.values()) for (const d of dets) drop(k, d.date);
}

module.exports = { past, now, warm, forget, spans };
