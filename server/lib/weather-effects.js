'use strict';
/**
 * The weather at the station, compared like with like.
 *
 * Birds sing more in spring than in December and at dawn than at noon, and
 * the weather follows the seasons and the hours too: a raw count of
 * detections « by frost » is a count of winter. So each hour of a condition
 * (rain, wind, frost…) is compared with the other hours of the same month of
 * the same year at the same hour of the day (a stratum): the expected value
 * is what the stratum gives on average, the ratio observed / expected says
 * whether the station heard more or less than usual.
 *
 * For a species, the measure is presence: was it heard in that hour. For the
 * station, it is the number of detections.
 *
 * Inputs (built by the route):
 *   hours: [{ date, hour, t, p, k, c }]        weather of the recorded hours
 *   dets:  [{ d, h, s, cn, n, sc }]            per day, hour and species: count, sum of confidence
 */

const CONDITIONS = [
  { key: 'frost', test: h => h.t != null && h.t <= 0 },
  { key: 'heat',  test: h => h.t != null && h.t >= 25 },
  { key: 'rain',  test: h => h.p != null && h.p >= 1 },
  { key: 'wind',  test: h => h.k != null && h.k >= 30 },
  { key: 'fog',   test: h => h.c === 45 || h.c === 48 },
  { key: 'storm', test: h => h.c === 95 || h.c === 96 || h.c === 99 },
];
const MIN_HOURS = 20;        // a condition needs this many hours to be shown
const MIN_EXPECTED = 10;     // a species needs this many expected hours
const MORE = 1.25, LESS = 0.8;
const TOP = 8;
const TEMP_BIN = 5, TEMP_MIN_HOURS = 50, HEAT_SPECIES = 30, HEAT_MIN_EXPECTED = 3;

const r2 = x => Math.round(x * 100) / 100;

/** Index the hours and the detections once; every measure reads this. */
function index(read, dets) {
  const hours = read.map(({ date, hour, t, p, k, c }) => ({ date, hour, t, p, k, c, s: 0, det: 0 }));
  const hIdx = new Map();      // date -> index of each of its 24 hours, or nothing
  const strata = new Map();
  hours.forEach((h, i) => {
    let day = hIdx.get(h.date);
    if (!day) hIdx.set(h.date, day = []);
    day[h.hour] = i;
    const key = h.date.slice(0, 7) + '|' + h.hour;
    if (!strata.has(key)) strata.set(key, strata.size);
    h.s = strata.get(key);
  });
  const S = strata.size;
  const stratumHours = new Float64Array(S);
  for (const h of hours) stratumHours[h.s]++;

  // sci -> { sci, com, comDate, hours: [hourIndex], n, sc: detections and sum of confidence of each of these hours }
  const species = new Map();
  for (const d of dets) {
    const i = (hIdx.get(d.d) || [])[d.h];
    if (i === undefined) continue;
    hours[i].det += d.n;
    let sp = species.get(d.s);
    if (!sp) { sp = { sci: d.s, com: d.cn, comDate: d.d, hours: [], n: [], sc: [] }; species.set(d.s, sp); }
    if (d.d >= sp.comDate && d.cn) { sp.com = d.cn; sp.comDate = d.d; }
    // The detections come hour after hour: two names in one hour follow each other.
    const last = sp.hours.length - 1, at = last < 0 || sp.hours[last] < i ? -1 : sp.hours[last] === i ? last : sp.hours.indexOf(i);
    if (at < 0) { sp.hours.push(i); sp.n.push(d.n); sp.sc.push(d.sc); } else { sp.n[at] += d.n; sp.sc[at] += d.sc; }
  }
  // Presence and detections per stratum.
  const stratumDet = new Float64Array(S);
  for (const h of hours) stratumDet[h.s] += h.det;
  for (const sp of species.values()) {
    sp.perStratum = new Float64Array(S);
    for (const i of sp.hours) sp.perStratum[hours[i].s]++;
  }
  return { hours, species, S, stratumHours, stratumDet };
}

/** Hours of a condition: which (`is`), how many per stratum (`c`, of those in `in`), and in all. */
function condCounts(idx, test) {
  const c = new Float64Array(idx.S), is = new Uint8Array(idx.hours.length);
  let n = 0;
  idx.hours.forEach((h, i) => { if (test(h)) { is[i] = 1; c[h.s]++; n++; } });
  return { c, n, is, in: [...c.keys()].filter(s => c[s]) };
}

/** Station: detections in the condition's hours against the usual. */
function stationEffect(idx, cc) {
  let o = 0, e = 0;
  idx.hours.forEach((h, i) => { if (cc.is[i]) o += h.det; });
  for (const s of cc.in) e += cc.c[s] * idx.stratumDet[s] / idx.stratumHours[s];
  return { observed: Math.round(o), expected: Math.round(e), ratio: e > 0 ? r2(o / e) : null };
}

/** A species: hours heard in the condition against the usual. */
function speciesEffect(idx, sp, cc) {
  let o = 0, e = 0;
  for (const i of sp.hours) o += cc.is[i];
  for (const s of cc.in) if (sp.perStratum[s]) e += cc.c[s] * sp.perStratum[s] / idx.stratumHours[s];
  return { o, e };
}

function conditions(idx) {
  const out = [];
  for (const cond of CONDITIONS) {
    const cc = condCounts(idx, cond.test);
    if (cc.n < MIN_HOURS) { out.push({ key: cond.key, hours: cc.n, station: null, more: [], less: [] }); continue; }
    const station = stationEffect(idx, cc);
    const items = [];
    for (const sp of idx.species.values()) {
      const { o, e } = speciesEffect(idx, sp, cc);
      if (e < MIN_EXPECTED) continue;
      items.push({ sci: sp.sci, com: sp.com, heard: o, expected: Math.round(e * 10) / 10, ratio: r2(o / e) });
    }
    out.push({
      key: cond.key, hours: cc.n, station,
      more: items.filter(x => x.ratio >= MORE).sort((a, b) => b.ratio - a.ratio).slice(0, TOP),
      less: items.filter(x => x.ratio <= LESS).sort((a, b) => a.ratio - b.ratio).slice(0, TOP),
      species: items.length,
    });
  }
  return out;
}

/** Species × temperature, each cell compared with the usual at that season and hour. */
function temperature(idx) {
  const temps = idx.hours.map(h => h.t).filter(t => t != null);
  if (!temps.length) return { bins: [], species: [] };
  const lo = Math.floor(Math.min(...temps) / TEMP_BIN) * TEMP_BIN;
  const hi = Math.ceil((Math.max(...temps) + 0.001) / TEMP_BIN) * TEMP_BIN;
  const bins = [];
  for (let b = lo; b < hi; b += TEMP_BIN) {
    const test = h => h.t != null && h.t >= b && h.t < b + TEMP_BIN;
    const cc = condCounts(idx, test);
    if (cc.n < TEMP_MIN_HOURS) continue;
    bins.push({ lo: b, hi: b + TEMP_BIN, hours: cc.n, cc, station: stationEffect(idx, cc).ratio });
  }
  const top = [...idx.species.values()].sort((a, b) => b.hours.length - a.hours.length).slice(0, HEAT_SPECIES);
  const species = top.map(sp => ({
    sci: sp.sci, com: sp.com, hours: sp.hours.length,
    cells: bins.map(b => {
      const { o, e } = speciesEffect(idx, sp, b.cc);
      return e < HEAT_MIN_EXPECTED ? null : { heard: o, expected: Math.round(e * 10) / 10, ratio: r2(o / e) };
    }),
  }));
  return { bins: bins.map(({ lo, hi, hours, station }) => ({ lo, hi, hours, station })), species };
}

/**
 * Search: the hours matching the filters, with per species the detections,
 * the mean confidence and the hours heard against the usual.
 */
function search(idx, f, limit = 20) {
  const test = h =>
    (f.tempMin == null || (h.t != null && h.t >= f.tempMin)) && (f.tempMax == null || (h.t != null && h.t <= f.tempMax)) &&
    (f.precipMin == null || (h.p != null && h.p >= f.precipMin)) && (f.precipMax == null || (h.p != null && h.p <= f.precipMax)) &&
    (f.windMin == null || (h.k != null && h.k >= f.windMin)) && (f.windMax == null || (h.k != null && h.k <= f.windMax)) &&
    (f.hourMin == null || h.hour >= f.hourMin) && (f.hourMax == null || h.hour <= f.hourMax) &&
    (f.dateFrom == null || h.date >= f.dateFrom) && (f.dateTo == null || h.date <= f.dateTo) &&
    (!f.codes || f.codes.has(h.c));
  const cc = condCounts(idx, test);
  let detections = 0;
  const rows = [];
  for (const sp of idx.species.values()) {
    let n = 0, sc = 0;
    sp.hours.forEach((i, j) => { if (cc.is[i]) { n += sp.n[j]; sc += sp.sc[j]; } });
    if (!n) continue;
    detections += n;
    const { o, e } = speciesEffect(idx, sp, cc);
    rows.push({ sci_name: sp.sci, com_name: sp.com, detections: n, avg_conf: Math.round(sc / n * 1000) / 10,
      heard: o, expected: Math.round(e * 10) / 10, ratio: e >= 5 ? r2(o / e) : null });
  }
  rows.sort((a, b) => b.detections - a.detections);
  return { hours: cc.n, detections, species: rows.length, rows: rows.slice(0, limit) };
}

module.exports = { index, conditions, temperature, search, CONDITIONS, MIN_HOURS };
