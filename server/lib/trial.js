'use strict';
/**
 * A model on trial against the station (engine/trial.py, Models page).
 *
 * The engine notes what the third model hears (`trial_heard`) and which
 * recordings it had (`trial_files`). The comparison stays inside these
 * recordings: what the station heard in the others would count as missed.
 * Songs are compared, not rows, and rejected detections are left out.
 */
const SAME = 15;            // seconds: one song, as in lib/today.js
const at = (d, t) => Date.parse(`${d}T${t}Z`) / 1000;      // a local clock read as is: only differences are used

/** [[start, end]] in seconds, merged, oldest first. */
function covered(files) {
  const out = [];
  for (const [a, b] of files.map(f => { const s = at(f.Date, f.Time); return [s, s + f.Seconds]; }).sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

/** Is the moment inside one of the merged intervals? */
function inside(list, x) {
  let lo = 0, hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (x < list[mid][0]) hi = mid - 1; else if (x > list[mid][1]) lo = mid + 1; else return true;
  }
  return false;
}

/** x -> [start, end] of the recording it falls in, or null. */
function recordings(files) {
  const list = files.map(f => { const s = at(f.Date, f.Time); return [s, s + f.Seconds]; }).sort((a, b) => a[0] - b[0]);
  return x => {
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= x) lo = mid + 1; else hi = mid; }
    const r = list[lo - 1];
    return r && x <= r[1] ? r : null;
  };
}

/** The first index of a sorted list whose value reaches x. */
function from(list, x) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}
const any = (list, a, b) => { const i = from(list, a); return i < list.length && list[i] <= b; };

/**
 * Who heard what, one species at a time.
 *
 * A song is one row for a whole bout, dated from its best window, which is not
 * the same window for two models: the same bird would count as missed by both.
 * Two rows of a species are therefore one song when they are in the same
 * recording, or less than 15 s apart.
 *
 * files: trial_files; heard: trial_heard rows; station: { d, t, sci, com, file }
 * at the display threshold; pause: seconds during which the station keeps
 * silent on a species it has just written (0: never); conf: score from which
 * the model on trial is counted.
 *
 * -> [{ sci, com, both, trial: [row], station: [{ x, rows, score }], days, stationDays, songs }]
 *    score: the best the model on trial gave to that song, 0 under 0.5.
 */
function apart({ files, heard, station, pause = 0, conf = 0 }) {
  const spans = covered(files), recording = recordings(files), by = new Map(), out = [];
  const of = (sci, com) => { if (!by.has(sci)) by.set(sci, { sci, com, station: [], heard: [], days: new Set(), stationDays: new Set() }); return by.get(sci); };
  for (const r of station) {
    const x = at(r.d, r.t);
    if (!inside(spans, x)) continue;
    const s = of(r.sci, r.com); s.com = r.com; s.station.push({ x, r }); s.stationDays.add(r.d);
  }
  for (const r of heard) { const s = of(r.Sci_Name, r.Com_Name); s.heard.push({ x: at(r.Date, r.Time), r }); if (!(r.Confidence < conf)) s.days.add(r.Date); }
  const around = (x, before = SAME) => { const r = recording(x) || [x, x]; return [Math.min(x - before, r[0]), Math.max(x + SAME, r[1])]; };
  for (const s of by.values()) {
    s.station.sort((a, b) => a.x - b.x); s.heard.sort((a, b) => a.x - b.x);
    const raw = s.station.map(e => e.x), times = s.heard.map(e => e.x), songs = [], trial = [];
    let both = 0;
    for (const e of s.heard) {
      if (e.r.Confidence < conf) continue;
      if (any(raw, ...around(e.x, Math.max(SAME, pause)))) both++; else trial.push(e.r);
    }
    for (const e of s.station) {
      const last = songs[songs.length - 1];
      if (last && e.x - last.end <= SAME) { last.rows.push(e.r); last.end = e.x; } else songs.push({ x: e.x, end: e.x, rows: [e.r], score: 0 });
      const song = songs[songs.length - 1], [a, b] = around(e.x);
      for (let i = from(times, a); i < times.length && times[i] <= b; i++) song.score = Math.max(song.score, s.heard[i].r.Confidence || 0);
    }
    if (!songs.length && !both && !trial.length) continue;
    out.push({ sci: s.sci, com: s.com, both, trial, station: songs.filter(q => !q.score || q.score < conf), songs: songs.length, days: s.days.size, stationDays: s.stationDays.size });
  }
  out.hours = spans.reduce((n, [a, b]) => n + b - a, 0) / 3600;
  return out;
}

/** The figures of the Models page. */
function compare(x) {
  const total = { both: 0, trial: 0, station: 0 }, list = apart(x);
  const species = list.map(s => {
    const right = s.trial.filter(r => r.Verdict === 'right').length, wrong = s.trial.filter(r => r.Verdict === 'wrong').length;
    total.both += s.both; total.trial += s.trial.length; total.station += s.station.length;
    return { sci: s.sci, com: s.com, both: s.both, trial: s.trial.length, station: s.station.length, days: s.days, stationDays: s.stationDays, right, wrong,
      kind: !s.songs ? 'trial' : !s.both && !s.trial.length ? 'station' : 'both' };
  }).sort((a, b) => (b.both + b.trial + b.station) - (a.both + a.trial + a.station) || a.sci.localeCompare(b.sci));
  return { hours: list.hours, songs: total, species,
    right: species.reduce((n, s) => n + s.right, 0), wrong: species.reduce((n, s) => n + s.wrong, 0) };
}

/** The songs of one species that only the model on trial heard, surest first. */
const alone = x => apart(x).flatMap(s => s.trial).sort((a, b) => b.Confidence - a.Confidence);

module.exports = { SAME, at, covered, inside, apart, compare, alone };
