'use strict';
/**
 * Biodiversity: who makes up the birdlife, and how evenly.
 *
 * Nothing here counts detections: their number follows the detectors, the
 * thresholds and the pause per species (one June, a detector change turned
 * 1 200 sparrow rows into 27 700, and Shannon's index fell by two thirds
 * while more species were heard each day). A species counts by the hours,
 * or the days, it was heard in.
 *
 * Rows: one per day and species, { d, s, h (hours heard), hb (by BirdNET) }.
 * idx: the index of lib/trends.js (days recorded, names, detectors).
 */
const { _addDays: addDays } = require('./trends');

const MONTH_DAYS = 10;      // days recorded a month needs to be measured
const STRUCT_DAYS = 10;     // days recorded a period needs to sort species
const HOURS_MIN = 100;      // species-hours a diversity needs
const REGULAR = 0.5, FREQUENT = 0.1, BRIEF = 2;
const PRESENT_DAYS = 3, PRESENT_SHARE = 0.1;   // installed in a month, not passing
const REJECTED_MIN = 3;     // as on the Quality page
const r1 = x => Math.round(x * 10) / 10, r3 = x => Math.round(x * 1000) / 1000;

/**
 * Hill number of order 1, exp(Shannon): the number of species heard equally
 * often that would give the same diversity. weights: iterable of numbers.
 */
function diversity(weights) {
  let total = 0, n = 0, h = 0, d = 0;
  const w = [];
  for (const x of weights) if (x > 0) { w.push(x); total += x; n++; }
  if (!n) return { species: 0, total: 0, effective: null, shannon: null, evenness: null, simpson: null };
  for (const x of w) { const p = x / total; h -= p * Math.log(p); d += p * p; }
  return { species: n, total, effective: r1(Math.exp(h)), shannon: r3(h), evenness: n > 1 ? r3(h / Math.log(n)) : null, simpson: r3(d) };
}

const sumBy = (rows, k) => { const m = new Map(); for (const r of rows) if (r[k]) m.set(r.s, (m.get(r.s) || 0) + r[k]); return m; };
const inside = (idx, from, to) => idx.dates.filter(d => d >= from && d <= to);
const usable = x => (x.total >= HOURS_MIN ? x.effective : null);

/** What the days of a list had for detectors, most of them. */
function kindOf(idx, dates) {
  const n = new Map();
  for (const d of dates) { const k = [...idx.days.get(d).fam].sort().join('+'); n.set(k, (n.get(k) || 0) + 1); }
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/** Every calendar month from `from` to `to`; a month hardly recorded is empty. */
function months(idx, rows, from, to, vouched) {
  const byMonth = new Map();
  for (const r of rows) { if (r.d < from || r.d > to) continue; const m = r.d.slice(0, 7); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(r); }
  const dates = new Map();
  for (const d of inside(idx, from, to)) { const m = d.slice(0, 7); if (!dates.has(m)) dates.set(m, []); dates.get(m).push(d); }
  const out = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addDays(m + '-28', 7).slice(0, 7)) {
    const list = byMonth.get(m) || [], rec = dates.get(m) || [], kind = kindOf(idx, rec);
    const x = { m, days: rec.length, kind, perDay: null, species: 0, effective: null, birdnet: null, birdnetLow: false };
    if (rec.length >= MONTH_DAYS) {
      const all = diversity(sumBy(list, 'h').values());
      x.species = all.species; x.effective = usable(all);
      x.perDay = r1(list.length / rec.length);
      x.birdnet = usable(diversity(sumBy(list, 'hb').values()));
      // Next to Perch, BirdNET was silenced by the pause they shared until
      // the engine could vouch for the opposite (engine_settings).
      x.birdnetLow = kind === 'birdnet+perch' && (!vouched || m < vouched.slice(0, 7));
    }
    out.push(x);
  }
  return out;
}

/** What the listens say of a species, all periods together. */
const trustOf = (c = {}) => (c.confirmed ? 'confirmed' : c.rejected >= REJECTED_MIN ? 'doubted' : c.rejected ? 'few' : 'unheard');

/** Every species of the period: days heard, share of the days recorded, class. */
function species(idx, rows, from, to, checks = new Map()) {
  const rec = inside(idx, from, to).length, m = new Map();
  for (const r of rows) {
    if (r.d < from || r.d > to) continue;
    let s = m.get(r.s);
    if (!s) m.set(r.s, s = { sci: r.s, com: (idx.species.get(r.s) || {}).com || r.s, days: 0, hours: 0, first: r.d, last: r.d, md: Array(12).fill(0) });
    s.days++; s.hours += r.h; s.md[+r.d.slice(5, 7) - 1]++;
    if (r.d < s.first) s.first = r.d;
    if (r.d > s.last) s.last = r.d;
  }
  return [...m.values()].map(s => {
    const share = rec ? s.days / rec : 0, c = checks.get(s.sci) || {}, confirmed = c.confirmed || 0, rejected = c.rejected || 0;
    return { ...s, share: r3(share), checks: { confirmed, rejected },
      kind: rec < STRUCT_DAYS ? null : share >= REGULAR ? 'regular' : s.days <= BRIEF ? 'brief' : share >= FREQUENT ? 'frequent' : 'occasional',
      trust: trustOf(c) };
  }).sort((a, b) => b.days - a.days || b.hours - a.hours || a.sci.localeCompare(b.sci));
}

/** Days recorded in each month of the year, all years of the period together. */
function recordedMonths(idx, from, to) {
  const out = Array(12).fill(0);
  for (const d of inside(idx, from, to)) out[+d.slice(5, 7) - 1]++;
  return out;
}

/**
 * From one month to the next: species installed in both, gained, lost. A
 * species is installed when heard on one day in ten, three at least: a single
 * bird passing does not make the birdlife change. Not told between two months
 * with other detectors: the change would be theirs. `settings`: the days a
 * setting that favours one detector changed, for the page to say so.
 */
function turnover(idx, rows, from, to, settings = []) {
  const list = months(idx, [], from, to).filter(x => x.days >= MONTH_DAYS), at = new Map(list.map(x => [x.m, x]));
  const days = new Map();
  for (const r of rows) {
    const m = r.d.slice(0, 7);
    if (r.d < from || r.d > to || !at.has(m)) continue;
    if (!days.has(m)) days.set(m, new Map());
    const x = days.get(m); x.set(r.s, (x.get(r.s) || 0) + 1);
  }
  const here = m => new Map([...(days.get(m) || new Map())].filter(([, n]) => n >= Math.max(PRESENT_DAYS, at.get(m).days * PRESENT_SHARE)));
  const out = [];
  for (const x of list) {
    const prev = addDays(x.m + '-01', -1).slice(0, 7);
    if (!at.has(prev)) continue;
    const a = here(prev), b = here(x.m), both = [...b.keys()].filter(s => a.has(s)).length;
    const name = src => ([s]) => ({ sci: s, com: (idx.species.get(s) || {}).com || s, days: src.get(s) });
    const by = (p, q) => q.days - p.days || p.sci.localeCompare(q.sci);
    out.push({ m: x.m, prev, same: at.get(prev).kind === x.kind, settings: settings.find(d => d >= prev + '-01' && d.slice(0, 7) <= x.m) || null, present: b.size, both, similar: a.size + b.size ? Math.round(200 * both / (a.size + b.size)) : null,
      gained: [...b].filter(([s]) => !a.has(s)).map(name(b)).sort(by), lost: [...a].filter(([s]) => !b.has(s)).map(name(a)).sort(by) });
  }
  return out.reverse();
}

/** Orders, their families, their species. taxOf(sci) -> { o, f, t (rank) } */
function tree(list, taxOf, familyName) {
  const orders = new Map();
  for (const s of list) {
    const x = taxOf(s.sci), o = x.o || '', f = x.f || '';
    if (!orders.has(o)) orders.set(o, { key: o, species: 0, families: new Map() });
    const ord = orders.get(o); ord.species++;
    if (!ord.families.has(f)) ord.families.set(f, { key: f, name: familyName(f), species: [] });
    ord.families.get(f).species.push(s.sci);
  }
  return [...orders.values()].sort((a, b) => !a.key - !b.key || b.species - a.species || a.key.localeCompare(b.key))
    .map(o => ({ ...o, families: [...o.families.values()].sort((a, b) => b.species.length - a.species.length || a.key.localeCompare(b.key)) }));
}

module.exports = { MONTH_DAYS, STRUCT_DAYS, REJECTED_MIN, diversity, months, species, recordedMonths, turnover, tree, sumBy, trustOf, kindOf };
