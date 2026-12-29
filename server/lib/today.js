'use strict';
/**
 * One day of the station, species by species (Today page).
 *
 * What is counted is a moment, not a stored row: when BirdNET and Perch hear
 * the same bird at the same time, that is one song. Detections rejected by
 * hand stay in the list of moments, to be undone, and are counted nowhere.
 */
const { trustOf } = require('./biodiversity');
const { DETECTORS, family } = require('./detectors');

const SAME = 15;      // seconds: two detectors, one song
const BACK = 30;      // recorded days without the species before it is "back"
const secs = t => { const [h, m, s] = t.split(':'); return h * 3600 + m * 60 + (+s || 0); };

/** 'YYYY-MM-DD' that exists in the calendar. */
function realDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return false;
  const x = new Date(d + 'T12:00:00Z');   // 30 February becomes 2 March
  return !isNaN(x) && x.getUTCDate() === +d.slice(8);
}

/** Rows of one species ({ t, m, k, f, gone, st }), oldest first -> moments. */
function moments(rows) {
  const out = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && secs(r.t) - secs(last.time) <= SAME && !last.rows.some(x => family(x.model) === family(r.m)) && (last.status === 'rejected') === (r.st === 'rejected')) {
      last.rows.push({ time: r.t, model: r.m, conf: r.k, file: r.gone ? null : r.f });
      last.status = last.status || r.st || '';
    } else out.push({ time: r.t, status: r.st || '', ...(r.h ? { heard: r.h } : {}), rows: [{ time: r.t, model: r.m, conf: r.k, file: r.gone ? null : r.f }] });
  }
  return out;
}

/**
 * A moment shown at the threshold can have a weaker half, heard by the other
 * detector: an answer goes to it too. rows: all of the species' day;
 * → moment -> its own rows and the weak ones of the same song.
 */
function wholeSong(rows, conf) {
  const by = new Map(), key = r => r.time + '|' + r.model;
  for (const m of moments(rows)) for (const r of m.rows) by.set(key(r), m);
  return m => {
    const out = [...m.rows];
    for (const r of m.rows) for (const x of (by.get(key(r)) || m).rows) if (x.conf < conf && !out.some(o => key(o) === key(x))) out.push(x);
    return out;
  };
}

/** The moment to open first: confirmed, then heard by both, then the surest. */
function bestOf(list) {
  const rank = m => [m.rows.some(r => r.file) ? 1 : 0, m.status === 'confirmed' ? 1 : 0, m.rows.length, Math.max(...m.rows.map(r => r.conf))];
  let best = null, b = null;
  for (const m of list) {
    if (m.status === 'rejected') continue;
    const r = rank(m), i = best ? r.findIndex((x, k) => x !== b[k]) : 0;
    if (!best || (i >= 0 && r[i] > b[i])) { best = m; b = r; }
  }
  return best;
}

/**
 * rows: the day's detections { s, c, t, m, k, f, gone, st }, oldest first;
 * checks: sci -> listens; rare: Set of sci; flagged: Map sci -> number;
 * before(sci): { last, away } its last day before this one and the recorded
 * days since, or null for a first time.
 */
function build(rows, { checks, rare, flagged, before }) {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.s)) by.set(r.s, []); by.get(r.s).push(r); }
  const species = [];
  for (const [sci, list] of by) {
    const all = moments(list), kept = all.filter(m => m.status !== 'rejected');
    if (!kept.length) continue;
    const hours = Array(24).fill(0);
    for (const m of kept) hours[+m.time.slice(0, 2)]++;
    const b = before(sci), best = bestOf(kept);
    species.push({
      sci, com: list[list.length - 1].c, n: kept.length, first: kept[0].time, last: kept[kept.length - 1].time, hours,
      by: Object.fromEntries(DETECTORS.map(d => [d, kept.filter(m => m.rows.some(r => family(r.model) === d)).length]).filter(([, n]) => n)), together: kept.filter(m => m.rows.length > 1).length,
      conf: Math.max(...best.rows.map(r => r.conf)), best: best.time, trust: trustOf(checks.get(sci)),
      fresh: !b, back: b && b.away >= BACK ? b.last : null, rare: rare.has(sci), review: flagged.get(sci) || 0,
    });
  }
  return species.sort((a, b) => b.n - a.n || a.sci.localeCompare(b.sci));
}

module.exports = { SAME, BACK, realDate, moments, wholeSong, bestOf, build };
