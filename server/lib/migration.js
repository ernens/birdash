'use strict';
/**
 * Reads migrations in two curves of 48 weeks (four a month, BirdNET's own
 * calendar) for a species around the station:
 *
 *   seen   its share of the birds people reported each week (GBIF, ten years
 *          within about 100 km), 0 to 100, 100 being its best week. Good at
 *          the birds that pass; blurred for those that stay, since a flock of
 *          August weighs more than the first swallow of March;
 *   model  what the geographic model of BirdNET expects each week, 0 to 100
 *          (a chance, not a share). Good at arrivals and departures; nearly
 *          flat for a bird that is rare here and only passes.
 *
 * No date to the day comes out of this: weeks, said as early, mid or late in a
 * month, and from one year to the next what really varied.
 */
const WEEKS = 48;
const at = w => ((w % WEEKS) + WEEKS) % WEEKS;
const span = (a, b) => at(b - a) + 1;                      // weeks from a to b, both included
const inside = (w, a, b) => at(w - a) < span(a, b);
/** Week 0 to 47 of a local date 'YYYY-MM-DD'. */
const weekOf = d => (+d.slice(5, 7) - 1) * 4 + Math.min(3, Math.floor((+d.slice(8, 10) - 1) / 7));
/** First day of a week, 'MM-DD'. */
const dayOf = w => String(Math.floor(at(w) / 4) + 1).padStart(2, '0') + '-' + String(at(w) % 4 * 7 + 1).padStart(2, '0');

const FAINT = 15;          // % of chance under which the model says little of a species here
const DIP = 0.5;           // two peaks are two passages when the valley is under half of the smaller
const PASS = 11;           // weeks: a longer presence is a stay, not a passage

/** The curve that tells this species best, 0 to 1. */
function curveOf({ seen, model }) {
  const top = l => Math.max(...l), low = l => Math.min(...l) / (top(l) || 1);
  // Common here all year: what goes up and down is how much it is noticed.
  if (model && top(model) >= 50 && low(model) >= 0.5) return null;
  const m = model && top(model) >= FAINT && low(model) <= 0.3 ? model : null;
  const s = seen && top(seen) > 0 && low(seen) <= 0.2 ? seen : null;
  const c = m || s;
  return c ? c.map(v => v / top(c)) : null;
}

/**
 * Whether a species migrates here, as far as both curves tell: it is missing
 * for part of the year, and not only less noticed. Settled on the 151 species
 * reported around a station of the Belgian Ardennes; the birds that stay but
 * are counted in the gardens in January (tree sparrow, collared dove) or fall
 * silent in summer (dunnock, greenfinch) are left out, and with them a few that
 * migrate in part (stock dove, lapwing).
 */
function migrates({ seen, model }) {
  const s = Math.min(...seen);
  if (!model) return s <= 3;
  const top = Math.max(...model), low = top ? Math.min(...model) / top : 1;
  return (s <= 4 && low <= 0.35 && (low <= 0.25 || top >= 8)) || (s <= 11 && low <= 0.25 && top >= 5);
}

/** Peaks of a circular curve, those of one same rise counted once: [week]. */
function peaksOf(c) {
  const ups = [...c.keys()].filter(w => c[w] >= 0.3 && c[w] >= c[at(w - 1)] && c[w] > c[at(w + 1)]).sort((a, b) => c[b] - c[a]), out = [];
  const valley = (a, b) => { let v = 1; for (let i = a; i !== b; i = at(i + 1)) v = Math.min(v, c[i]); return v; };
  for (const w of ups) if (out.every(p => Math.max(valley(p, w), valley(w, p)) <= DIP * Math.min(c[p], c[w]))) out.push(w);
  return out.sort((a, b) => a - b);
}

/**
 * What a species does in a year here: null for one that hardly moves.
 * → { events: [{ kind: 'passage'|'arrival'|'departure', from, to, peak }],
 *     stay: { from, to } | null }   in weeks, circular
 */
function yearOf(curves) {
  const c = curveOf(curves);
  if (!c) return null;
  const peaks = peaksOf(c), events = [];
  let stay = null;
  if (!peaks.length) return null;
  for (const p of peaks) {
    // Down on each side to the bottom of the valley.
    const slope = dir => { let best = p; for (let n = 1; n < WEEKS; n++) { const i = at(p + dir * n); if (peaks.length > 1 && peaks.includes(i)) break; if (c[i] <= c[best]) best = i; if (c[i] < 0.02) break; } return best; };
    const a = slope(-1), b = slope(1);
    // From the foot of the slope, the first week over a share of the height.
    const cross = (from, dir, lim) => { let i = from; while (i !== p && c[i] < lim) i = at(i + dir); return i; };
    const lift = (foot, share) => c[foot] + share * (c[p] - c[foot]);
    const first = cross(a, 1, lift(a, 0.15)), last = cross(b, -1, lift(b, 0.15));
    const up = cross(a, 1, lift(a, 0.35)), down = cross(b, -1, lift(b, 0.35));
    // A bird that only passes leaves again; one alone in its year and here at
    // midsummer or midwinter stays.
    const stays = span(up, down) > PASS || (peaks.length === 1 && (inside(23, first, last) || inside(47, first, last)));
    // At its most in midwinter: moved by the cold or fed on a pond, not on its way.
    if (!stays && inside(p, 45, 2)) continue;
    if (!stays) { events.push({ kind: 'passage', from: up, to: down, peak: p }); continue; }
    // Its usual level while it is here, not its best week: winterers peak as they arrive.
    const here = []; for (let i = first, n = 0; n < span(first, last); n++, i = at(i + 1)) here.push(c[i]);
    const level = 0.6 * here.sort((x, y) => x - y)[here.length >> 1], settled = cross(first, 1, level), leaving = cross(last, -1, level);
    events.push({ kind: 'arrival', from: first, to: settled, peak: settled }, { kind: 'departure', from: leaving, to: last, peak: leaving });
    if (!stay || span(settled, leaving) > span(stay.from, stay.to)) stay = { from: settled, to: leaving };
  }
  // A lark that stops singing in July has not left: what comes back within
  // three months was still there.
  const passages = events.filter(e => e.kind === 'passage');
  for (const e of [...events]) {
    // The same the other way round: what stays after a passage came with it.
    if ((e.kind === 'departure' && passages.some(x => at(x.from - e.to) <= 12)) || (e.kind === 'arrival' && passages.some(x => at(e.from - x.to) <= 12))
      // Midsummer is no time to pass: those are the birds of the place.
      || (e.kind === 'passage' && events.length > 1 && [21, 22, 23, 24, 25].includes(e.peak))) events.splice(events.indexOf(e), 1);
  }
  // Gone less than three months in summer: silent while it moults, not away.
  if (stay && !passages.length && stay.to !== stay.from) {
    const back = events.find(e => e.kind === 'arrival'), out = events.find(e => e.kind === 'departure');
    if (back && out && at(back.from - out.to) < 12 && inside(31, out.to, back.from)) return null;
  }
  if (!events.length) return null;
  return { events: events.sort((x, y) => x.from - y.from), stay };
}

/** 'spring' or 'autumn' for the hemisphere; null near the equator, where neither means much. */
function seasonOf(w, lat) {
  if (Math.abs(lat) < 12) return null;
  const north = inside(at(w), 4, 23);              // February to June
  return (lat > 0) === north ? 'spring' : 'autumn';
}
/** Whether a stay is that of summer or of winter: the solstice nearest to its middle. */
function staySeason(stay, lat) {
  if (Math.abs(lat) < 12) return null;
  const mid = at(stay.from + (span(stay.from, stay.to) >> 1)), far = w => Math.min(at(mid - w), at(w - mid));
  return (far(23) < far(47)) === lat > 0 ? 'summer' : 'winter';
}

const SOON = 8;            // weeks ahead
/** What an event is on a given week: { state: 'now'|'soon', inWeeks } or null. */
function stateOf(e, w) {
  if (inside(w, e.from, e.to)) return { state: 'now', inWeeks: 0 };
  const n = at(e.from - w);
  return n <= SOON ? { state: 'soon', inWeeks: n } : null;
}

/** Whether a species has nothing to do here that week, for both curves. A curve that is missing or knows nothing of it says nothing. */
const ODD_SEEN = 3, ODD_MODEL = 2;
function oddWeek({ seen, model }, w) {
  if (!seen || !model) return false;
  return seen[w] <= ODD_SEEN && model[w] <= ODD_MODEL;
}

/**
 * How the middle of a passage moves from year to year.
 * years: [[48 numbers]] shares of each year → { first, last } weeks, or null
 * when fewer than five years say something.
 */
function spreadOf(years, e, min = 0) {
  const mids = [];
  for (const y of years) {
    const l = []; for (let i = at(e.from - 2), n = 0; n < span(e.from, e.to) + 4; n++, i = at(i + 1)) l.push([n, y[i]]);
    const sum = l.reduce((s, x) => s + x[1], 0);
    if (sum <= min) continue;
    let k = 0; mids.push(l.find(x => (k += x[1]) >= sum / 2)[0]);
  }
  if (mids.length < 5) return null;
  return { first: at(e.from - 2 + Math.min(...mids)), last: at(e.from - 2 + Math.max(...mids)) };
}

/**
 * The first sure hearing of a season against the usual weeks.
 * heard: sorted 'YYYY-MM-DD'. Sure: a second day within the ten that follow,
 * after a silence of a month or more.
 * → { date, is: 'early'|'usual'|'late' } or null
 */
function firstOf(heard, e, year) {
  const t = d => Date.parse(d + 'T12:00:00Z') / 864e5, from = t(`${year}-${dayOf(e.from)}`), to = t(`${year}-${dayOf(e.to)}`) + 7 + (e.to < e.from ? 365 : 0);
  const days = heard.map(t);
  for (let i = 0; i < days.length - 1; i++) {
    if (days[i] < from - 28 || days[i] > to + 42) continue;
    if (days[i + 1] - days[i] > 10) continue;
    // Not an arrival when it was already there.
    if (i && days[i] - days[i - 1] < 30) return null;
    return { date: heard[i], is: days[i] < from - 3 ? 'early' : days[i] > to + 3 ? 'late' : 'usual' };
  }
  return null;
}

/**
 * Days with a wind that helps, for the only bird where ten years of reports
 * showed that it counts: the common crane between the Baltic and France. With
 * the wind, the days of strong passage are found 40 times out of 100 instead of
 * 32 in spring, 27 instead of 12 in autumn; skylark, redwing, wood pigeon: no
 * difference. It tells good days, never a new date.
 */
const WIND = [{ sci: 'Grus grus', box: [43, 55, -2, 16], from: { spring: 225, autumn: 45 } }];
function goodDays(sci, season, lat, lon, days) {
  const r = WIND.find(x => x.sci === sci && lat >= x.box[0] && lat <= x.box[1] && lon >= x.box[2] && lon <= x.box[3]);
  if (!r || !r.from[season]) return [];
  return days.filter(d => Math.abs(((d.dir - r.from[season] + 540) % 360) - 180) <= 60 && d.wind >= 8 && d.wind <= 45 && d.rain < 3).map(d => d.date);
}

module.exports = { WEEKS, SOON, at, span, inside, weekOf, dayOf, curveOf, migrates, peaksOf, yearOf, seasonOf, staySeason, stateOf, oddWeek, spreadOf, firstOf, goodDays };
