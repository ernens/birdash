'use strict';
/**
 * Two species heard at the same moment: how often, against chance.
 *
 * When a detector gives one song two names, the two species turn up within a
 * few seconds of each other. So do two birds that live side by side, by
 * chance or because they travel together (tits in winter). What can be
 * measured is whether it happens more than chance: the observed count is set
 * against the same detections looked up at the same time of day 1, 2 and 3
 * days before and after. More than chance is a reason to listen, never a
 * proof of confusion.
 *
 * Times are plain local seconds: arrays sorted ascending (`secs`).
 */
const WINDOW = 5;                       // seconds
const SHIFTS = [-3, -2, -1, 1, 2, 3];   // days
const DAY = 86400;
const FEW = 20;                         // fewer detections than this: nothing to say
const MIN_OBS = 5, MIN_DAYS = 3, MIN_RATIO = 2;
const MOMENT_GAP = 600;                 // one moment to listen to per 10 minutes

const dayCache = new Map();
/** 'YYYY-MM-DD', 'HH:MM:SS' → seconds, without time zone. */
function secs(date, time) {
  let d = dayCache.get(date);
  if (d === undefined) {
    d = Date.parse(date + 'T00:00:00Z') / 1000;
    if (dayCache.size > 5000) dayCache.clear();
    dayCache.set(date, d);
  }
  return d + (+time.slice(0, 2)) * 3600 + (+time.slice(3, 5)) * 60 + (+time.slice(6, 8) || 0);
}

/** For each time of A (shifted), is there a time of B within the window? */
function near(A, B, shift, visit) {
  let j = 0;
  for (let i = 0; i < A.length; i++) {
    const x = A[i] + shift;
    while (j < B.length && B[j] < x - WINDOW) j++;
    visit(i, j < B.length && B[j] <= x + WINDOW, j);
  }
}

/**
 * @param {number[]} A,B   sorted times of the two species
 * @param {Set}  recorded  day numbers (secs / 86400) the station recorded
 * Measured on the rarer of the two.
 */
function together(A, B, recorded) {
  const swap = A.length > B.length;
  const [R, C] = swap ? [B, A] : [A, B];
  const days = new Set();
  let observed = 0, sameSecond = 0;
  near(R, C, 0, (i, hit, j) => {
    if (!hit) return;
    observed++; days.add(Math.floor(R[i] / DAY));
    // The very same second: the same few seconds of sound got both names.
    while (j < C.length && C[j] < R[i]) j++;
    if (C[j] === R[i]) sameSecond++;
  });
  // By chance: each detection looked up on the neighbouring days recorded.
  const hits = new Float64Array(R.length), seen = new Float64Array(R.length);
  for (const k of SHIFTS) {
    near(R, C, k * DAY, (i, hit) => {
      if (!recorded.has(Math.floor(R[i] / DAY) + k)) return;
      seen[i]++; if (hit) hits[i]++;
    });
  }
  let expected = 0;
  for (let i = 0; i < R.length; i++) if (seen[i]) expected += hits[i] / seen[i];
  const n = R.length;
  const out = {
    rarer: swap ? 'b' : 'a', n, other: C.length, observed, sameSecond, days: days.size,
    expected: Math.round(expected * 10) / 10,
    share: n ? Math.round(observed / n * 1000) / 10 : 0,
    ratio: Math.round(observed / Math.max(expected, 0.5) * 10) / 10,
  };
  out.verdict = n < FEW ? 'few'
    : observed < MIN_OBS || days.size < MIN_DAYS ? 'rarely'
      : out.ratio >= MIN_RATIO ? 'more' : 'chance';
  return out;
}

/** Moments to listen to: a detection of each species within the window, one
 *  per 10 minutes, the surest first. Rows: { T, d, t, k, m, f }. */
function moments(a, b, limit = 12) {
  const all = [];
  let j = 0;
  for (const x of a) {
    while (j < b.length && b[j].T < x.T - WINDOW) j++;
    for (let l = j; l < b.length && b[l].T <= x.T + WINDOW; l++) all.push({ a: x, b: b[l], s: Math.min(x.k, b[l].k) });
  }
  all.sort((p, q) => q.s - p.s || q.a.T - p.a.T);
  const kept = [];
  for (const m of all) {
    if (kept.length >= limit) break;
    if (kept.some(o => Math.abs(o.a.T - m.a.T) < MOMENT_GAP)) continue;
    kept.push(m);
  }
  return kept.sort((p, q) => q.a.T - p.a.T).map(m => ({ gap: m.b.T - m.a.T, a: m.a, b: m.b }));
}

/** Share of the days the species is heard on when it is heard in each hour. */
function hours(rows) {
  const byHour = Array.from({ length: 24 }, () => new Set());
  const days = new Set();
  for (const r of rows) { byHour[+r.t.slice(0, 2)].add(r.d); days.add(r.d); }
  return { days: days.size, share: byHour.map(s => (days.size ? Math.round(s.size / days.size * 1000) / 10 : 0)) };
}

/** Confidence by detector, ten steps of 5 % from 50 %, in % of its detections. */
function confidence(rows, family) {
  const out = {};
  for (const r of rows) {
    const f = family(r.m);
    const h = out[f] || (out[f] = { n: 0, bins: Array(10).fill(0) });
    h.n++; h.bins[Math.max(0, Math.min(9, Math.floor((r.k - 0.5) / 0.05 + 1e-9)))]++;
  }
  for (const h of Object.values(out)) h.bins = h.bins.map(n => Math.round(n / h.n * 1000) / 10);
  return out;
}

/** Counts, over a time-sorted stream, every pair met within the window. */
function pairCounter() {
  const pairs = new Map(), tail = [];
  return {
    add(T, s) {
      while (tail.length && tail[0].T < T - WINDOW) tail.shift();
      const seen = new Set();
      for (const o of tail) {
        if (o.s === s || seen.has(o.s)) continue;
        seen.add(o.s);
        const k = o.s < s ? o.s + '|' + s : s + '|' + o.s;
        pairs.set(k, (pairs.get(k) || 0) + 1);
      }
      tail.push({ T, s });
    },
    pairs,
  };
}

/** The station's own pairs: together clearly more than chance, the largest
 *  share of the rarer species first. Under MIN_SHARE of the rarer species a
 *  pair says little. The measure of every pair takes about a second on a
 *  Pi 5: the other requests get their turn on the way. */
const MIN_SHARE = 2, MOST = 150;
async function stationPairs(times, pairs, recorded, limit = MOST) {
  const out = [];
  let i = 0;
  for (const [k, n] of pairs) {
    if (n < MIN_OBS) continue;
    const [a, b] = k.split('|');
    const m = Math.min(times.get(a).length, times.get(b).length);
    if (m < FEW) continue;
    const p = { a, b, ...together(times.get(a), times.get(b), recorded) };
    if (p.verdict === 'more' && p.share >= MIN_SHARE) out.push(p);
    if (++i % 20 === 0) await new Promise(r => setImmediate(r));
  }
  return out.sort((p, q) => q.share - p.share).slice(0, limit);
}

module.exports = { MIN_SHARE, secs, together, moments, hours, confidence, pairCounter, stationPairs, WINDOW, FEW, DAY };
