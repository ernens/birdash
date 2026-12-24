'use strict';
/**
 * Home page (server/lib/home.js, server/lib/day-sound.js).
 *
 *   GET /api/home       the day so far against the same hour of the days
 *                       before, the news of the week, the sound of the day,
 *                       the birds of the day, the regulars still awaited, the
 *                       sun and the moon
 *   GET /api/home/news  the news alone, for the bell of every page
 */
const SunCalc = require('suncalc');
const home = require('../lib/home');
const daySound = require('../lib/day-sound');
const resultCache = require('../lib/result-cache');
const { raresOf } = require('./data');
const { localDateStr, localDateOffset, localTimeStr } = require('../lib/local-date');
const { confParam } = require('../lib/config');
const path = require('path');

const RULES = path.join(__dirname, '..', '..', 'config', 'detection_rules.json');
const ROWS = `SELECT d.Date as d, d.Sci_Name as s, d.Com_Name as c, d.Time as t, d.Model as m, d.Confidence as k, d.File_Name as f, d.Audio_Purged_At as gone, v.status as st
  FROM detections d LEFT JOIN vdb.validations v ON v.date = CAST(d.Date AS TEXT) AND v.time = CAST(d.Time AS TEXT) AND v.sci_name = d.Sci_Name
  WHERE d.Date BETWEEN ? AND ? AND d.Confidence >= ? ORDER BY d.Date, d.Time`;
const MOONS = ['new_moon', 'waxing_crescent', 'first_quarter', 'waxing_gibbous', 'full_moon', 'waning_gibbous', 'last_quarter', 'waning_crescent'];

function daysOf(rows) {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.d)) by.set(r.d, []); by.get(r.d).push(r); }
  return [...by].map(([date, l]) => ({ date, sp: home.bySpecies(l) }));
}

/** The days before today: they only change with a listen, which clears this cache. */
async function pastDays(db, today, conf) {
  const key = `home-past:${today}:${conf}`;
  let p = resultCache.get(key);
  if (p) return p;
  p = { times: [], week: [] };
  // Five days at a time: other requests get their turn.
  for (let n = home.SPAN; n > 0; n -= 5) {
    for (const d of daysOf(db.prepare(ROWS).all(localDateOffset(-n), localDateOffset(-Math.max(1, n - 4)), conf))) {
      p.times.push(home.timesOf(d.sp));
      if (d.date > localDateOffset(-home.WINDOW)) p.week.push(d);
    }
    await new Promise(r => setImmediate(r));
  }
  resultCache.set(key, p, 6 * 3600 * 1000);
  return p;
}

function earlier(db, conf) {
  const last = db.prepare('SELECT MAX(date) FROM daily_stats WHERE sci_name = ? AND date < ? AND max_conf >= ?').pluck();
  const since = db.prepare('SELECT COUNT(DISTINCT date) FROM daily_stats WHERE date > ? AND date < ?').pluck();
  const known = new Map();
  return (sci, date) => {
    const d = last.get(sci, date, conf);
    if (!d) return null;
    const k = d + '|' + date;
    if (!known.has(k)) known.set(k, since.get(d, date));
    return { last: d, away: known.get(k) };
  };
}

function outOfSeason(ctx, date) {
  const r = ((ctx.readJsonFile(RULES) || {}).rules || {}).out_of_season || {}, month = +date.slice(5, 7);
  return new Set(r.enabled === false ? [] : Object.entries(r.species_months || {}).filter(([, l]) => Array.isArray(l) && !l.includes(month)).map(([sci]) => sci));
}

async function compute(ctx, conf) {
  const today = localDateStr(), now = localTimeStr(), key = `home:${today}:${conf}`;
  const hit = resultCache.get(key);
  if (hit) return hit;
  const { db } = ctx, past = await pastDays(db, today, conf);
  const day = (daysOf(db.prepare(ROWS).all(today, today, conf))[0] || { sp: new Map() }).sp;
  const news = home.news([...past.week, { date: today, sp: day }], { before: earlier(db, conf), rare: new Set(day.size ? raresOf(ctx, today, conf).map(r => r.Sci_Name) : []), season: outOfSeason(ctx, today), past: past.times });
  // In the first hours there is little to listen to: the sound of the day before.
  const before = past.week[past.week.length - 1];
  const sound = daySound.pick(today, day) || (before && before.date === localDateOffset(-1) ? daySound.pick(before.date, before.sp) : null);
  const out = {
    date: today, now: now.slice(0, 5), conf, news, sound,
    day: home.reading(day, past.times, now), awaited: home.awaited(day, past.times),
    birds: [...day].map(([sci, x]) => ({ sci, com: x.com, n: x.list.length, last: x.list[x.list.length - 1].time })).sort((a, b) => b.n - a.n || (a.last < b.last ? 1 : -1)),
  };
  resultCache.set(key, out, 15 * 1000);
  return out;
}

async function sky(parseBirdnetConf) {
  const conf = await parseBirdnetConf().catch(() => ({})), lat = parseFloat(conf.LATITUDE), lon = parseFloat(conf.LONGITUDE), d = new Date();
  const moon = SunCalc.getMoonIllumination(d), out = { moon: { phase: MOONS[Math.round(moon.phase * 8) % 8], lit: Math.round(moon.fraction * 100) } };
  if (lat || lon) { const t = SunCalc.getTimes(d, lat, lon), hm = x => (isNaN(x) ? null : localTimeStr(x).slice(0, 5)); out.sunrise = hm(t.sunrise); out.sunset = hm(t.sunset); }
  return out;
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || (pathname !== '/api/home' && pathname !== '/api/home/news')) return false;
  const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  const conf = confParam(new URL(req.url, 'http://x').searchParams.get('conf'));
  compute(ctx, conf)
    .then(async h => send(200, pathname === '/api/home' ? { ...h, ...(await sky(ctx.parseBirdnetConf)) } : { date: h.date, news: h.news }))
    .catch(e => { console.error('[home]', e.message); send(500, { error: 'home failed' }); });
  return true;
}

let _timer = null;
/** Measures the clips of the day for its sound, every five minutes. */
function start(ctx) {
  const round = async () => {
    try {
      const conf = confParam(null), today = localDateStr();
      const day = daysOf(ctx.db.prepare(ROWS).all(today, today, conf))[0];
      if (day) await daySound.measure(today, day.sp, ctx.SONGS_DIR);
    } catch (e) { console.warn('[home]', e.message); }
    _timer = setTimeout(round, 5 * 60 * 1000); _timer.unref();
  };
  _timer = setTimeout(round, 90 * 1000); _timer.unref();
}
const stop = () => clearTimeout(_timer);

module.exports = { handle, start, stop, compute };
