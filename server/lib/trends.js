'use strict';
/**
 * Trends for the Statistics page.
 *
 * Everything is computed from one list of rows, one per day, species and
 * model at the station's threshold:
 *   { d: 'YYYY-MM-DD', s: Sci_Name, c: Com_Name, m: Model, n, sc: SUM(Confidence), mx: MAX(Confidence) }
 *
 * Raw counts are not comparable across time on a station whose detectors
 * changed (Perch added next to BirdNET finds many more detections and more
 * species) or that stopped for a while. So the figures here come with the
 * effort behind them (days recorded) and with the model phases and outages,
 * and the long-term views rest on presence (days a species was heard) rather
 * than on counts.
 */

const { family, signature } = require('./detectors');
const DAY = 86400000;
const MIN_RUN = 4;          // a model state must last this many days to make a phase
const OUTAGE_MIN = 2;       // missing days in a row that make an outage
const TREND_WINDOW = 365;   // days in each of the two windows compared
const TREND_MIN_EFFORT = 60;
const TREND_MIN_DAYS = 10;  // days present in both windows together
const TREND_MIN_DIFF = 0.05;
const TREND_TOP = 10;
const SPARK_MONTHS = 36;
const SEASON_DAYS = 91;      // the last 3 months against the same months a year before
const SEASON_MIN_EFFORT = 30;
const SEASON_MIN_DAYS = 6;
const SEASON_MIN_DIFF = 0.08;
const YOY_MIN_DAYS = 3;     // a week needs this many days recorded to show

const toT = d => Date.parse(d + 'T12:00:00Z');
// Calendar arithmetic on noon UTC: the dates here are plain calendar days.
const pad = n => String(n).padStart(2, '0');
const utcDay = x => `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
const toD = t => utcDay(new Date(t));
const addDays = (d, n) => toD(toT(d) + n * DAY);
const daysBetween = (a, b) => Math.round((toT(b) - toT(a)) / DAY);
const doy = d => daysBetween(d.slice(0, 4) + '-01-01', d) + 1;

/** What most of these days had beside BirdNET V2.4: '', 'perch', 'birdnet3' or both. */
function most(list) {
  const n = new Map();
  for (const s of list) n.set(s, (n.get(s) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
/** Share of these days with Perch. */
const withPerch = list => (list.length ? Math.round(list.filter(s => s.includes('perch')).length / list.length * 100) / 100 : 0);

/** Index the rows by day and by species. */
function index(rows) {
  const days = new Map();     // date -> { n, sp:Set, fam:Set, models:Set }
  const species = new Map();  // sci -> { com, comDate, first, last }
  for (const r of rows) {
    let day = days.get(r.d);
    if (!day) { day = { n: 0, sp: new Set(), fam: new Set(), models: new Set() }; days.set(r.d, day); }
    day.n += r.n; day.sp.add(r.s); day.fam.add(family(r.m)); day.models.add(r.m);
    let sp = species.get(r.s);
    if (!sp) { sp = { com: r.c, comDate: r.d, first: r.d, last: r.d }; species.set(r.s, sp); }
    if (r.d < sp.first) sp.first = r.d;
    if (r.d > sp.last) sp.last = r.d;
    // The most recent common name wins: older engines wrote some names badly.
    if (r.d >= sp.comDate && r.c) { sp.com = r.c; sp.comDate = r.d; }
  }
  const dates = [...days.keys()].sort();
  return { rows, days, species, dates, first: dates[0] || null, last: dates[dates.length - 1] || null };
}

/** Model phases (BirdNET alone, BirdNET + Perch, …) and outages. */
function history(idx) {
  const { dates, days } = idx;
  const outages = [];
  for (let i = 1; i < dates.length; i++) {
    const gap = daysBetween(dates[i - 1], dates[i]) - 1;
    if (gap >= OUTAGE_MIN) outages.push({ from: addDays(dates[i - 1], 1), to: addDays(dates[i], -1), days: gap });
  }
  // Runs of the same detector state, short runs folded into their neighbour.
  const state = d => [...days.get(d).fam].sort().join('+');
  let runs = [];
  for (const d of dates) {
    const s = state(d), last = runs[runs.length - 1];
    if (last && last.kind === s) { last.to = d; last.n++; } else runs.push({ kind: s, from: d, to: d, n: 1 });
  }
  let changed = true;
  while (changed && runs.length > 1) {
    changed = false;
    const i = runs.findIndex(r => r.n < MIN_RUN);
    if (i >= 0) {
      const r = runs[i];
      const into = i > 0 ? runs[i - 1] : runs[i + 1];
      if (i > 0) { into.to = r.to; } else { into.from = r.from; }
      into.n += r.n;
      runs.splice(i, 1);
      // Neighbours of the same kind join.
      runs = runs.reduce((acc, x) => {
        const p = acc[acc.length - 1];
        if (p && p.kind === x.kind) { p.to = x.to; p.n += x.n; } else acc.push(x);
        return acc;
      }, []);
      changed = true;
    }
  }
  // The models of a phase: those behind at least 1 % of its detections
  // (short trials folded into a phase do not name it).
  const phases = runs.map(r => {
    const per = new Map(); let total = 0;
    for (const x of idx.rows) if (x.d >= r.from && x.d <= r.to) { per.set(x.m, (per.get(x.m) || 0) + x.n); total += x.n; }
    const models = [...per.entries()].filter(([, n]) => n >= total * 0.01).map(([m]) => m).sort();
    return { kind: r.kind, from: r.from, to: r.to, models };
  });
  const changes = phases.slice(1).map((p, i) => ({ date: p.from, from: phases[i].kind, to: p.kind }));
  return { first: idx.first, last: idx.last, phases, outages, changes };
}

/** Bucket key of a date for a resolution. */
function bucketOf(d, res, fdow) {
  if (res === 'monthly') return d.slice(0, 7);
  if (res === 'weekly') {
    const wd = new Date(toT(d)).getUTCDay();
    return addDays(d, -((wd - fdow + 7) % 7));
  }
  return d;
}

function resolutionFor(from, to) {
  const n = daysBetween(from, to) + 1;
  if (n <= 1) return 'hourly';
  if (n <= 90) return 'daily';
  if (n <= 366) return 'weekly';
  return 'monthly';
}

/** Everything about one period: figures, series, species, records. */
function period(idx, hist, from, to, { fdow = 1, today } = {}) {
  if (!idx.first) {
    return { from, to, resolution: resolutionFor(from, to), kpis: { total: 0, species: 0, days: 0, perDay: 0, rich: 0, newSpecies: 0 },
      newSpecies: [], species: [], records: { maxDet: null, maxSp: null, maxConf: null }, series: [], notes: { changes: [], outages: [] } };
  }
  const start = idx.first && from < idx.first ? idx.first : from;
  const end = today && to > today ? today : to;
  const res = resolutionFor(start, end);
  const inP = d => d >= start && d <= end;
  const rows = idx.rows.filter(r => inP(r.d));

  const sp = new Map();
  let total = 0, maxConf = null;
  for (const r of rows) {
    total += r.n;
    let s = sp.get(r.s);
    if (!s) { s = { sci: r.s, com: idx.species.get(r.s).com, n: 0, sc: 0, first: r.d, last: r.d, days: new Set() }; sp.set(r.s, s); }
    s.n += r.n; s.sc += r.sc; s.days.add(r.d);
    if (r.d < s.first) s.first = r.d;
    if (r.d > s.last) s.last = r.d;
    if (!maxConf || r.mx > maxConf.conf) maxConf = { date: r.d, sci: r.s, com: s.com, conf: r.mx };
  }
  const pDates = idx.dates.filter(inP);
  let richSum = 0, maxDet = null, maxSp = null;
  for (const d of pDates) {
    const day = idx.days.get(d);
    richSum += day.sp.size;
    if (!maxDet || day.n > maxDet.n) maxDet = { date: d, n: day.n };
    if (!maxSp || day.sp.size > maxSp.n) maxSp = { date: d, n: day.sp.size };
  }
  const newSpecies = [...idx.species.entries()]
    .filter(([, s]) => inP(s.first))
    .map(([sci, s]) => ({ sci, com: s.com, first: s.first }))
    .sort((a, b) => a.first.localeCompare(b.first));

  // Series (the hourly one is filled by the route).
  const buckets = new Map();
  if (res !== 'hourly') {
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const k = bucketOf(d, res, fdow);
      let b = buckets.get(k);
      if (!b) { b = { key: k, from: d, to: d, cal: 0, days: 0, det: 0, richSum: 0, sp: new Set(), dets: [] }; buckets.set(k, b); }
      b.to = d; b.cal++;
      const day = idx.days.get(d);
      if (day) {
        b.days++; b.det += day.n; b.richSum += day.sp.size;
        for (const s of day.sp) b.sp.add(s);
        b.dets.push(signature(day.fam));
      }
    }
  }
  const series = [...buckets.values()].map(b => ({
    key: b.key, from: b.from, to: b.to, cal: b.cal, days: b.days, det: b.det, sp: b.sp.size,
    perDay: b.days ? Math.round(b.det / b.days) : null,
    rich: b.days ? Math.round(b.richSum / b.days * 10) / 10 : null,
    sig: most(b.dets), perch: withPerch(b.dets),
  }));

  const within = x => x >= start && x <= end;
  return {
    from: start, to: end, resolution: res,
    kpis: {
      total, species: sp.size, days: pDates.length,
      perDay: pDates.length ? Math.round(total / pDates.length) : 0,
      rich: pDates.length ? Math.round(richSum / pDates.length * 10) / 10 : 0,
      newSpecies: newSpecies.length,
    },
    newSpecies: newSpecies.slice(-30),
    species: [...sp.values()].map(s => ({
      sci: s.sci, com: s.com, n: s.n, avg: Math.round(s.sc / s.n * 1000) / 10,
      first: s.first, last: s.last, days: s.days.size,
    })).sort((a, b) => b.n - a.n),
    records: { maxDet, maxSp, maxConf: maxConf && { ...maxConf, conf: Math.round(maxConf.conf * 1000) / 10 } },
    series,
    notes: {
      changes: hist.changes.filter(c => c.date > start && c.date <= end),
      outages: hist.outages.filter(o => within(o.from) || within(o.to) || (o.from < start && o.to > end)),
    },
  };
}

/** One line per year, week by week (week 1 = 1–7 January). */
function yearOverYear(idx) {
  const years = new Map();
  for (const d of idx.dates) {
    const y = d.slice(0, 4), w = Math.min(52, Math.floor((doy(d) - 1) / 7));
    let yr = years.get(y);
    if (!yr) { yr = Array.from({ length: 53 }, () => ({ days: 0, det: 0, rich: 0, dets: [] })); years.set(y, yr); }
    const day = idx.days.get(d), c = yr[w];
    c.days++; c.det += day.n; c.rich += day.sp.size; c.dets.push(signature(day.fam));
  }
  return [...years.entries()].sort().map(([year, weeks]) => ({
    year,
    perDay: weeks.map(c => c.days >= YOY_MIN_DAYS ? Math.round(c.det / c.days) : null),
    rich: weeks.map(c => c.days >= YOY_MIN_DAYS ? Math.round(c.rich / c.days * 10) / 10 : null),
    sig: weeks.map(c => most(c.dets)), perch: weeks.map(c => withPerch(c.dets) > 0.5),
  }));
}

/** Species heard each month, with the days recorded. */
function months(idx) {
  const m = new Map();
  for (const d of idx.dates) {
    const k = d.slice(0, 7);
    let x = m.get(k);
    if (!x) { x = { ym: k, days: 0, sp: new Set(), dets: [] }; m.set(k, x); }
    const day = idx.days.get(d);
    x.days++; for (const s of day.sp) x.sp.add(s);
    x.dets.push(signature(day.fam));
  }
  return [...m.values()].sort((a, b) => a.ym.localeCompare(b.ym)).map(x => {
    const [y, mo] = x.ym.split('-').map(Number);
    const cal = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return { ym: x.ym, sp: x.sp.size, days: x.days, cal, sig: most(x.dets), perch: withPerch(x.dets) };
  });
}

/** Year lists: species accumulated since 1 January, one curve a year. */
function yearLists(idx) {
  const firstInYear = new Map(); // year -> Map(sci -> date)
  const effort = new Map();      // year -> { first, last }
  for (const d of idx.dates) {
    const y = d.slice(0, 4);
    const e = effort.get(y);
    if (!e) effort.set(y, { first: d, last: d }); else e.last = d;
    let fy = firstInYear.get(y);
    if (!fy) { fy = new Map(); firstInYear.set(y, fy); }
    for (const s of idx.days.get(d).sp) if (!fy.has(s)) fy.set(s, d);
  }
  return [...firstInYear.entries()].sort().map(([year, fy]) => {
    const byDay = new Map();
    for (const d of fy.values()) byDay.set(doy(d), (byDay.get(doy(d)) || 0) + 1);
    let cum = 0;
    const steps = [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([dd, k]) => [dd, cum += k]);
    const e = effort.get(year);
    const newForStation = [...fy.keys()].filter(s => idx.species.get(s).first.slice(0, 4) === year).length;
    return { year, total: fy.size, newForStation, steps, firstDoy: doy(e.first), lastDoy: doy(e.last), startDate: e.first };
  });
}

/** Species heard on more, or fewer, of the recorded days than a year before. */
function speciesTrends(idx, hist, today) {
  const to1 = today, from1 = addDays(today, -(TREND_WINDOW - 1));
  const to0 = addDays(from1, -1), from0 = addDays(to0, -(TREND_WINDOW - 1));
  const effort = (a, b) => idx.dates.filter(d => d >= a && d <= b).length;
  const e0 = effort(from0, to0), e1 = effort(from1, to1);
  const base = { from0, to0, from1, to1, effort0: e0, effort1: e1, rising: [], falling: [], months: [] };
  base.changes = hist.changes.filter(c => c.date > from0 && c.date <= to1);
  base.crossesModelChange = base.changes.length > 0;
  if (e0 < TREND_MIN_EFFORT || e1 < TREND_MIN_EFFORT) return { ...base, enough: false };

  // Last 36 months: days recorded and days present per species.
  const monthKeys = [];
  for (let i = SPARK_MONTHS - 1; i >= 0; i--) {
    const d = new Date(toT(today)); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - i);
    monthKeys.push(utcDay(d).slice(0, 7));
  }
  const firstMonth = monthKeys[0];
  const monthEffort = new Map(monthKeys.map(k => [k, 0]));
  for (const d of idx.dates) if (d.slice(0, 7) >= firstMonth) monthEffort.set(d.slice(0, 7), (monthEffort.get(d.slice(0, 7)) || 0) + 1);

  const per = new Map(); // sci -> { d0, d1, m: Map(month -> days) }
  for (const d of idx.dates) {
    const w = d >= from1 && d <= to1 ? 1 : d >= from0 && d <= to0 ? 0 : -1;
    const ym = d.slice(0, 7);
    if (w < 0 && ym < firstMonth) continue;
    for (const s of idx.days.get(d).sp) {
      let p = per.get(s);
      if (!p) { p = { d0: 0, d1: 0, m: new Map() }; per.set(s, p); }
      if (w === 0) p.d0++; else if (w === 1) p.d1++;
      if (ym >= firstMonth) p.m.set(ym, (p.m.get(ym) || 0) + 1);
    }
  }
  const items = [];
  for (const [sci, p] of per) {
    if (p.d0 + p.d1 < TREND_MIN_DAYS) continue;
    const r0 = p.d0 / e0, r1 = p.d1 / e1, diff = r1 - r0;
    if (Math.abs(diff) < TREND_MIN_DIFF) continue;
    items.push({
      sci, com: idx.species.get(sci).com, d0: p.d0, d1: p.d1,
      r0: Math.round(r0 * 1000) / 10, r1: Math.round(r1 * 1000) / 10, diff: Math.round(diff * 1000) / 10,
      spark: monthKeys.map(k => monthEffort.get(k) ? Math.round((p.m.get(k) || 0) / monthEffort.get(k) * 100) : null),
    });
  }
  return {
    ...base, enough: true, months: monthKeys,
    rising: items.filter(i => i.diff > 0).sort((a, b) => b.diff - a.diff).slice(0, TREND_TOP),
    falling: items.filter(i => i.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, TREND_TOP),
  };
}

/** The same date one year earlier (29 February becomes the 28th). */
function yearBefore(d) {
  const y = Number(d.slice(0, 4)) - 1, md = d.slice(5);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return `${y}-${md === '02-29' && !leap ? '02-28' : md}`;
}

/**
 * The last 3 months against the same 3 months a year before, only when the
 * station used the same detectors in both: then the differences come from
 * the birds rather than from the detection. `kinds0` and `kinds1` say which
 * setups each window saw, so the page can say why it cannot compare yet.
 */
function seasonTrends(idx, hist, today) {
  const to1 = today, from1 = addDays(today, -(SEASON_DAYS - 1));
  const to0 = yearBefore(to1), from0 = yearBefore(from1);
  const dates0 = idx.dates.filter(d => d >= from0 && d <= to0);
  const dates1 = idx.dates.filter(d => d >= from1 && d <= to1);
  const kinds = (a, b) => [...new Set(hist.phases.filter(p => p.from <= b && p.to >= a).map(p => p.kind))];
  const kinds0 = kinds(from0, to0), kinds1 = kinds(from1, to1);
  const base = { from0, to0, from1, to1, effort0: dates0.length, effort1: dates1.length, kinds0, kinds1, rising: [], falling: [] };
  if (dates0.length < SEASON_MIN_EFFORT || dates1.length < SEASON_MIN_EFFORT) return { ...base, comparable: false, reason: 'effort' };
  if (kinds0.length !== 1 || kinds1.length !== 1 || kinds0[0] !== kinds1[0]) return { ...base, comparable: false, reason: 'models' };

  const per = new Map();
  const count = (dates, key) => { for (const d of dates) for (const s of idx.days.get(d).sp) { const p = per.get(s) || { d0: 0, d1: 0 }; p[key]++; per.set(s, p); } };
  count(dates0, 'd0'); count(dates1, 'd1');
  const items = [];
  for (const [sci, p] of per) {
    if (p.d0 + p.d1 < SEASON_MIN_DAYS) continue;
    const r0 = p.d0 / dates0.length, r1 = p.d1 / dates1.length, diff = r1 - r0;
    if (Math.abs(diff) < SEASON_MIN_DIFF) continue;
    items.push({ sci, com: idx.species.get(sci).com, d0: p.d0, d1: p.d1,
      r0: Math.round(r0 * 1000) / 10, r1: Math.round(r1 * 1000) / 10, diff: Math.round(diff * 1000) / 10 });
  }
  return {
    ...base, comparable: true,
    rising: items.filter(i => i.diff > 0).sort((a, b) => b.diff - a.diff).slice(0, TREND_TOP),
    falling: items.filter(i => i.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, TREND_TOP),
  };
}

function longTerm(idx, hist, today) {
  return { yoy: yearOverYear(idx), months: months(idx), yearLists: yearLists(idx),
    trends: speciesTrends(idx, hist, today), season: seasonTrends(idx, hist, today) };
}

module.exports = { index, history, period, longTerm, resolutionFor, family, _addDays: addDays, _yearBefore: yearBefore };
