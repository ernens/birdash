'use strict';
/**
 * Phenology of one species, week by week, for the weekly ribbon.
 *
 * Weeks follow the calendar: week 1 is 1–7 January in every year, so a
 * column falls on the same dates from one year to the next; the 52nd week
 * takes the last 8 or 9 days of the year.
 *
 * A week says how many of its recorded days the species was heard on, so a
 * single stray detection does not look like a full week, and a week the
 * station did not record (before it was installed, an outage) is not read as
 * an absence. Arrivals and departures rest on a settled presence (heard at
 * least 2 days in two weeks running), not on the first detection, which is
 * often a mistake.
 */

const { signature } = require('./detectors');
const { afterChange, beforeChange } = require('./species-list');

const WEEKS = 52;
const SETTLED_DAYS = 2;
const GAP_SHARE = 0.05;      // a typical week under this share counts as absence
const SEASONAL_GAP = 6;      // weeks of typical absence in a row that make a seasonal species
const RARE_WEEKS = 4;        // heard in fewer weeks than this: occasional
const RARE_SHARE = 0.15;     // or never heard, in a typical week, on more than this share of the days

const DAY = 86400000;
const pad = n => String(n).padStart(2, '0');
const toT = d => Date.parse(d + 'T12:00:00Z');
const utcDay = x => `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
const addDays = (d, n) => utcDay(new Date(toT(d) + n * DAY));
const doy = d => Math.round((toT(d) - toT(d.slice(0, 4) + '-01-01')) / DAY) + 1;

/** Week (0–51) of a date. */
const weekOf = d => Math.min(WEEKS - 1, Math.floor((doy(d) - 1) / 7));
/** First and last day of a week of a year. */
function weekRange(year, w) {
  const from = addDays(`${year}-01-01`, w * 7);
  const to = w === WEEKS - 1 ? `${year}-12-31` : addDays(from, 6);
  return { from, to };
}

/** Night (22–4 h), dawn (4–8 h), day (8–18 h), dusk (18–22 h). */
const slotOf = h => (h < 4 || h >= 22 ? 0 : h < 8 ? 1 : h < 18 ? 2 : 3);

/**
 * @param {object} station  trends.index() of the station: days (date -> { fam }), first,
 *                          lists (days the species list changed, lib/species-list.js)
 * @param {Array}  rows     the species: { d, h, m, n } per day, hour and model
 * @param {string} today    'YYYY-MM-DD'
 */
function build(station, rows, today) {
  const first = station.first;
  if (!first) return { years: [], typical: [], status: 'none', seasons: [] };
  const firstYear = Number(first.slice(0, 4)), lastYear = Number(today.slice(0, 4));

  // The species by day.
  const byDay = new Map();
  let total = 0, firstDet = null, lastDet = null;
  const slots = [0, 0, 0, 0];
  for (const r of rows) {
    let x = byDay.get(r.d);
    if (!x) { x = { n: 0, slots: [0, 0, 0, 0] }; byDay.set(r.d, x); }
    x.n += r.n; x.slots[slotOf(r.h)] += r.n; slots[slotOf(r.h)] += r.n; total += r.n;
    if (!firstDet || r.d < firstDet) firstDet = r.d;
    if (!lastDet || r.d > lastDet) lastDet = r.d;
  }

  // Cells: one per year and week.
  const years = [];
  for (let y = firstYear; y <= lastYear; y++) {
    const weeks = [];
    for (let w = 0; w < WEEKS; w++) {
      const { from, to } = weekRange(y, w);
      const c = { from, to, rec: 0, heard: 0, n: 0, slots: [0, 0, 0, 0], perch: false, sig: '', state: 'ok', firstHeard: null, lastHeard: null };
      if (from > today) c.state = 'future';
      const dets = [];
      for (let d = from; d <= to && d <= today; d = addDays(d, 1)) {
        const day = station.days.get(d);
        if (!day) continue;
        c.rec++;
        dets.push(signature(day.fam));
        const s = byDay.get(d);
        if (s) {
          c.heard++; c.n += s.n;
          for (let i = 0; i < 4; i++) c.slots[i] += s.slots[i];
          if (!c.firstHeard) c.firstHeard = d;
          c.lastHeard = d;
        }
      }
      if (c.state === 'ok' && c.rec === 0) c.state = 'na';
      c.perch = c.rec > 0 && dets.filter(s => s.includes('perch')).length * 2 >= c.rec;
      c.sig = ['birdnet3', 'perch'].filter(k => c.rec > 0 && dets.filter(s => s.includes(k)).length * 2 >= c.rec).join('+');
      weeks.push(c);
    }
    years.push({ year: y, weeks });
  }

  // The typical year: mean share of the recorded days, over the years
  // that recorded at least 3 days of that week.
  // slots: when it is heard in that week, a share per time of day. Each year
  // counts alike, or the one with the most detections would decide alone.
  const usual = cells => {
    const heard = cells.filter(c => c.n > 0);
    return heard.length ? [0, 1, 2, 3].map(i => Math.round(heard.reduce((s, c) => s + c.slots[i] / c.n, 0) / heard.length * 1000) / 1000) : null;
  };
  const typical = Array.from({ length: WEEKS }, (_, w) => {
    const ok = years.map(y => y.weeks[w]).filter(c => c.rec >= 3);
    if (!ok.length) return null;
    return {
      share: Math.round(ok.reduce((s, c) => s + c.heard / c.rec, 0) / ok.length * 1000) / 1000,
      perDay: Math.round(ok.reduce((s, c) => s + c.n / c.rec, 0) / ok.length * 10) / 10,
      slots: usual(ok),
      years: ok.length,
    };
  });

  // Abundance scale of this species: quartiles of detections per recorded day.
  const perDays = years.flatMap(y => y.weeks).filter(c => c.heard > 0).map(c => c.n / c.rec).sort((a, b) => a - b);
  const q = p => perDays.length ? Math.round(perDays[Math.min(perDays.length - 1, Math.floor(perDays.length * p))] * 10) / 10 : 0;
  const abundance = [q(0.25), q(0.5), q(0.75)];

  // Status: occasional, seasonal (a long typical absence), or present all year.
  const heardWeeks = years.flatMap(y => y.weeks).filter(c => c.heard > 0).length;
  let status = 'resident', gap = null;
  const absent = typical.map(t => t !== null && t.share < GAP_SHARE);
  if (heardWeeks < RARE_WEEKS) status = 'rare';
  else if (Math.max(...typical.map(t => (t ? t.share : 0))) < RARE_SHARE) status = 'rare';
  else {
    // Longest run of absent weeks, round the year (December runs into January).
    let best = { len: 0, start: 0 };
    for (let s = 0; s < WEEKS; s++) {
      if (!absent[s] || absent[(s + WEEKS - 1) % WEEKS]) continue;
      let len = 0;
      while (len < WEEKS && absent[(s + len) % WEEKS]) len++;
      if (len > best.len) best = { len, start: s };
    }
    if (best.len >= SEASONAL_GAP) {
      status = 'seasonal';
      gap = { from: best.start, to: (best.start + best.len - 1) % WEEKS, weeks: best.len };
    }
  }

  // Arrivals and departures, season by season (a season may run over the new year).
  const flat = years.flatMap(y => y.weeks);
  const L0 = firstYear * WEEKS;
  const cell = L => flat[L - L0];
  const settled = (a, b) => a && b && a.heard >= SETTLED_DAYS && b.heard >= SETTLED_DAYS;
  const seasons = [];
  if (status === 'seasonal') {
    const start = (gap.to + 1) % WEEKS;           // first week after the typical absence
    const len = WEEKS - gap.weeks;                // weeks of the typical season
    const margin = Math.floor(gap.weeks / 2);     // early arrivals and late departures
    for (let y = firstYear - 1; y <= lastYear; y++) {
      const a = y * WEEKS + start - margin, b = y * WEEKS + start + len - 1 + margin;
      if (b < L0 || a > L0 + flat.length - 1) continue;
      let arr = null, dep = null;
      for (let L = Math.max(a, L0); L < b && L + 1 - L0 < flat.length; L++) if (settled(cell(L), cell(L + 1))) { arr = L; break; }
      for (let L = Math.min(b, L0 + flat.length - 1); L > a && L - 1 >= L0; L--) if (settled(cell(L), cell(L - 1))) { dep = L; break; }
      if (arr === null && dep === null) continue;
      // The settled run starts (or ends) in a week heard on fewer days: go back
      // (or on) through the weeks heard without a break.
      if (arr !== null) while (arr - 1 >= Math.max(a, L0) && cell(arr - 1) && cell(arr - 1).heard > 0) arr--;
      if (dep !== null) while (dep + 1 <= b && dep + 1 - L0 < flat.length && cell(dep + 1).heard > 0) dep++;
      // Uncertain when the station did not record (or not yet) around the date.
      const unsure = (from, to) => {
        for (let L = from; L <= to; L++) { const c = L < L0 ? null : cell(L); if (!c || c.state !== 'ok') return true; }
        return false;
      };
      const yr = L => Math.floor(L / WEEKS), wk = L => L % WEEKS;
      // `list`: next to a change of the species list, the date is the list's.
      const dated = (L, date, u, near) => { const list = near(station.lists, date); return { year: yr(L), week: wk(L), date, unsure: u || list, list }; };
      const label = Math.floor((y * WEEKS + start) / WEEKS) === Math.floor((y * WEEKS + start + len - 1) / WEEKS) ? String(y) : `${y}–${String(y + 1).slice(2)}`;
      seasons.push({
        label,
        arrival: arr === null ? null : dated(arr, cell(arr).firstHeard, unsure(Math.max(a, arr - 3), arr - 1), afterChange),
        departure: dep === null ? null : dated(dep, cell(dep).lastHeard, unsure(dep + 1, Math.min(b, dep + 3)), beforeChange),
      });
    }
  }
  // Typical dates: medians of the sure ones, as MM-DD.
  const median = (list) => {
    if (!list.length) return null;
    // Days counted round the year, so a winter visitor's dates around the new
    // year stay in order.
    // Month and day on a plain year, so 1 April is the same day in a leap year.
    // Counted from the middle of the typical absence, so early arrivals stay early.
    const ref = status === 'seasonal' ? ((gap.to + 1 - Math.floor(gap.weeks / 2) + WEEKS) % WEEKS) * 7 : 0;
    const plain = d => doy('2023-' + (d.slice(5) === '02-29' ? '02-28' : d.slice(5)));
    const k = list.map(d => (plain(d) - 1 - ref + 365) % 365).sort((x, y) => x - y)[Math.floor((list.length - 1) / 2)];
    const x = new Date(Date.UTC(2023, 0, 1 + ((k + ref) % 365)));
    return `${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
  };
  const typicalArrival = median(seasons.filter(s => s.arrival && !s.arrival.unsure).map(s => s.arrival.date));
  const typicalDeparture = median(seasons.filter(s => s.departure && !s.departure.unsure).map(s => s.departure.date));

  // Peak: the run of typical weeks around the busiest one, at or above the
  // typical upper quartile of detections per day.
  let peak = null;
  const tp = typical.map(t => (t ? t.perDay : 0));
  const heardTp = tp.filter(v => v > 0).sort((a, b) => a - b);
  if (heardTp.length >= 3) {
    const thr = heardTp[Math.floor(heardTp.length * 0.75)];
    const top = tp.indexOf(Math.max(...tp));
    let a = top, b = top;
    while (tp[(a + WEEKS - 1) % WEEKS] >= thr && (top - a) < WEEKS - 1) a--;
    while (tp[(b + 1) % WEEKS] >= thr && (b - top) < WEEKS - 1) b++;
    peak = { from: (a + WEEKS) % WEEKS, to: b % WEEKS };
  }

  return {
    total, firstDet, lastDet, stationFirst: first, today,
    years, typical, abundance, status, gap, seasons, typicalArrival, typicalDeparture, peak, slots,
    heardWeeks,
  };
}

module.exports = { build, weekOf, weekRange, WEEKS };
