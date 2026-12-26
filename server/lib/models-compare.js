'use strict';
/**
 * What each detector brings (Models page), over days counted alike.
 *
 * Counting rows per model says little: a pause shared by the two detectors
 * let the first one heard silence the other, a species list kept some birds
 * from Perch. The engine now dates its settings (engine_settings); the two
 * are compared only since the last change that favours one of them, and by
 * days a species was heard rather than by rows.
 */
// Settings that act on both detectors alike: noted, but they do not end a
// comparison. The names Perch gives (perch_names) only concern a few species.
const { family } = require('./detectors');
const { _addDays: addDays } = require('./trends');
const SAME_FOR_BOTH = new Set(['overlap', 'sf_thresh', 'merge_gap', 'pause', 'pause_bypass', 'perch_names']);
const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };

/** The journal, oldest first, each change with its values when both are known. */
function journal(rows) {
  let before = {};
  // 'list' rows date the geographic filter of older engines (lib/species-list.js).
  return rows.filter(r => r.Kind !== 'list').sort((a, b) => (a.At < b.At ? -1 : 1)).map(r => {
    const now = parse(r.Settings, {}), keys = parse(r.Changed, []);
    const out = { at: r.At, kind: r.Kind, changes: (Array.isArray(keys) ? keys : []).map(k => ({ key: String(k), ...(k in before && k in now ? { from: before[k], to: now[k] } : {}) })) };
    before = now;
    return out;
  });
}

/**
 * Since when the two detectors are counted alike: the last change that
 * matters, else the first day the engine noted its settings. Without a
 * journal (older engine), nothing vouches for the days before.
 */
function since(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    const why = list[i].kind === 'change' ? list[i].changes.filter(c => !SAME_FOR_BOTH.has(c.key)).map(c => c.key) : [];
    if (why.length) return { at: list[i].at, why };
  }
  return list.length ? { at: list[0].at, why: [] } : null;
}

/** When Perch learnt the names of the birds it calls otherwise, if dated. */
const namesAt = list => { const x = list.filter(r => r.changes.some(c => c.key === 'perch_names')).pop(); return x ? x.at : null; };

/** The day after another first model came in: from then on the same two answer
 *  each other. '' when it never changed. */
function pairStart(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i].kind === 'change' && list[i].changes.find(x => x.key === 'primary');
    if (c && 'from' in c && family(c.from) !== family(c.to)) return addDays(list[i].at.slice(0, 10), 1);
  }
  return '';
}

/**
 * One line per species: days heard by each detector of the pair, by both, by
 * one alone (`only`). rows: { sci, com, det, d, n (kept), low (under the
 * threshold) }; checks: sci -> { confirmed, rejected }
 */
function species(rows, checks = new Map(), pair = ['birdnet', 'perch']) {
  const [A, B] = pair;
  const by = new Map();
  for (const r of rows) {
    if (!pair.includes(r.det)) continue;
    let s = by.get(r.sci);
    if (!s) by.set(r.sci, s = { sci: r.sci, com: r.com, at: '', [A]: { n: 0, low: 0 }, [B]: { n: 0, low: 0 }, b: new Set(), p: new Set() });
    if (r.com && r.d >= s.at) { s.com = r.com; s.at = r.d; }
    const x = s[r.det];
    x.n += r.n; x.low += r.low;
    if (r.n) (r.det === B ? s.p : s.b).add(r.d);
  }
  const out = [];
  for (const { b, p, at: _at, ...s } of by.values()) {
    if (!b.size && !p.size) continue;
    const both = [...b].filter(d => p.has(d)).length, c = checks.get(s.sci) || {};
    const x = { ...s, days: b.size + p.size - both, daysBoth: both, only: { [A]: b.size - both, [B]: p.size - both },
      kind: b.size && p.size ? 'both' : b.size ? A : B, checks: { confirmed: c.confirmed || 0, rejected: c.rejected || 0 } };
    if (x.kind !== 'both') {
      const mine = s[x.kind], other = s[x.kind === B ? A : B];
      x.once = mine.n === 1;
      x.below = other.low > 0;
    }
    out.push(x);
  }
  return out.sort((a, b) => b.days - a.days || (b[A].n + b[B].n) - (a[A].n + a[B].n) || a.sci.localeCompare(b.sci));
}

/** First day of the detector's present service: its last unbroken phases. */
function serviceSince(phases, det) {
  let from = null;
  for (let i = phases.length - 1; i >= 0 && phases[i].kind.split('+').includes(det); i--) from = phases[i].from;
  return from;
}

/** Each detector's confidences by tenth, from the lowest it keeps, in %. */
function histogram(rows) {
  const out = {};
  for (const { det, b, n } of rows) (out[det] = out[det] || Array(10).fill(0))[Math.min(9, Math.max(0, b))] += n;
  for (const k of Object.keys(out)) { const t = out[k].reduce((a, b) => a + b, 0); out[k] = out[k].map(n => Math.round(n / t * 1000) / 10); }
  return out;
}

module.exports = { SAME_FOR_BOTH, journal, since, namesAt, pairStart, species, serviceSince, histogram };
