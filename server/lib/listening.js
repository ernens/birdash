'use strict';
/**
 * The listening journal: the hours the station really listened, and those the
 * rain or the wind covered.
 *
 * Three sources, the best one for each hour:
 *   listening_hours   seconds and levels, by the engine, since 1.141.0
 *   quality_events    recordings analysed per hour, before that
 *   detections        a call was heard, so the station was on, for how long is not known:
 *                     another program recorded, or the count was lost
 * An hour is said to be disturbed by the weather of that hour (weather_hourly,
 * a forecast model: the place, not the microphone). Nothing is corrected with
 * it: the counts of the other pages stay what they are.
 */
const { _addDays: addDays } = require('./trends');

const RAIN = 0.5, WIND = 20;                 // mm and km/h over the hour: a fifth fewer species or worse
const OFF = 900;                             // seconds: less than a quarter of an hour is not listening
const CODES = { on: 'o', rain: 'r', wind: 'w', both: 'b', off: '-', unknown: '?', none: ' ' };
const MIN_HOURS = 20;

const pad = n => String(n).padStart(2, '0');
const keyOf = (date, h) => `${date} ${pad(h)}`;
const before = k => (k.slice(11) === '00' ? keyOf(addDays(k.slice(0, 10), -1), 23) : keyOf(k.slice(0, 10), k.slice(11) - 1));
// The hour the clocks jump over in spring was never there to be listened to.
const skipped = (d, h) => h > 0 && h < 4 && new Date(`${d}T${pad(h)}:00:00`).getHours() !== h;
const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

/** 'YYYY-MM-DD HH' -> { s: seconds, noise, hum }. Several microphones: the one that listened most. */
function read(db, from, to, length) {
  const hours = new Map();
  if (hasTable(db, 'quality_events')) {
    for (const r of db.prepare('SELECT Date as d, Hour as h, files_processed as n FROM quality_events WHERE Date BETWEEN ? AND ?').all(from, to)) {
      hours.set(keyOf(r.d, r.h), { s: Math.min(3600, r.n * length), noise: null, hum: null });
    }
  }
  if (hasTable(db, 'listening_hours')) {
    const seen = new Set();
    for (const r of db.prepare('SELECT Date as d, Hour as h, seconds as s, files as n, noise_sum as a, hum_sum as b FROM listening_hours WHERE Date BETWEEN ? AND ? ORDER BY seconds DESC').all(from, to)) {
      const k = keyOf(r.d, r.h);
      if (seen.has(k)) continue;
      seen.add(k);
      // The hour the measure came in was counted both ways: the fuller one is right.
      const was = hours.get(k);
      hours.set(k, { s: Math.min(3600, Math.max(r.s, was ? was.s : 0)), noise: r.n ? r.a / r.n : null, hum: r.n ? r.b / r.n : null });
    }
  }
  return hours;
}

/** The hours with a detection. */
const heardIn = (db, from, to) => new Set(!hasTable(db, 'hourly_stats') ? [] : db.prepare('SELECT DISTINCT date as d, hour as h FROM hourly_stats WHERE date BETWEEN ? AND ?').all(from, to).map(r => keyOf(r.d, r.h)));

/** First hour counted, 'YYYY-MM-DD HH', or null. */
function sinceOf(db) {
  const first = t => (hasTable(db, t) ? db.prepare(`SELECT Date as d, Hour as h FROM ${t} ORDER BY Date, Hour LIMIT 1`).get() : null);
  const all = [first('quality_events'), first('listening_hours')].filter(Boolean).map(r => keyOf(r.d, r.h)).sort();
  return all[0] || null;
}

function weather(db, from, to) {
  try {
    return new Map(db.prepare('SELECT date as d, hour as h, wind_kmh as w, precip_mm as p FROM vdb.weather_hourly WHERE date BETWEEN ? AND ?').all(from, to).map(r => [keyOf(r.d, r.h), r]));
  } catch { return new Map(); }
}
/** 'rain', 'wind', 'both' or '' */
const cover = w => (w && w.p >= RAIN ? (w.w >= WIND ? 'both' : 'rain') : w && w.w >= WIND ? 'wind' : '');

/** What the hours of a period were. span: { since, now } as 'YYYY-MM-DD HH'; now is the hour under way, left out.
 * least: seconds that make an hour listened to; a recorder left elsewhere may be told to record a minute in ten. */
function period(db, from, to, { since, now, length, least = OFF }) {
  const hours = read(db, from, to, length), sky = weather(db, from, to), heard = heardIn(db, from, to), days = [];
  // Recordings are analysed and written with a delay: the hour just ended may not be there yet.
  const fresh = before(now), secondsOf = k => (hours.get(k) || { s: 0 }).s;
  const sum = { possible: 0, listened: 0, rain: 0, wind: 0, both: 0, off: 0, unknown: 0, weather: sky.size > 0 };
  for (let d = from; d <= to; d = addDays(d, 1)) {
    let line = '';
    for (let h = 0; h < 24; h++) {
      const k = keyOf(d, h), s = secondsOf(k);
      const c = !since || k < since || k >= now || skipped(d, h) || (k === fresh && s < least) ? 'none'
        : s >= least ? cover(sky.get(k)) || 'on' : heard.has(k) ? 'unknown' : 'off';
      line += CODES[c];
      if (c === 'on' || c === 'rain' || c === 'wind' || c === 'both') sum.listened += s;
    }
    // A detection in a run of hours without a count: the count was lost, not the
    // listening, and the silent hours of that run are not known either.
    line = line.replace(/[-?]+/g, run => (run.includes(CODES.unknown) ? CODES.unknown.repeat(run.length) : run));
    for (const k of ['rain', 'wind', 'both', 'off', 'unknown']) sum[k] += line.split(CODES[k]).length - 1;
    const off = line.split(CODES.off).length - 1, n = line.replace(/[ ?]/g, '').length;
    sum.possible += n;
    days.push({ date: d, h: line, off, n });
  }
  const unit = least === OFF ? 10 : 100;       // a recorder told to record a minute in ten: finer
  sum.listened = Math.round(sum.listened / 3600 * unit) / unit;
  sum.disturbed = sum.rain + sum.wind + sum.both;
  return { days, sum, hours };
}

/** Background and hum by day (by hour for a short period): the middle value. */
function levels(hours, by) {
  const groups = new Map();
  for (const [k, v] of hours) {
    if (v.noise === null) continue;
    const g = by === 'hour' ? k : k.slice(0, 10);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(v);
  }
  const mid = l => { const s = [...l].sort((a, b) => a - b), n = s.length; return Math.round((n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) * 10) / 10; };
  return [...groups].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([at, l]) => ({ at, noise: mid(l.map(x => x.noise)), hum: mid(l.map(x => x.hum)) }));
}

/** Hours without listening, joined: [{ from: 4, to: 7 }] is 4 h to 7 h. */
function gaps(line) {
  const out = [];
  for (const m of line.matchAll(/-+/g)) out.push({ from: m.index, to: m.index + m[0].length });
  return out;
}

/**
 * What a disturbed hour costs here: species heard, against the undisturbed
 * hours of the same month at the same hour of the day. { hours, from, ratio } or null.
 */
function cost(db, { since, now, length }) {
  const heard = new Map(db.prepare('SELECT date as d, hour as h, COUNT(*) as n FROM hourly_stats WHERE count_07 > 0 GROUP BY date, hour').all().map(r => [keyOf(r.d, r.h), r.n]));
  const recorded = new Set([...heard.keys()].map(k => k.slice(0, 10)));
  if (!recorded.size) return null;
  const all = [...recorded].sort(), hours = read(db, all[0], all[all.length - 1], length);
  let from = '9';
  const groups = new Map();
  for (const [k, w] of weather(db, all[0], all[all.length - 1])) {
    if (!recorded.has(k.slice(0, 10)) || k >= now) continue;
    if (since && k >= since && (hours.get(k) || { s: 0 }).s < OFF) continue;
    const g = k.slice(0, 7) + k.slice(10);
    if (!groups.has(g)) groups.set(g, { calm: [], bad: [] });
    groups.get(g)[cover(w) ? 'bad' : 'calm'].push(heard.get(k) || 0);
    if (cover(w) && k < from) from = k.slice(0, 10);
  }
  let o = 0, e = 0, n = 0;
  for (const { calm, bad } of groups.values()) {
    if (calm.length < 5) continue;
    const m = calm.reduce((a, b) => a + b, 0) / calm.length;
    for (const x of bad) { o += x; e += m; n++; }
  }
  return n >= MIN_HOURS && e > 0 ? { hours: n, from, ratio: Math.round(o / e * 100) / 100 } : null;
}

module.exports = { RAIN, WIND, OFF, CODES, sinceOf, read, period, levels, gaps, cost, cover, keyOf };
