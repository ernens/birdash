'use strict';
/**
 * How far the detections can be trusted, from what was listened to.
 *
 * The only direct measure is a random draw of detections that someone
 * listened to (validations noted 'calibration'): the ordinary review only
 * opens what looks suspicious. A draw is read by cell (detector × confidence
 * slice) and each cell weighs what the station keeps today, so a draw with
 * as many BirdNET as Perch clips still tells about the whole.
 *
 * Every share comes with its 95 % interval (Wilson, on the effective number
 * of listens), because 7 right out of 10 is not 70 %.
 */
const SLICES = [[0, 0.6], [0.6, 0.7], [0.7, 0.85], [0.85, 1.01]];
const { DETECTORS } = require('./detectors');
const THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9];
const DRAW = 64;                // clips in a draw
const PER_CELL = 5;             // at least, in each cell; the rest goes where the station keeps most
const ROUND_GAP = 14 * 86400;   // a new round after 14 days without listening
const ROUND_MIN = 20;           // fewer listens than this: not a measure yet
const FEW = 20;                 // effective listens under which a share says little
const SURE = 1.96;

const sliceOf = k => { for (let i = SLICES.length - 1; i > 0; i--) if (k >= SLICES[i][0]) return i; return 0; };
const cellOf = (det, k) => det + ':' + sliceOf(k);
const CELLS = DETECTORS.flatMap(d => SLICES.map((_, i) => d + ':' + i));
const r1 = x => Math.round(x * 1000) / 10;

/** Share and 95 % interval, in %, for k right out of n (n may be effective). */
function wilson(p, n) {
  if (!(n > 0)) return null;
  const z = SURE, d = 1 + z * z / n, m = (p + z * z / (2 * n)) / d;
  const h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return { p: r1(p), lo: r1(Math.max(0, m - h)), hi: r1(Math.min(1, m + h)) };
}

/** Groups the listens into rounds, latest first. listens: { k, det, ok, date, at } */
function rounds(listens) {
  const list = [...listens].sort((a, b) => a.at - b.at), out = [];
  for (const x of list) {
    const last = out[out.length - 1];
    if (last && x.at - last[last.length - 1].at < ROUND_GAP) last.push(x); else out.push([x]);
  }
  return out.reverse();
}

/** Each listen weighs what its cell holds today over the listens of the cell. */
function weigh(list, counts) {
  const n = new Map();
  for (const x of list) { const c = cellOf(x.det, x.k); n.set(c, (n.get(c) || 0) + 1); }
  return list.map(x => { const c = cellOf(x.det, x.k); return { ...x, w: (counts.get(c) || 0) / n.get(c) }; }).filter(x => x.w > 0);
}

/**
 * Share right of weighted listens. The margin is that of a stratified draw:
 * a cell that is nearly always right needs few listens to be known. It is
 * turned into the number of plain listens that would give the same margin.
 * cell: how the listens are grouped, when not by detector and confidence.
 */
function share(list, cell = x => cellOf(x.det, x.k)) {
  const cells = new Map();
  for (const x of list) {
    const k = cell(x), c = cells.get(k) || { w: 0, n: 0, ok: 0 };
    c.w += x.w; c.n++; if (x.ok) c.ok++;
    cells.set(k, c);
  }
  const W = [...cells.values()].reduce((s, c) => s + c.w, 0);
  if (!W) return null;
  let p = 0, q = 0, v = 0;
  for (const c of cells.values()) {
    const w = c.w / W, soft = (c.ok + 1) / (c.n + 2);   // 5 right out of 5 is not certainty
    p += w * c.ok / c.n; q += w * soft; v += w * w * soft * (1 - soft) / c.n;
  }
  const eff = Math.min(list.length, q * (1 - q) / v);
  return { ...wilson(p, eff), n: list.length, few: eff < FEW };
}

/** One round read: cells, what a threshold keeps and loses, per detector. */
function measure(list, counts) {
  const cells = CELLS.map(c => {
    const [det, i] = c.split(':'), l = list.filter(x => cellOf(x.det, x.k) === c), ok = l.filter(x => x.ok).length;
    return { det, slice: +i, from: SLICES[i][0], to: Math.min(1, SLICES[i][1]), n: l.length, ok, held: counts.get(c) || 0, ...(l.length ? wilson(ok / l.length, l.length) : {}) };
  });
  const w = weigh(list, counts), out = {};
  for (const who of ['both', ...DETECTORS]) {
    const mine = who === 'both' ? w : w.filter(x => x.det === who);
    const held = cells.filter(c => who === 'both' || c.det === who);
    const total = held.reduce((s, c) => s + c.held, 0), covered = held.filter(c => c.n).reduce((s, c) => s + c.held, 0);
    const all = mine.reduce((s, x) => s + x.w, 0), right = mine.reduce((s, x) => s + (x.ok ? x.w : 0), 0);
    out[who] = {
      covered: total ? r1(covered / total) : 0,
      thresholds: THRESHOLDS.map(th => {
        const k = mine.filter(x => x.k >= th), s = share(k);
        return s && { th, ...s, kept: r1(k.reduce((a, x) => a + x.w, 0) / all), rightKept: right ? r1(k.reduce((a, x) => a + (x.ok ? x.w : 0), 0) / right) : null };
      }).filter(Boolean),
    };
  }
  return { cells, by: out };
}

/** The share right from the station's threshold up, for the headline. */
function atThreshold(list, counts, th) {
  const w = weigh(list, counts), pick = d => share(w.filter(x => x.k >= th && (!d || x.det === d)));
  return { both: pick(), ...Object.fromEntries(DETECTORS.map(d => [d, pick(d)])) };
}

/** How many clips each cell still needs in the round under way: a few
 *  everywhere, the others in proportion to what the station keeps. Only the
 *  detectors it has: no clip can be drawn for another. */
function quotas(list, counts) {
  const mine = DETECTORS.filter(d => SLICES.some((_, i) => counts.get(d + ':' + i))), cells = mine.length ? CELLS.filter(c => mine.includes(c.split(':')[0])) : CELLS;
  const total = cells.reduce((s, c) => s + (counts.get(c) || 0), 0), rest = DRAW - PER_CELL * cells.length;
  const want = cells.map(c => ({ c, x: total ? (counts.get(c) || 0) / total * rest : rest / cells.length }));
  const n = new Map(want.map(({ c, x }) => [c, PER_CELL + Math.floor(x)]));
  let left = DRAW - [...n.values()].reduce((a, b) => a + b, 0);
  for (const { c } of want.sort((a, b) => (b.x % 1) - (a.x % 1))) if (left-- > 0) n.set(c, n.get(c) + 1);
  for (const x of list) { const c = cellOf(x.det, x.k); if (n.has(c)) n.set(c, Math.max(0, n.get(c) - 1)); }
  return n;
}

/**
 * Species the listens speak against, and the ones nobody ever listened to,
 * by detections kept in the period. The ordinary review opens suspicious
 * detections, so it rejects even the Blackbird: with 5 random listens they
 * alone decide (fewer than 7 in 10 right); without them, only a species
 * rejected at least 3 times and never once confirmed is doubted.
 * checks: sci -> { confirmed, rejected, randomRight, randomWrong }
 */
const RANDOM_MIN = 5, REJECTED_MIN = 3, MANY = 20;
function toReview(species, checks) {
  const doubted = [], never = [];
  for (const s of species) {
    const c = checks.get(s.sci) || { confirmed: 0, rejected: 0, randomRight: 0, randomWrong: 0 };
    const heard = c.confirmed + c.rejected, random = c.randomRight + c.randomWrong, x = { ...s, checks: c };
    if (random >= RANDOM_MIN ? c.randomRight / random < 0.7 : !c.confirmed && c.rejected >= REJECTED_MIN) {
      // What weighs most first: the detections probably wrong.
      const right = random >= RANDOM_MIN ? c.randomRight / random : 1 / (heard + 2);
      doubted.push({ ...x, wrong: Math.round(s.n * (1 - right)) });
    } else if (!heard && s.n >= MANY) never.push(x);
  }
  const by = (a, b) => b.n - a.n || a.sci.localeCompare(b.sci);
  return { doubted: doubted.sort((a, b) => b.wrong - a.wrong || by(a, b)), never: never.sort(by) };
}

/** Days, or weeks from 100 days on, with what was kept and recorded. */
function buckets(from, to, days, files, expected, addDays) {
  const len = Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000) + 1;
  const step = len <= 100 ? 1 : 7, out = [];
  let b = null;
  for (let d = from, i = 0; d <= to; d = addDays(d, 1), i++) {
    if (i % step === 0) { b = { from: d, to: d, days: 0, ...Object.fromEntries(DETECTORS.map(k => [k, 0])), files: null, wanted: 0 }; out.push(b); }
    b.to = d;
    const x = days.get(d);
    if (x) { b.days++; for (const k of DETECTORS) b[k] += x[k] || 0; }
    // A day with detections and no count: the counter was not running.
    if (files.first && d >= files.first && d < files.today && (files.by.has(d) || !x)) { b.files = (b.files || 0) + (files.by.get(d) || 0); b.wanted += expected; }
  }
  return { step, list: out.map(({ wanted, files: f, ...x }) => ({ ...x, recorded: wanted && f !== null ? Math.min(100, r1(f / wanted)) : null })) };
}

module.exports = { SLICES, DETECTORS, CELLS, THRESHOLDS, DRAW, PER_CELL, ROUND_MIN, ROUND_GAP, sliceOf, cellOf, wilson, rounds, weigh, share, measure, atThreshold, quotas, toReview, buckets };
