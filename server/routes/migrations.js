'use strict';
/**
 * Migrations around the station (server/lib/migration.js and migration-data.js).
 *
 *   GET /api/migrations       what passes now, what comes, who is here for the
 *                             season, and the year of each species against the
 *                             weeks the station heard it
 *   GET /api/migrations/news  the passages and arrivals that begin, for the
 *                             header and the home page: { events: [] } most days
 */
const M = require('../lib/migration');
const store = require('../lib/migration-data');
const resultCache = require('../lib/result-cache');
const { localDateStr } = require('../lib/local-date');
const { displayConfidence } = require('../lib/config');

const KNOWN = 3;            // days heard here, ever, for a species to be announced
const BEFORE = 10, AFTER = 7;   // days around the start of a passage in which it is news
const day = d => Date.parse(d + 'T12:00:00Z') / 864e5;

/**
 * The next days, for the wind: [{ date, dir, wind, rain }]; empty as long as it
 * is not known. Nobody waits for the forecast: it is asked on the side, and the
 * next answer has it. One that cannot be read leaves the last one.
 */
const WIND_MS = 3 * 3600 * 1000, AGAIN_MS = 30 * 60 * 1000;
let _wind = { at: 0, until: 0, days: [] }, _asking = null;
function askWind(lat, lon, get = fetch) {
  if (_asking || Date.now() < _wind.until) return _asking || Promise.resolve();
  return _asking = (async () => {
    try {
      const r = await get(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=wind_speed_10m_max,wind_direction_10m_dominant,precipitation_sum&forecast_days=5&timezone=auto`, { signal: AbortSignal.timeout(8000) });
      const d = (await r.json()).daily;
      _wind = { at: Date.now(), until: Date.now() + WIND_MS, days: d.time.map((date, i) => ({ date, dir: d.wind_direction_10m_dominant[i], wind: d.wind_speed_10m_max[i], rain: d.precipitation_sum[i] })) };
    } catch { _wind.until = Date.now() + AGAIN_MS; } finally { _asking = null; }
  })();
}
/** What is known of the wind from this day on. */
const windAhead = today => _wind.days.filter(d => d.date >= today);

/** sci → sorted days heard at the station's threshold or above, rejected detections left out. */
function heardDays(db, conf = displayConfidence()) {
  const by = new Map();
  // The daily figures are kept at 70 % only; another threshold reads the detections themselves.
  const rows = Math.abs(conf - 0.7) < 1e-9
    ? db.prepare('SELECT date AS d, sci_name AS s, com_name AS c FROM daily_stats WHERE count_07 > 0 ORDER BY date').all()
    : db.prepare('SELECT Date AS d, Sci_Name AS s, MAX(Com_Name) AS c FROM active_detections WHERE Confidence >= ? GROUP BY Date, Sci_Name ORDER BY Date').all(conf);
  for (const r of rows) {
    if (!by.has(r.s)) by.set(r.s, { com: r.c, days: [] });
    const x = by.get(r.s); x.com = r.c; x.days.push(r.d);
  }
  return by;
}

/**
 * data: the calendar; heard: heardDays(); today 'YYYY-MM-DD'; wind: windAhead()
 */
function view(data, heard, today, wind = []) {
  const w = M.weekOf(today), year = +today.slice(0, 4), { lat, lon } = data, now = [], soon = [], here = [], calendar = [];
  const recorded = Array(M.WEEKS).fill(0);
  for (const d of new Set([...heard.values()].flatMap(h => h.days))) recorded[M.weekOf(d)]++;
  for (const [sci, s] of Object.entries(data.species)) {
    const y = M.yearOf(s);
    if (!y) continue;
    const h = heard.get(sci) || { com: sci, days: [] }, per = Array(M.WEEKS).fill(0);
    for (const d of h.days) per[M.weekOf(d)]++;
    const last = h.days[h.days.length - 1] || null, curve = M.curveOf(s).map(v => Math.round(v * 100));
    const base = { sci, com: h.com, days: h.days.length, last };
    const season = y.stay ? M.staySeason(y.stay, lat) : null;
    const events = y.events.map(e => {
      const sp = M.seasonOf(e.peak, lat), spread = e.kind === 'passage' ? M.spreadOf(s.years, e) : null;
      return { id: `${sci}|${e.kind}|${e.from}`, kind: e.kind, season: e.kind === 'passage' ? sp : season, towards: e.kind === 'passage' && sp ? ((sp === 'spring') === lat > 0 ? 'north' : 'south') : null,
        from: M.dayOf(e.from), to: M.dayOf(e.to), peak: M.dayOf(e.peak), spread: spread && spread.first !== spread.last ? { first: M.dayOf(spread.first), last: M.dayOf(spread.last) } : null, _e: e };
    });
    calendar.push({ ...base, curve, heard: per.map((n, i) => (n / Math.max(1, recorded[i]) >= 0.05 ? (M.oddWeek(s, i) ? 2 : 1) : 0)), events: events.map(({ _e, ...e }) => e), stay: y.stay ? { season, from: M.dayOf(y.stay.from), to: M.dayOf(y.stay.to) } : null });
    let told = false;
    for (const { _e, ...e } of events) {
      const st = M.stateOf(_e, w);
      if (!st) continue;
      // The year in which it begins: a passage of October seen from January began the year before.
      const starts = st.state === 'soon' ? (_e.from < w ? year + 1 : year) : (_e.from > w ? year - 1 : year), inDays = Math.round(day(`${starts}-${e.from}`) - day(today));
      const first = e.kind === 'departure' ? null : M.firstOf(h.days, _e, starts), before = e.kind === 'departure' || !first ? null : M.firstOf(h.days, _e, starts - 1);
      const item = { ...base, ...e, id: `${starts}|${e.id}`, inDays, inWeeks: st.inWeeks, first, before: before && before.date, good: e.kind === 'passage' && inDays <= BEFORE ? M.goodDays(sci, e.season, lat, lon, wind) : [],
        score: (e.kind === 'departure' ? 0 : 2) + Math.min(1, h.days.length / 30) + Math.log10(s.n) / 5 + (e.kind === 'passage' ? .6 : 0) + (last && day(today) - day(last) <= 2 ? .5 : 0) - st.inWeeks * .25 };
      (st.state === 'now' ? now : soon).push(item); told = told || st.state === 'now';
    }
    if (!told && y.stay && M.inside(w, y.stay.from, y.stay.to) && season) { const end = events.find(e => e.kind === 'departure'); here.push({ ...base, season, until: end ? end.from : M.dayOf(y.stay.to) }); }
  }
  const byScore = (a, b) => b.score - a.score || a.sci.localeCompare(b.sci);
  now.sort(byScore); soon.sort((a, b) => a.inWeeks - b.inWeeks || byScore(a, b)); here.sort((a, b) => b.days - a.days);
  calendar.sort((a, b) => b.days - a.days || a.sci.localeCompare(b.sci));
  return { date: today, week: w, now, soon, here, calendar };
}

/** What begins: a few days before or after its first week, for a species heard here before. */
const newsOf = v => [...v.now, ...v.soon].filter(e => e.kind !== 'departure' && e.days >= KNOWN && e.inDays <= BEFORE && e.inDays >= -AFTER).sort((a, b) => b.score - a.score);

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || (pathname !== '/api/migrations' && pathname !== '/api/migrations/news')) return false;
  const news = pathname.endsWith('/news'), send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }); res.end(JSON.stringify(o)); };
  (async () => {
    try {
      const data = store.current();
      if (!data) {
        if (news) return send(200, { events: [] });
        const place = store.placeOf(await ctx.parseBirdnetConf());
        return send(200, { state: !place ? 'no_place' : store.making() ? 'making' : 'waiting' });
      }
      askWind(data.lat, data.lon);
      const today = localDateStr(), key = `migrations:${today}:${data.at}:${displayConfidence()}:${_wind.at}`;
      let v = resultCache.get(key);
      if (!v) { v = view(data, heardDays(ctx.db), today, windAhead(today)); resultCache.set(key, v, 10 * 60 * 1000); }
      if (news) return send(200, { events: newsOf(v).map(({ sci, com, id, kind, season, towards, from, to, inDays, good, first }) => ({ sci, com, id, kind, season, towards, from, to, inDays, good, first })) });
      send(200, { state: 'ready', made: data.at.slice(0, 10), radius: data.radius, from: data.from, to: data.to, reports: data.reports, model: data.model, ...v });
    } catch (e) { console.error('[migrations]', e.message); send(500, { error: 'failed' }); }
  })();
  return true;
}

module.exports = { handle, view, newsOf, heardDays, askWind, windAhead, warm() { const d = store.current(); return d ? askWind(d.lat, d.lon) : null; }, start: store.start, stop: store.stop };
