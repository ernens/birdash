'use strict';
/**
 * What the station can say of a period to somebody who was not there
 * (report.html): the species, when it listened, how, and what it cannot tell.
 *
 * A score is not a proof (Wood and Kahl 2024, Journal of Ornithology 165, 777-782):
 * the species come in three ranks and are never added up.
 *   confirmed  a person recognised it in at least one song of the period, that
 *              song alone (share.js: one click about several songs says nothing)
 *   reported   the detectors name it, nobody confirmed it
 *   left       named, and not kept, for one reason: `refused` (three songs
 *              listened to one by one, all rejected), `season` (never heard but
 *              out of its season here), `brief` (a day or two; not in less than a week)
 * « Out of season » is the rule of the page Share (migration.js, oddWeek): a
 * species that is not in the calendar of the migrations is never said to be.
 */
const { batches, oddities } = require('./share');
const { oddWeek, weekOf } = require('./migration');
const { UNKNOWN } = require('./other-birds');
const { family } = require('./detectors');
const { measures } = require('./listens');
const listening = require('./listening');
const { _addDays: addDays } = require('./trends');

const MOST_DAYS = 366, REFUSED = 3, BRIEF = 2, CLIPS = 3;
const BY_DAY = 31, BY_WEEK = 92;        // days of a period drawn day by day, week by week; months above
const GAP = 2;                          // days in a row without a detection: told

const lengthOf = (from, to) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 864e5) + 1;

/** The columns of the figures: [{ from, to }], by day, week or calendar month. */
function columns(from, to) {
  const n = lengthOf(from, to), by = n <= BY_DAY ? 'day' : n <= BY_WEEK ? 'week' : 'month', out = [];
  for (let d = from; d <= to;) {
    const end = by === 'day' ? d : by === 'week' ? addDays(d, 6) : addDays(addDays(d.slice(0, 7) + '-28', 4).slice(0, 7) + '-01', -1);
    out.push({ from: d, to: end < to ? end : to });
    d = addDays(end, 1);
  }
  return { by, list: out };
}

/** What people answered about the songs of the period, one by one: yes, sci -> Set of days; no, sci -> Set of songs;
 * unheard, how many yes were given without the station knowing that the sound was played. */
function answersOf(db, from, to) {
  const all = db.prepare("SELECT date, time, sci_name as sci, status, updated_at as at, heard FROM vdb.validations WHERE status IN ('confirmed', 'rejected')").all(), lot = batches(all);
  const played = db.prepare("SELECT 1 FROM vdb.answers WHERE date = ? AND time = ? AND sci_name = ? AND status = 'confirmed' AND played = 1 LIMIT 1").pluck();
  let unheard = 0;
  const yes = new Map(), no = new Map(), add = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  for (const a of all) {
    if (a.date < from || a.date > to || lot.has(a.at)) continue;
    if (a.status === 'confirmed') { add(yes, a.sci, a.date); if (!played.get(a.date, a.time, a.sci)) unheard++; }
    else { add(no, a.sci, a.date + a.time); if (a.heard && a.heard !== UNKNOWN) add(yes, a.heard, a.date); }
  }
  return { yes, no, unheard };
}

/** Hours of each column: total, listened, disturbed, unknown (it was on, for how long is not known). */
function effort(db, cols, span, recorded) {
  const day0 = span.since ? span.since.slice(0, 10) : '9999', today = span.now.slice(0, 10);
  const out = cols.map(({ from, to }) => {
    const s = listening.period(db, from, to, span).sum;
    let hours = 0, unknown = s.unknown;
    for (let d = from; d <= to; d = addDays(d, 1)) { hours += d === today ? +span.now.slice(11) : 24; if (d < day0 && recorded.has(d)) unknown += 24; }
    return { from, to, hours, listened: s.listened, disturbed: s.disturbed, off: s.off, unknown, days: [...recorded].filter(d => d >= from && d <= to).length };
  });
  const sum = k => Math.round(out.reduce((a, x) => a + x[k], 0) * 10) / 10;
  return { list: out, sum: Object.fromEntries(['hours', 'listened', 'disturbed', 'off', 'unknown'].map(k => [k, sum(k)])) };
}

/** Runs of days without a detection, told when they are two or more. */
function gaps(from, to, recorded) {
  const out = [];
  let run = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (recorded.has(d)) { run = null; continue; }
    if (!run) out.push(run = { from: d, to: d, days: 0 });
    run.to = d; run.days++;
  }
  return out.filter(x => x.days >= GAP);
}

/** The clearest clips of a species nobody confirmed: other days, in its season, not answered yet. */
function clips(db, { from, to, conf, wanted, odd }) {
  const met = new Set(db.prepare('SELECT date, time, sci_name as s FROM vdb.validations WHERE date BETWEEN ? AND ?').all(from, to).map(a => `${a.date}|${a.time}|${a.s}`)), out = new Map(), day = new Map();
  for (const r of db.prepare(`SELECT Date as date, Time as time, Sci_Name as sci, Confidence as conf, File_Name as file FROM active_detections
      WHERE Date BETWEEN ? AND ? AND Confidence >= ? AND File_Name <> '' AND Audio_Purged_At IS NULL`).iterate(from, to, conf)) {
    if (!wanted.has(r.sci)) continue;
    const k = r.sci + '|' + r.date, b = day.get(k);
    if ((b && b.conf >= r.conf) || met.has(`${r.date}|${r.time}|${r.sci}`) || odd(r.sci, r.date, r.time)) continue;
    day.set(k, r);
  }
  for (const r of [...day.values()].sort((a, b) => b.conf - a.conf)) { const l = out.get(r.sci) || []; if (l.length < CLIPS) out.set(r.sci, [...l, { date: r.date, time: r.time, conf: r.conf, file: r.file }]); }
  return out;
}

/**
 * span: { since, now, length } (routes/listening.js); rules, lat, lon,
 * calendar: as in share.js. from and to are inside what the station recorded.
 */
function build(db, { from, to, conf, span, since, ...place }) {
  const { by, list: cols } = columns(from, to), days = lengthOf(from, to), odd = oddities(place), moves = place.calendar && place.calendar.model ? place.calendar.species : {};
  const recorded = new Set(db.prepare('SELECT DISTINCT Date FROM detections WHERE Date BETWEEN ? AND ?').pluck().all(from, to));
  const at = new Map(); cols.forEach((c, i) => { for (let d = c.from; d <= c.to; d = addDays(d, 1)) at.set(d, i); });
  const said = answersOf(db, from, to), measured = measures(db, conf, since && since > from ? since : from, to);

  const species = new Map();
  const of = (sci, com) => { if (!species.has(sci)) species.set(sci, { sci, com, n: 0, days: 0, hours: 0, best: 0, both: 0, odd: 0, cols: Array(cols.length).fill(0) }); return species.get(sci); };
  for (const r of db.prepare(`SELECT Date as d, Sci_Name as s, MAX(Com_Name) as c, COUNT(*) as n, COUNT(DISTINCT SUBSTR(Time, 1, 2)) as h, MAX(Confidence) as k
      FROM active_detections WHERE Date BETWEEN ? AND ? AND Confidence >= ? GROUP BY Date, Sci_Name`).iterate(from, to, conf)) {
    const x = of(r.s, r.c);
    x.n += r.n; x.days++; x.hours += r.h; x.best = Math.max(x.best, r.k); x.cols[at.get(r.d)]++;
    if (moves[r.s] && oddWeek(moves[r.s], weekOf(r.d))) x.odd++;
  }
  // Two detectors that agree within the hour: a clue, not a proof.
  const detectors = db.prepare('SELECT Model as model, MIN(Date) as a, MAX(Date) as b FROM detections WHERE Date BETWEEN ? AND ? GROUP BY Model').all(from, to);
  const kinds = new Map();
  for (const d of detectors) { const k = family(d.model), x = kinds.get(k); kinds.set(k, { det: k, from: x && x.from < d.a ? x.from : d.a, to: x && x.to > d.b ? x.to : d.b }); }
  if (kinds.size > 1) {
    const hour = new Map();
    for (const r of db.prepare('SELECT DISTINCT Sci_Name as s, Date || SUBSTR(Time, 1, 2) as h, Model as m FROM active_detections WHERE Date BETWEEN ? AND ? AND Confidence >= ?').iterate(from, to, conf)) {
      const k = r.s + r.h, f = family(r.m), was = hour.get(k);
      if (was === undefined) hour.set(k, f); else if (was && was !== f) { hour.set(k, null); species.get(r.s).both++; }
    }
  }
  // Recognised by ear under another name: the detectors may never have proposed it.
  for (const s of said.yes.keys()) of(s, '');

  const confirmed = [], reported = [], left = [], brief = days >= 28 ? BRIEF : days >= 7 ? 1 : 0;      // in a few days, one day is no passage
  for (const x of species.values()) {
    const yes = said.yes.get(x.sci), no = (said.no.get(x.sci) || new Set()).size, m = measured.get(x.sci);
    const row = { ...x, refused: no, ...(m && m.n ? { heard: { ok: m.ok, n: m.n, lo: m.lo, hi: m.hi } } : {}) };
    if (yes) { confirmed.push({ ...row, said: yes.size }); continue; }
    const why = no >= REFUSED ? 'refused' : x.odd && x.odd === x.days ? 'season' : x.days <= brief ? 'brief' : '';
    (why ? left : reported).push(why ? { ...row, why } : row);
  }
  const most = (a, b) => b.days - a.days || b.hours - a.hours || (a.sci < b.sci ? -1 : 1);
  for (const l of [confirmed, reported, left]) l.sort(most);

  const wanted = new Map([...reported, ...left.filter(x => x.why === 'brief')].map(x => [x.sci, x])), sound = clips(db, { from, to, conf, wanted, odd });
  const sums = { n: 0, confirmed: 0 };
  for (const x of species.values()) sums.n += x.n;
  for (const x of confirmed) sums.confirmed += x.n;
  const when = [...measured.values()].filter(m => m.n);
  const out = (t, w) => db.prepare(`SELECT COUNT(*) FROM temp.${t} a CROSS JOIN detections d ON d.rowid = a.id WHERE d.Date BETWEEN ? AND ? AND d.Confidence >= ?${w || ''}`).pluck().get(from, to, conf);
  const aside = out('aside_rows');
  // Detections another device sent: another microphone, perhaps another spot.
  const from2 = db.prepare("SELECT 1 FROM pragma_table_info('detections') WHERE name = 'Source'").get()
    ? db.prepare("SELECT Source AS name, COUNT(*) AS n, MIN(Date) AS 'from', MAX(Date) AS 'to' FROM active_detections WHERE Date BETWEEN ? AND ? AND Confidence >= ? AND Source <> '' GROUP BY Source ORDER BY MIN(Date)").all(from, to, conf) : [];
  return {
    from, to, days, conf, by, brief, recorded: recorded.size, gaps: gaps(from, to, recorded), season: Object.keys(moves).length > 0,
    effort: { since: span.since, ...effort(db, cols, span, recorded) },
    detectors: [...kinds.values()].sort((a, b) => (a.from < b.from ? -1 : 1)), sums: { ...sums, aside, rejected: out('rejected_rows') - aside },
    devices: from2,
    listens: when.length ? { n: when.reduce((a, m) => a + m.n, 0), from: when.map(m => m.from).sort()[0], to: when.map(m => m.to).sort().pop() } : null,
    // Confirmed before the station noted whether the sound had been played.
    unheard: said.unheard,
    confirmed, reported, left,
    // Those two detectors agree on first, then the most often heard: they bring the most to the report.
    hear: [...wanted.values()].filter(x => sound.has(x.sci)).sort((a, b) => b.both - a.both || most(a, b)).map(x => ({ sci: x.sci, com: x.com, days: x.days, clips: sound.get(x.sci) })),
  };
}

module.exports = { MOST_DAYS, REFUSED, columns, gaps, build, lengthOf };
