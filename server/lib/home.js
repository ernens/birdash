'use strict';
/**
 * Home page: what is new, and how the day compares with the usual ones.
 *
 * - The day under way is compared with the same hour of the days before. A
 *   morning set against whole days says "fewer birds" every morning.
 * - News are species never heard before, back after a long silence, rare, out
 *   of season, or heard more than on any of the last thirty days. Absence is
 *   counted in recorded days: a station that was off heard nothing, which says
 *   nothing about the birds.
 * Everything counts moments (see today.js): BirdNET and Perch hearing the same
 * song make one. Rejected ones count nowhere.
 */
const { moments, bestOf } = require('./today');

const SPAN = 30;          // days that make "usual"
const USUAL_MIN = 7;      // recorded days needed to say what is usual
const WINDOW = 7;         // days news stay on the page
const BACK = 14;          // recorded days without a species before its return is news
const RECORD_MIN = 15;    // moments in a day before a record is worth telling
const AWAITED_SHARE = 2 / 3;
const AWAITED_MAX = 6;

/** Rows of one day { s, c, t, m, k, f, gone, st }, oldest first -> Map sci -> { com, list }. */
function bySpecies(rows) {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.s)) by.set(r.s, []); by.get(r.s).push(r); }
  const out = new Map();
  for (const [sci, l] of by) {
    const list = moments(l).filter(m => m.status !== 'rejected');
    if (list.length) out.set(sci, { com: l[l.length - 1].c, list });
  }
  return out;
}

/** What is kept of a past day: the times of each species. */
const timesOf = day => new Map([...day].map(([sci, x]) => [sci, { com: x.com, times: x.list.map(m => m.time) }]));

const sorted = l => [...l].sort((a, b) => a - b);
const median = l => { const s = sorted(l), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

/** Below the lowest fifth of the usual days, above the highest fifth, or as usual. */
function level(x, values) {
  const s = sorted(values), n = s.length, mid = median(s);
  if (x < s[Math.floor(n * .2)] && x < mid) return 'less';
  if (x > s[Math.ceil(n * .8) - 1] && x > mid) return 'more';
  return 'same';
}

/** past: Map sci -> { times } of each recorded day; now: 'HH:MM:SS'. */
function reading(today, past, now) {
  const species = today.size, n = [...today.values()].reduce((s, x) => s + x.list.length, 0), hours = Array(24).fill(0);
  for (const x of today.values()) for (const m of x.list) hours[+m.time.slice(0, 2)]++;
  const out = { species, moments: n, hours, usual: null };
  if (past.length < USUAL_MIN) return out;
  const usualHours = Array(24).fill(0), sp = [], mo = [];
  for (const d of past) {
    let a = 0, b = 0;
    for (const x of d.values()) {
      const upTo = x.times.filter(t => t <= now).length;
      if (upTo) { a++; b += upTo; }
      for (const t of x.times) usualHours[+t.slice(0, 2)] += 1 / past.length;
    }
    sp.push(a); mo.push(b);
  }
  out.usual = { days: past.length, species: Math.round(median(sp)), moments: Math.round(median(mo)), speciesLevel: level(species, sp), momentsLevel: level(n, mo), hours: usualHours.map(v => +v.toFixed(1)) };
  return out;
}

/** The regulars not heard yet today, with the time they usually start at. */
function awaited(today, past) {
  if (past.length < USUAL_MIN) return [];
  const by = new Map();
  for (const d of past) for (const [sci, x] of d) {
    if (today.has(sci)) continue;
    if (!by.has(sci)) by.set(sci, { sci, com: x.com, firsts: [] });
    by.get(sci).firsts.push(x.times[0]);
  }
  return [...by.values()].filter(s => s.firsts.length >= past.length * AWAITED_SHARE)
    .map(s => ({ sci: s.sci, com: s.com, days: s.firsts.length, of: past.length, usual: s.firsts.sort()[Math.floor(s.firsts.length / 2)].slice(0, 5) }))
    .sort((a, b) => (a.usual < b.usual ? -1 : 1)).slice(0, AWAITED_MAX);
}

/** The clip of a moment to play. */
function clipOf(date, m) {
  const r = m.rows.filter(x => x.file).sort((a, b) => b.conf - a.conf)[0];
  return r ? { date, time: r.time, file: r.file, conf: r.conf, model: r.model } : null;
}

/**
 * days: [{ date, sp: Map sci -> { com, list } }] of the window, oldest first,
 *       today last (its Map may be empty);
 * before(sci, date): { last, away } or null for a first time;
 * rare, season: Sets of sci for today; past: as in reading().
 * Newest facts first in weight: how unusual, less a little for each day gone,
 * less when it rests on one weak detection.
 */
function news(days, { before, rare = new Set(), season = new Set(), past = [] }) {
  const out = [], seen = new Set(), last = days.length - 1;
  days.forEach(({ date, sp }, i) => {
    for (const [sci, x] of sp) {
      if (seen.has(sci)) continue;       // its first day of the window decides
      seen.add(sci);
      const b = before(sci, date);
      let kind = !b ? 'first' : b.away >= BACK ? 'back' : null, from = i, score = kind === 'first' ? 100 : kind ? 20 + 60 * Math.min(b.away, 365) / 365 : 0;
      if (!kind) {
        const t = days[last].sp.get(sci);
        if (!t) continue;
        from = last;
        const best = Math.max(0, ...past.map(d => (d.get(sci) ? d.get(sci).times.length : 0)));
        if (rare.has(sci)) { kind = 'rare'; score = 50; }
        else if (season.has(sci)) { kind = 'season'; score = 45; }
        else if (past.length >= USUAL_MIN && t.list.length >= RECORD_MIN && t.list.length > best) { kind = 'record'; score = 30; }
        else continue;
      }
      const heard = days.slice(from).filter(d => d.sp.has(sci)), latest = heard[heard.length - 1];
      const all = heard.flatMap(d => d.sp.get(sci).list.map(m => ({ ...m, date: d.date })));
      const best = bestOf(all), confirmed = all.some(m => m.status === 'confirmed'), conf = Math.max(...best.rows.map(r => r.conf));
      score += (confirmed ? 15 : 0) - (conf < .8 ? 15 : 0) - (all.length === 1 ? 10 : 0) - 8 * (last - days.indexOf(latest));
      out.push({
        kind, sci, com: x.com, since: days[from].date, time: heard[0].sp.get(sci).list[0].time, latest: latest.date,
        times: latest.sp.get(sci).list.map(m => m.time.slice(0, 5)), n: all.length,
        ...(b && { away: b.away, last: b.last }), confirmed, clip: clipOf(best.date, best), score: +score.toFixed(1),
        moment: { date: best.date, times: [...new Set(best.rows.map(r => r.time))], status: best.status },
      });
    }
  });
  return out.sort((a, b) => b.score - a.score || (a.sci < b.sci ? -1 : 1));
}

module.exports = { SPAN, WINDOW, BACK, bySpecies, timesOf, level, reading, awaited, news, clipOf };
