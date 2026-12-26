'use strict';
/**
 * Groups of species (a guild, a family, an order, the favourites, a choice).
 *
 * Everything rests on presence: the days a species was heard out of the days
 * the station recorded. Raw counts would only show the commonest species, and
 * jump whenever a detector is added.
 *
 * Changes from one year to the next are measured on the same calendar days
 * recorded in both years, so an outage in one of them does not look like a
 * drop; they are flagged when the detectors were not the same.
 *
 * `idx` is trends.index() of the station: rows per day, species and model.
 */
const { family, signature } = require('./detectors');
const phenology = require('./phenology');
const { _addDays: addDays, _yearBefore: yearBefore } = require('./trends');

const WEEKS = phenology.WEEKS;
const MIN_PAIRS = 20;        // same days recorded in both years, to say anything
const MIN_SEASONS = 2;     // sure seasons behind a typical arrival and departure
const MIN_WEEK = 3;          // recorded days for a week to count in the typical year

const round = (x, k = 1) => Math.round(x * k) / k;

/** Days of a window recorded in it and a year before, as [date, a year before]. */
function pairsOf(idx, from, to) {
  const out = [];
  for (const d of idx.dates) {
    if (d < from || d > to) continue;
    const p = yearBefore(d);
    // 29 February falls on the 28th, already counted.
    if (idx.days.has(p) && d.slice(5) !== '02-29') out.push([d, p]);
  }
  return out;
}

/** Were the detectors the same on at least 9 of 10 of these pairs of days? */
function sameDetectors(idx, pairs) {
  let same = 0;
  for (const [a, b] of pairs) if (signature(idx.days.get(a).fam) === signature(idx.days.get(b).fam)) same++;
  return pairs.length > 0 && same / pairs.length >= 0.9;
}

const heardOn = (idx, date, set) => {
  let n = 0;
  for (const s of idx.days.get(date).sp) if (set.has(s)) n++;
  return n;
};

/** A group on the same days of two years: share of the days heard, species a day. */
function change(idx, set, pairs) {
  if (pairs.length < MIN_PAIRS) return null;
  let h1 = 0, h0 = 0, r1 = 0, r0 = 0;
  for (const [a, b] of pairs) {
    const x = heardOn(idx, a, set), y = heardOn(idx, b, set);
    if (x) h1++; if (y) h0++;
    r1 += x; r0 += y;
  }
  const n = pairs.length;
  return { days: n, share0: round(h0 / n * 100, 10), share1: round(h1 / n * 100, 10), rich0: round(r0 / n, 100), rich1: round(r1 / n, 100) };
}

/** Species of the group heard a day, week by week, a typical year (52 values or null). */
function typicalWeeks(idx, set) {
  const cells = new Map();
  for (const d of idx.dates) {
    const k = d.slice(0, 4), w = phenology.weekOf(d);
    let y = cells.get(k);
    if (!y) cells.set(k, y = Array.from({ length: WEEKS }, () => [0, 0]));
    y[w][0]++; y[w][1] += heardOn(idx, d, set);
  }
  return Array.from({ length: WEEKS }, (_, w) => {
    const ok = [...cells.values()].map(y => y[w]).filter(c => c[0] >= MIN_WEEK);
    return ok.length ? round(ok.reduce((s, c) => s + c[1] / c[0], 0) / ok.length, 100) : null;
  });
}

/**
 * One card per group.
 * @param {Map} groups  key -> [sci]
 * @param {Map} checks  sci -> { confirmed, rejected }
 */
function overview(idx, groups, { from, to, compareYear = true }, checks) {
  const dates = idx.dates.filter(d => d >= from && d <= to);
  const pairs = compareYear ? pairsOf(idx, from, to) : [];
  const cards = [];
  for (const [key, scis] of groups) {
    const set = new Set(scis);
    const days = new Map();
    let heardDays = 0, sum = 0;
    for (const d of dates) {
      let n = 0;
      for (const s of idx.days.get(d).sp) if (set.has(s)) { n++; days.set(s, (days.get(s) || 0) + 1); }
      if (n) heardDays++;
      sum += n;
    }
    const heard = [...days.keys()];
    const top = heard.sort((a, b) => days.get(b) - days.get(a) || a.localeCompare(b));
    const conf = s => (checks.get(s) || {}).confirmed > 0;
    cards.push({
      key, known: scis.length, heard: heard.length, days: heardDays,
      rich: dates.length ? round(sum / dates.length, 10) : 0,
      confirmed: heard.filter(conf).length,
      top: top.slice(0, 3).map(s => ({ sci: s, com: idx.species.get(s).com, days: days.get(s) })),
      change: change(idx, set, pairs),
      typical: typicalWeeks(idx, set),
    });
  }
  cards.sort((a, b) => b.days - a.days || b.heard - a.heard || a.key.localeCompare(b.key));
  return { recorded: dates.length, pairs: pairs.length, sameDetectors: sameDetectors(idx, pairs), groups: cards };
}

/** The same dates in each year, as far back as the station goes. For the
 *  whole history: from 1 January to today. */
function windows(idx, from, to, all) {
  let a = all ? to.slice(0, 4) + '-01-01' : from, b = to;
  const out = [];
  while (b >= idx.first && out.length < 12) {
    out.push({ from: a, to: b });
    a = yearBefore(a); b = yearBefore(b);
  }
  return out;
}

/** A group year after year, on the same dates. */
function years(idx, set, from, to, all) {
  return windows(idx, from, to, all).map(w => {
    const dates = idx.dates.filter(d => d >= w.from && d <= w.to);
    const len = Math.round((Date.parse(w.to + 'T12:00:00Z') - Date.parse(w.from + 'T12:00:00Z')) / 86400000) + 1;
    const species = new Set();
    let heard = 0, sum = 0; const by = {};
    for (const d of dates) {
      let n = 0;
      for (const s of idx.days.get(d).sp) if (set.has(s)) { n++; species.add(s); }
      if (n) heard++;
      sum += n;
      for (const f of idx.days.get(d).fam) by[f] = (by[f] || 0) + 1;
    }
    const pairs = pairsOf(idx, w.from, w.to);
    return {
      ...w, length: len, recorded: dates.length, days: heard, species: species.size,
      share: dates.length ? round(heard / dates.length * 100, 10) : null,
      rich: dates.length ? round(sum / dates.length, 100) : null,
      by: Object.fromEntries(Object.entries(by).map(([f, n]) => [f, round(n / dates.length, 100)])),
      change: change(idx, set, pairs), sameDetectors: sameDetectors(idx, pairs),
    };
  }).filter(w => w.recorded > 0);
}

/** The species of a group: figures of the period, weeks of every year. */
function species(idx, scis, from, to, today) {
  const set = new Set(scis);
  const rows = new Map(scis.map(s => [s, []]));
  for (const r of idx.rows) if (set.has(r.s)) rows.get(r.s).push(r);
  let rec = null;
  const list = [];
  for (const sci of scis) {
    const all = rows.get(sci), known = idx.species.get(sci);
    if (!known) continue;
    const ph = phenology.build(idx, all.map(r => ({ d: r.d, h: 12, m: r.m, n: r.n })), today);
    if (!rec) rec = ph.years.map(y => ({ year: y.year, rec: y.weeks.map(w => (w.state === 'future' ? null : w.rec)) }));
    const days = new Set(), models = {};
    let n = 0, first = null, last = null;
    for (const r of all) {
      if (r.d < from || r.d > to) continue;
      days.add(r.d); n += r.n; { const f = family(r.m); models[f] = (models[f] || 0) + r.n; }
      if (!first || r.d < first) first = r.d;
      if (!last || r.d > last) last = r.d;
    }
    list.push({
      sci, com: known.com, n, days: days.size, first, last, models, firstEver: known.first,
      status: ph.status, arrival: ph.typicalArrival, departure: ph.typicalDeparture,
      dated: dated(ph),
      typical: ph.typical.map(t => t && round(t.share, 100)),
      weeks: Object.fromEntries(ph.years.map(y => [y.year, y.weeks.map(w => w.heard)])),
    });
  }
  return { rec: rec || [], list: sortByArrival(list) };
}

/**
 * Are the typical arrival and departure worth writing down? Both seen in two
 * sure seasons at least, and most of the typical presence between them: a
 * bird passing twice a year (the crane) has no single arrival and departure.
 */
function dated(ph) {
  if (!['arrival', 'departure'].every(k => ph.seasons.filter(x => x[k] && !x[k].unsure).length >= MIN_SEASONS)) return false;
  const a = phenology.weekOf('2023-' + ph.typicalArrival), b = phenology.weekOf('2023-' + ph.typicalDeparture);
  let all = 0, inside = 0;
  ph.typical.forEach((t, w) => {
    const v = t ? t.share : 0;
    all += v;
    if (a <= b ? w >= a && w <= b : w >= a || w <= b) inside += v;
  });
  return inside >= 0.6 * all;
}

const ORDER = { resident: 0, seasonal: 1, rare: 2, none: 3 };
/** Heard all year first, then the seasonal ones by arrival, then the occasional. */
function sortByArrival(list) {
  // Without a sure arrival: the first week typically heard on 1 day in 5.
  const at = s => {
    if (s.arrival) return s.arrival;
    const w = s.typical.findIndex(v => v >= 0.2);
    return phenology.weekRange(2023, w < 0 ? WEEKS - 1 : w).from.slice(5);
  };
  const total = s => s.typical.reduce((x, v) => x + (v || 0), 0);
  return list.sort((a, b) => ORDER[a.status] - ORDER[b.status]
    || (a.status === 'seasonal' ? at(a).localeCompare(at(b)) : total(b) - total(a))
    || a.sci.localeCompare(b.sci));
}

/**
 * Days heard in each hour and best clip of one species, in one pass.
 * rows: iterable of [Date, Time, Confidence, Model, File_Name, Audio_Purged_At]
 * confirmed: Set of 'date time' confirmed by hand (such a clip comes first).
 * avoid: { date, time } of a clip just rejected; another moment is wanted,
 * more than 10 minutes away, unless there is none.
 */
const MOMENT = 600;
const inDay = t => (+t.slice(0, 2)) * 3600 + (+t.slice(3, 5)) * 60 + (+t.slice(6, 8) || 0);
function scan(rows, confirmed, avoid) {
  const hours = Array.from({ length: 24 }, () => new Set());
  let best = null, bestC = null, near = null;
  for (const [d, t, k, m, f, gone] of rows) {
    hours[+t.slice(0, 2)].add(d);
    if (!f || gone) continue;
    if (avoid && d === avoid.date && Math.abs(inDay(t) - inDay(avoid.time)) < MOMENT) {
      if (!near || k > near.conf) near = { date: d, time: t, conf: k, model: m, file: f };
      continue;
    }
    if (!best || k > best.conf) best = { date: d, time: t, conf: k, model: m, file: f };
    if (confirmed.size && confirmed.has(d + ' ' + t) && (!bestC || k > bestC.conf)) bestC = { date: d, time: t, conf: k, model: m, file: f, status: 'confirmed' };
  }
  return { hours: hours.map(x => x.size), best: bestC || (best || near ? { ...(best || near), status: '' } : null) };
}

/**
 * Daylight of the recorded days: for each hour the share of it between
 * sunrise and sunset, and the range of both, in minutes after midnight.
 * sun(date) -> { rise, set } | null
 */
function daylight(dates, sun) {
  const hours = Array(24).fill(0);
  let n = 0, r0 = Infinity, r1 = -Infinity, s0 = Infinity, s1 = -Infinity;
  for (const d of dates) {
    const x = sun(d);
    if (!x) continue;
    n++;
    r0 = Math.min(r0, x.rise); r1 = Math.max(r1, x.rise); s0 = Math.min(s0, x.set); s1 = Math.max(s1, x.set);
    for (let h = 0; h < 24; h++) hours[h] += Math.max(0, Math.min(x.set, h * 60 + 60) - Math.max(x.rise, h * 60)) / 60;
  }
  if (!n) return null;
  return { hours: hours.map(v => round(v / n, 100)), rise: [Math.round(r0), Math.round(r1)], set: [Math.round(s0), Math.round(s1)] };
}

module.exports = { dated, overview, years, species, scan, daylight, change, pairsOf, sameDetectors, windows, typicalWeeks, sortByArrival, addDays };
