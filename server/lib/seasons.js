'use strict';
/**
 * One season of the station, told species by species.
 *
 * Seasons are the meteorological ones; a winter is named by the year it
 * starts in: winter 2026 runs from 1 December 2026 to the end of February.
 * A season under way is compared with the same dates of the other years.
 *
 * Arrivals and departures are those of lib/phenology.js: a settled presence,
 * not the first detection of the year. A date next to a gap in the
 * recordings, or to a change of the species list, is kept but not trusted.
 */
const { signature } = require('./detectors');
const { _addDays: addDays } = require('./trends');
const { trustOf, kindOf } = require('./biodiversity');
const { frozenAt } = require('./species-list');

const ORDER = ['spring', 'summer', 'autumn', 'winter'];
const START = { spring: '03-01', summer: '06-01', autumn: '09-01', winter: '12-01' };
const FULL = 0.6;          // share of the days a season needs to be compared
const STILL = 14;          // a species heard that recently has not left
const AHEAD = 45, BEHIND = 60;   // days around today in which a species is expected
const LATE = 7;
const SURE_MIN = 2;        // sure years behind an "earlier" or a "later"
const AGREE = 45, SAME = 60; // days: sure years that far apart, or that far off, are not one habit
const NEW_AFTER = 30;      // first days of a station: every species is new
const T = d => Date.parse(d + 'T12:00:00Z') / 86400000;
const r1 = x => Math.round(x * 10) / 10;

const keyOf = x => `${x.season}-${x.year}`;
function parse(key) {
  const m = /^(spring|summer|autumn|winter)-(\d{4})$/.exec(key || '');
  return m ? { season: m[1], year: +m[2] } : null;
}
function shift({ season, year }, n) {
  const i = year * 4 + ORDER.indexOf(season) + n;
  return { season: ORDER[((i % 4) + 4) % 4], year: Math.floor(i / 4) };
}
function current(today) {
  const y = +today.slice(0, 4), md = today.slice(5);
  if (md < START.spring) return { season: 'winter', year: y - 1 };
  return { season: [...ORDER].reverse().find(s => md >= START[s]), year: y };
}
/** First and last day; the end of February follows the leap years. */
function range(x) {
  const next = shift(x, 1);
  return { from: `${x.year}-${START[x.season]}`, to: addDays(`${next.year}-${START[next.season]}`, -1) };
}

/** A season as recorded: until `days` days after its start, when given. */
function measure(idx, x, length) {
  const { from, to } = range(x), end = length == null ? to : [to, addDays(from, length - 1)].sort()[0];
  const dates = idx.dates.filter(d => d >= from && d <= end), sp = new Map();
  let sum = 0;
  for (const d of dates) { const s = idx.days.get(d).sp; sum += s.size; for (const k of s) sp.set(k, (sp.get(k) || 0) + 1); }
  return { ...x, key: keyOf(x), from, to: end, possible: T(end) - T(from) + 1, days: dates.length, dates, sp, species: sp.size,
    perDay: dates.length ? r1(sum / dates.length) : null, kind: dates.length ? kindOf(idx, dates) : null, frozen: frozenAt(idx.lists, from) };
}

/** Why two seasons cannot be compared, [] when they can. */
function against(a, b) {
  if (!b.days) return ['none'];
  const why = [];
  if (a.kind !== b.kind) why.push('detectors');
  if (a.days < a.possible * FULL || b.days < b.possible * FULL) why.push('days');
  if (a.frozen || b.frozen) why.push('list');
  return why;
}

/** Days from the same month and day of another year, between -182 and 182. */
function offset(date, other) {
  const plain = d => T('2023-' + (d.slice(5) === '02-29' ? '02-28' : d.slice(5)));
  return ((plain(other) - plain(date) + 182 + 365) % 365) - 182;
}
const median = l => { const s = [...l].sort((a, b) => a - b), n = s.length; return Math.round((s[(n - 1) >> 1] + s[n >> 1]) / 2); };

/** Arrivals or departures of the season, each with those of the other years. */
function moves(idx, phen, side, from, to, checks, days, today) {
  // Still there two weeks ago: it may not have left.
  const over = s => s[side] && (side === 'arrival' || T(today) - T(s[side].date) > STILL), out = [];
  for (const [sci, ph] of phen) {
    if (ph.status !== 'seasonal') continue;
    const all = ph.seasons.filter(over), mine = all.find(s => s[side].date >= from && s[side].date <= to);
    if (!mine) continue;
    const with_ = d => signature(idx.days.get(d).fam), m = mine[side];
    const years = all.filter(s => s !== mine).map(s => ({ label: s.label, date: s[side].date, unsure: s[side].unsure, list: s[side].list, off: offset(m.date, s[side].date), alike: with_(s[side].date) === with_(m.date) }));
    // Perch and BirdNET V3 hear a species earlier and longer: only alike years tell.
    const sure = years.filter(y => !y.unsure && y.alike), off = sure.map(y => y.off), usual = off.length ? median(off) : 0;
    const told = !m.unsure && off.length >= SURE_MIN && Math.max(...off) - Math.min(...off) <= AGREE && Math.abs(usual) <= SAME;
    out.push({ sci, com: idx.species.get(sci).com, date: m.date, unsure: m.unsure, list: m.list, years,
      shift: told ? -usual + 0 : null, sure: sure.length,
      days: days.get(sci) || 0, trust: trustOf(checks.get(sci)) });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.sci.localeCompare(b.sci)));
}

/** Seasonal species whose usual arrival is near or past, and not back yet. */
function expected(idx, phen, today, checks) {
  const out = [];
  for (const [sci, ph] of phen) {
    // Never right when listened to: nothing to wait for.
    if (ph.status !== 'seasonal' || !ph.typicalArrival || trustOf(checks.get(sci)) === 'doubted') continue;
    const at = [-1, 0, 1].map(k => `${+today.slice(0, 4) + k}-${ph.typicalArrival}`).sort((a, b) => Math.abs(T(a) - T(today)) - Math.abs(T(b) - T(today)))[0];
    const wait = T(at) - T(today);
    if (wait > AHEAD || wait < -BEHIND) continue;
    if (ph.seasons.some(s => s.arrival && T(s.arrival.date) > T(at) - 120 && s.arrival.date <= today)) continue;
    out.push({ sci, com: idx.species.get(sci).com, date: at, late: wait < -LATE, sure: ph.seasons.filter(s => s.arrival && !s.arrival.unsure).length, last: idx.species.get(sci).last, trust: trustOf(checks.get(sci)) });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * The whole report. phen: sci -> phenology.build(); checks: sci -> listens.
 * x: { season, year }; today: 'YYYY-MM-DD'.
 */
function report(idx, phen, checks, x, today) {
  const now = current(today), full = range(x), running = keyOf(now) === keyOf(x);
  const length = running ? T(today) - T(full.from) + 1 : null;
  const me = measure(idx, x, length), before = measure(idx, { ...x, year: x.year - 1 }, length), why = against(me, before);
  const first = idx.first ? current(idx.first) : now;
  const seasons = [];
  for (let s = first; keyOf(s) !== keyOf(shift(now, 1)) && seasons.length < 400; s = shift(s, 1)) { const r = range(s); if (idx.dates.some(d => d >= r.from && d <= r.to)) seasons.push(keyOf(s)); }
  const years = [];
  for (let y = first.year - 1; y <= now.year; y++) { const m = measure(idx, { ...x, year: y }, length); if (m.days) years.push(m); }
  const strip = ({ dates: _d, sp: _s, ...m }) => m;
  const isNew = s => { const f = idx.species.get(s).first; return f >= me.from && f <= me.to && T(f) - T(idx.first) >= NEW_AFTER; };
  const card = s => ({ sci: s, com: idx.species.get(s).com, days: me.sp.get(s) || 0, trust: trustOf(checks.get(s)) });
  return {
    key: keyOf(x), season: x.season, year: x.year, from: full.from, to: full.to, today, running, first: idx.first, seasons, current: keyOf(now),
    prev: seasons[seasons.indexOf(keyOf(x)) - 1] || null, next: seasons[seasons.indexOf(keyOf(x)) + 1] || null,
    me: strip(me), before: strip(before), why, lists: idx.lists || [],
    arrivals: moves(idx, phen, 'arrival', me.from, me.to, checks, me.sp, today),
    departures: moves(idx, phen, 'departure', me.from, me.to, checks, me.sp, today),
    expected: running ? expected(idx, phen, today, checks) : [],
    years: years.map(m => ({ ...strip(m), why: m.year === x.year ? [] : against(me, m) })),
    species: [...me.sp.keys()].map(s => ({ ...card(s), share: r1(100 * me.sp.get(s) / me.days), before: before.days ? r1(100 * (before.sp.get(s) || 0) / before.days) : null }))
      .sort((a, b) => b.days - a.days || a.sci.localeCompare(b.sci)),
    fresh: [...me.sp.keys()].filter(isNew).map(s => ({ ...card(s), date: idx.species.get(s).first })).sort((a, b) => b.days - a.days || (a.date < b.date ? -1 : 1)),
    best: me.dates.map(d => ({ date: d, species: idx.days.get(d).sp.size })).sort((a, b) => b.species - a.species || (a.date < b.date ? -1 : 1)).slice(0, 5),
  };
}

module.exports = { ORDER, keyOf, parse, shift, current, range, measure, against, offset, moves, expected, report };
