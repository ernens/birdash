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

/** Sorted times of one species -> one time per song. */
const songsOf = times => times.filter((x, i) => i === 0 || x - times[i - 1] > SAME);

/**
 * files: trial_files; heard: trial_heard rows at the wanted score;
 * station: { d, t, sci, com } at the display threshold; pause: seconds during
 * which the station keeps silent on a species it has just written (0: never).
 */
function compare({ files, heard, station, pause = 0 }) {
  const spans = covered(files), by = new Map();
  const of = (sci, com) => { if (!by.has(sci)) by.set(sci, { sci, com, station: [], trial: [], days: new Set(), stationDays: new Set() }); return by.get(sci); };
  for (const r of station) {
    const x = at(r.d, r.t);
    if (!inside(spans, x)) continue;
    const s = of(r.sci, r.com); s.com = r.com; s.station.push(x); s.stationDays.add(r.d);
  }
  for (const r of heard) { const s = of(r.Sci_Name, r.Com_Name); s.trial.push({ x: at(r.Date, r.Time), r }); s.days.add(r.Date); }
  const total = { both: 0, trial: 0, station: 0 }, species = [];
  for (const s of by.values()) {
    const raw = s.station.sort((a, b) => a - b), mine = songsOf(raw), alone = [];
    let both = 0;
    s.trial.sort((a, b) => a.x - b.x);
    for (const e of s.trial) {
      if (raw.some(x => e.x - x >= -SAME && e.x - x <= Math.max(SAME, pause))) both++; else alone.push(e.r);
    }
    const times = s.trial.map(e => e.x);
    const missed = mine.filter(x => !times.some(y => Math.abs(y - x) <= SAME)).length;
    const right = alone.filter(r => r.Verdict === 'right').length, wrong = alone.filter(r => r.Verdict === 'wrong').length;
    total.both += both; total.trial += alone.length; total.station += missed;
    species.push({ sci: s.sci, com: s.com, both, trial: alone.length, station: missed, days: s.days.size, stationDays: s.stationDays.size, right, wrong,
      kind: !mine.length ? 'trial' : !s.trial.length ? 'station' : 'both' });
  }
  species.sort((a, b) => (b.both + b.trial + b.station) - (a.both + a.trial + a.station) || a.sci.localeCompare(b.sci));
  return { hours: spans.reduce((n, [a, b]) => n + b - a, 0) / 3600, songs: total, species,
    right: species.reduce((n, s) => n + s.right, 0), wrong: species.reduce((n, s) => n + s.wrong, 0) };
}

/** The songs of one species that only the model on trial heard, surest first. */
function alone({ heard, station, pause = 0 }) {
  const raw = station.map(r => at(r.d, r.t));
  return heard.filter(r => { const x = at(r.Date, r.Time); return !raw.some(y => x - y >= -SAME && x - y <= Math.max(SAME, pause)); })
    .sort((a, b) => b.Confidence - a.Confidence);
}

module.exports = { covered, inside, compare, alone };
