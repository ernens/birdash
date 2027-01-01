'use strict';
/**
 * Timeline route — /api/timeline?date=YYYY-MM-DD
 *
 * Picks the day's remarkable moments and adds astronomy (sun, twilights,
 * moon) and a density of detections per half hour.
 *
 * Since 1.90.0:
 * - one event per species, carrying all its tags (rare, first of the
 *   year, return…); its time and recording come from the SAME detection:
 *   the first one for "first" kinds (nocturnal, first diurnal, first of
 *   the year, dawn chorus), the best one for the others. (Before, the time
 *   was MIN(Time) and the file came from another row.)
 * - rarity follows the home page rule (server/lib/local-rarity.js);
 * - no server-side clusters: the page places every marker at its own time;
 * - sunrise/sunset carry `astroKind`, the page translates the label.
 *
 * Every query is scoped to one date (indexed) or reads daily_stats; the
 * whole route takes 20 to 30 ms on Bird.
 */
const SunCalc = require('suncalc');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const TIMELINE_TTL_TODAY = 60 * 1000;       // 1 min for today (cleared on mutation anyway)
const TIMELINE_TTL_PAST  = 60 * 60 * 1000;  // 60 min for past dates
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const resultCache = require('../lib/result-cache');
const { rarityContext, checkLocalRarity } = require('../lib/local-rarity');

// Tag order: the first tag present is the event's main type (colour, filter).
const TAG_ORDER = ['rare', 'out_of_season', 'nocturnal', 'firstyear', 'firstday', 'best',
  'species_return', 'activity_spike', 'dawn_chorus', 'top_species'];
const PRIORITY = { rare: 1, out_of_season: 1, nocturnal: 1, firstyear: 1, firstday: 1, best: 1,
  species_return: 2, activity_spike: 3, dawn_chorus: 3, top_species: 3 };

const hms = t => String(t || '').slice(0, 8);
function decimal(t) {
  const [h, m, s] = hms(t).split(':').map(Number);
  return (h || 0) + (m || 0) / 60 + (s || 0) / 3600;
}

function buildTimeline(db, dateStr, opts) {
  const { minConf, maxEvents, lat, lon, ebirdFreq, rules, now } = opts;
  const isToday = dateStr === (now || new Date()).toLocaleDateString('sv-SE');
  const hasGPS = lat !== 0 || lon !== 0;

  // ── Astronomy ──
  let astronomy = null;
  if (hasGPS) {
    const d = new Date(dateStr + 'T12:00:00Z');
    const times = SunCalc.getTimes(d, lat, lon);
    const moon = SunCalc.getMoonIllumination(d);
    const toDecimal = dt => (dt && !isNaN(dt)) ? dt.getHours() + dt.getMinutes() / 60 + dt.getSeconds() / 3600 : null;
    const fmt = dt => (dt && !isNaN(dt)) ? dt.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' }) : null;
    astronomy = {
      astronomicalDawn: toDecimal(times.nightEnd), nauticalDawn: toDecimal(times.nauticalDawn),
      civilDawn: toDecimal(times.dawn), sunrise: toDecimal(times.sunrise), solarNoon: toDecimal(times.solarNoon),
      sunset: toDecimal(times.sunset), civilDusk: toDecimal(times.dusk), nauticalDusk: toDecimal(times.nauticalDusk),
      astronomicalDusk: toDecimal(times.night), moonPhase: moon.phase, moonIllumination: moon.fraction,
      sunriseStr: fmt(times.sunrise), sunsetStr: fmt(times.sunset),
    };
  }
  const sunriseStr = astronomy ? astronomy.sunriseStr : '06:30';
  const sunriseDec = astronomy ? astronomy.sunrise : 6.5;

  // ── Day totals and density (48 half-hour slots) ──
  const statsRow = db.prepare(`
    SELECT COUNT(*) as totalDetections, COUNT(DISTINCT Com_Name) as totalSpecies
    FROM active_detections WHERE Date = ? AND Confidence >= ?
  `).get(dateStr, minConf);
  const density = db.prepare(`
    SELECT CAST(CAST(SUBSTR(Time,1,2) AS INT) * 2
             + CASE WHEN CAST(SUBSTR(Time,4,2) AS INT) >= 30 THEN 1 ELSE 0 END AS INT) as slot,
           COUNT(*) as count
    FROM active_detections WHERE Date = ? AND Confidence >= ?
    GROUP BY slot ORDER BY slot
  `).all(dateStr, minConf);

  // ── One line per species: its first and its best detection, and count ──
  // The two ROW_NUMBER()s pick whole rows, so time and file always match.
  const species = new Map();
  for (const r of db.prepare(`
    WITH d AS (
      SELECT Com_Name, Sci_Name, Time, Confidence, File_Name,
             ROW_NUMBER() OVER (PARTITION BY Com_Name ORDER BY Time ASC, Confidence DESC) AS rf,
             ROW_NUMBER() OVER (PARTITION BY Com_Name ORDER BY Confidence DESC, Time ASC) AS rb,
             COUNT(*) OVER (PARTITION BY Com_Name) AS n
      FROM active_detections WHERE Date = ? AND Confidence >= ?
    )
    SELECT * FROM d WHERE rf = 1 OR rb = 1
  `).all(dateStr, minConf)) {
    const sp = species.get(r.Com_Name) || { com: r.Com_Name, sci: r.Sci_Name, n: r.n, tags: new Set(), anchor: {} };
    const row = { time: hms(r.Time), conf: r.Confidence, file: r.File_Name };
    if (r.rf === 1) sp.first = row;
    if (r.rb === 1) sp.best = row;
    species.set(r.Com_Name, sp);
  }
  const tag = (sp, t, extra) => { sp.tags.add(t); if (extra) Object.assign(sp, extra); };

  // Earliest detection of each species inside a time range (whole row).
  // `night` selects before 06:00 or from 21:00; otherwise [from, to].
  const firstInRange = ({ night, from, to, onlySci }) => {
    const range = night ? "(Time < '06:00:00' OR Time >= '21:00:00')" : '(Time >= ? AND Time <= ?)';
    const ph = onlySci ? ` AND Sci_Name IN (${onlySci.map(() => '?').join(',')})` : '';
    return db.prepare(`
      WITH d AS (
        SELECT Com_Name, Time, Confidence, File_Name,
               ROW_NUMBER() OVER (PARTITION BY Com_Name ORDER BY Time ASC, Confidence DESC) AS rf
        FROM active_detections
        WHERE Date = ? AND Confidence >= ? AND ${range}${ph}
      )
      SELECT * FROM d WHERE rf = 1 ORDER BY Time
    `).all(dateStr, minConf, ...(night ? [] : [from, to]), ...(onlySci || []));
  };

  // 1. Nocturnal species (detection rules): first detection at night
  const nocturnal = (rules?.rules?.nocturnal_day?.species) || [];
  if (nocturnal.length) {
    for (const r of firstInRange({ night: true, onlySci: nocturnal })) {
      const sp = species.get(r.Com_Name); if (!sp) continue;
      tag(sp, 'nocturnal'); sp.anchor.nocturnal = { time: hms(r.Time), conf: r.Confidence, file: r.File_Name };
    }
  }

  // 2. Out of season (detection rules)
  const month = Number(dateStr.slice(5, 7));
  const oos = (rules?.rules?.out_of_season?.species_months) || {};
  for (const sp of species.values()) {
    const months = oos[sp.sci];
    if (months && !months.includes(month)) tag(sp, 'out_of_season');
  }

  // 3. Rare — same rule as the home page
  const rc = rarityContext(db, dateStr, minConf);
  let rareCount = 0;
  for (const sp of [...species.values()].sort((a, b) => b.best.conf - a.best.conf)) {
    if (rareCount >= maxEvents) break;
    const check = checkLocalRarity(rc, ebirdFreq, sp.com, sp.sci);
    if (check.isRare) { tag(sp, 'rare', { raritySource: check.source }); rareCount++; }
  }

  // 4. First of the year
  const prior = new Set(db.prepare(`
    SELECT DISTINCT com_name FROM daily_stats WHERE date >= ? AND date < ?
  `).all(dateStr.slice(0, 4) + '-01-01', dateStr).map(r => r.com_name));
  [...species.values()].filter(sp => !prior.has(sp.com))
    .sort((a, b) => a.first.time.localeCompare(b.first.time))
    .slice(0, maxEvents)
    .forEach(sp => tag(sp, 'firstyear'));

  // 5. First diurnal detection (first after sunrise, any species)
  const fd = db.prepare(`
    SELECT Com_Name, Time, Confidence, File_Name FROM active_detections
    WHERE Date = ? AND Time >= ? AND Confidence >= ?
    ORDER BY Time ASC, Confidence DESC LIMIT 1
  `).get(dateStr, sunriseStr, minConf);
  if (fd && species.get(fd.Com_Name)) {
    const sp = species.get(fd.Com_Name);
    tag(sp, 'firstday'); sp.anchor.firstday = { time: hms(fd.Time), conf: fd.Confidence, file: fd.File_Name };
  }

  // 6. Best detection of the day
  const best = [...species.values()].sort((a, b) => b.best.conf - a.best.conf || a.best.time.localeCompare(b.best.time))[0];
  if (best) tag(best, 'best');

  // 7. Return after ≥ 10 days of absence (within the 90 days before)
  for (const r of db.prepare(`
    SELECT com_name, MAX(date) as last_date FROM daily_stats
    WHERE date < ? AND date >= DATE(?, '-90 days') GROUP BY com_name
    HAVING last_date <= DATE(?, '-10 days')
  `).all(dateStr, dateStr, dateStr)) {
    const sp = species.get(r.com_name); if (!sp) continue;
    sp._absent = Math.round((new Date(dateStr) - new Date(r.last_date)) / 86400000);
  }
  [...species.values()].filter(sp => sp._absent).sort((a, b) => b.best.conf - a.best.conf).slice(0, 5)
    .forEach(sp => tag(sp, 'species_return', { absentDays: sp._absent }));

  // 8. Activity spike: today ≥ 2 × the average of the 30 days before
  const baseline = {};
  for (const r of db.prepare(`
    SELECT com_name, CAST(SUM(count_07) AS FLOAT) / COUNT(DISTINCT date) as avg_count
    FROM daily_stats WHERE date < ? AND date >= DATE(?, '-30 days') AND count_07 > 0
    GROUP BY com_name
  `).all(dateStr, dateStr)) baseline[r.com_name] = r.avg_count;
  [...species.values()]
    .filter(sp => baseline[sp.com] >= 2 && sp.n >= baseline[sp.com] * 2)
    .map(sp => ({ sp, ratio: Math.round(sp.n / baseline[sp.com] * 10) / 10 }))
    .sort((a, b) => b.ratio - a.ratio).slice(0, 3)
    .forEach(({ sp, ratio }) => tag(sp, 'activity_spike', { spikeRatio: ratio }));

  // 9. Dawn chorus: first species heard in the hour after sunrise
  if (astronomy) {
    const end = sunriseDec + 1;
    const endStr = `${String(Math.floor(end)).padStart(2, '0')}:${String(Math.min(59, Math.floor((end % 1) * 60))).padStart(2, '0')}:59`;
    for (const r of firstInRange({ from: sunriseStr, to: endStr }).slice(0, 5)) {
      const sp = species.get(r.Com_Name); if (!sp) continue;
      tag(sp, 'dawn_chorus'); sp.anchor.dawn_chorus = { time: hms(r.Time), conf: r.Confidence, file: r.File_Name };
    }
  }

  // 10. Top species: fill with the most detected species of the day
  const MAX_BIRD_EVENTS = Math.max(12, maxEvents * 2);
  let tagged = [...species.values()].filter(sp => sp.tags.size).length;
  for (const sp of [...species.values()].sort((a, b) => b.n - a.n)) {
    if (tagged >= MAX_BIRD_EVENTS) break;
    if (sp.tags.size) continue;
    tag(sp, 'top_species'); tagged++;
  }

  // ── Events: one per species, anchored on the detection its main tag names ──
  const FIRST_KINDS = { nocturnal: 'nocturnal', firstday: 'firstday', dawn_chorus: 'dawn_chorus', firstyear: null };
  const events = [];
  for (const sp of species.values()) {
    if (!sp.tags.size) continue;
    const tags = TAG_ORDER.filter(t => sp.tags.has(t));
    // The first bird of the daylight is one a day: in January, when nearly every
    // bird is a first of the year, its own hour comes before that.
    const type = tags[0] === 'firstyear' && sp.tags.has('firstday') ? 'firstday' : tags[0];
    let row = sp.best;
    if (type in FIRST_KINDS) row = (FIRST_KINDS[type] && sp.anchor[FIRST_KINDS[type]]) || sp.first;
    // A tag that speaks of an hour stays only where that hour is: a bunting first
    // heard at 01:34 was said to sing at dawn, for having sung again at 08:20.
    const held = tags.filter(k => k === type || !(k in sp.anchor) || sp.anchor[k].time === row.time);
    const ev = {
      id: `evt_${dateStr.replace(/-/g, '')}_${row.time.replace(/:/g, '')}_${sp.sci.replace(/ /g, '-')}`,
      type, tags: held, priority: PRIORITY[type],
      time: row.time.slice(0, 5), timeFull: row.time, timeDecimal: decimal(row.time),
      commonName: sp.com, sciName: sp.sci, confidence: row.conf, audioFile: row.file,
      photoUrl: `/birds/api/photo?sci=${encodeURIComponent(sp.sci)}`,
      detectionCount: sp.n,
    };
    if (sp.raritySource) ev.raritySource = sp.raritySource;
    if (sp.absentDays) ev.absentDays = sp.absentDays;
    if (sp.spikeRatio) ev.spikeRatio = sp.spikeRatio;
    events.push(ev);
  }
  if (astronomy && astronomy.sunrise != null) {
    events.push({ id: `evt_${dateStr.replace(/-/g, '')}_sunrise`, type: 'astro', astroKind: 'sunrise', isAstro: true,
      time: astronomy.sunriseStr, timeDecimal: astronomy.sunrise, commonName: '', sciName: '', tags: [], priority: 0 });
  }
  if (astronomy && astronomy.sunset != null) {
    events.push({ id: `evt_${dateStr.replace(/-/g, '')}_sunset`, type: 'astro', astroKind: 'sunset', isAstro: true,
      time: astronomy.sunsetStr, timeDecimal: astronomy.sunset, commonName: '', sciName: '', tags: [], priority: 0 });
  }
  events.sort((a, b) => a.timeDecimal - b.timeDecimal);

  const prevRow = db.prepare(`SELECT MAX(Date) as d FROM active_detections WHERE Date < ?`).get(dateStr);
  const nextRow = db.prepare(`SELECT MIN(Date) as d FROM active_detections WHERE Date > ?`).get(dateStr);

  let moonPhaseName = '';
  if (astronomy) {
    const p = astronomy.moonPhase;
    const NAMES = [[0.0625, 'new_moon'], [0.1875, 'waxing_crescent'], [0.3125, 'first_quarter'], [0.4375, 'waxing_gibbous'],
      [0.5625, 'full_moon'], [0.6875, 'waning_gibbous'], [0.8125, 'last_quarter'], [0.9375, 'waning_crescent'], [1.01, 'new_moon']];
    moonPhaseName = (NAMES.find(([max]) => p < max) || NAMES[0])[1];
  }

  return {
    date: dateStr,
    meta: {
      totalDetections: statsRow?.totalDetections || 0,
      totalSpecies: statsRow?.totalSpecies || 0,
      notableCount: events.filter(e => !e.isAstro && e.priority <= 2).length,
      momentCount: events.filter(e => !e.isAstro).length,
      sunrise: astronomy ? astronomy.sunriseStr : null,
      sunset: astronomy ? astronomy.sunsetStr : null,
      sunriseDecimal: astronomy ? astronomy.sunrise : null,
      sunsetDecimal: astronomy ? astronomy.sunset : null,
      moonPhase: astronomy ? astronomy.moonPhase : null,
      moonIllumination: astronomy ? astronomy.moonIllumination : null,
      moonPhaseName,
      isToday,
      hasPrevDay: !!prevRow?.d,
      hasNextDay: !!nextRow?.d,
      astronomy,
    },
    events,
    density,
    navigation: { prevDate: prevRow?.d || null, nextDate: nextRow?.d || null },
  };
}

function handle(req, res, pathname, ctx) {
  const { db, parseBirdnetConf, readJsonFile, ebirdFreq } = ctx;
  if (req.method !== 'GET' || pathname !== '/api/timeline') return false;
  (async () => {
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const todayStr = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
      const dateStr = params.get('date') || todayStr;
      if (!DATE_RE.test(dateStr) || isNaN(new Date(dateStr + 'T12:00:00Z'))) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'date must be YYYY-MM-DD' }));
        return;
      }
      const minConf = require('../lib/config').confParam(params.get('minConf'));
      const maxEvents = Math.max(1, Math.min(999, parseInt(params.get('maxEvents') || '8') || 8));
      const cacheKey = `tl:${dateStr}_${minConf}_${maxEvents}`;
      const hit = resultCache.get(cacheKey);
      if (hit) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(hit));
        return;
      }
      const conf = await parseBirdnetConf();
      const lat = parseFloat(conf.LATITUDE || conf.LAT || '0') || 0;
      const lon = parseFloat(conf.LONGITUDE || conf.LON || '0') || 0;
      const rules = readJsonFile(path.join(PROJECT_ROOT, 'config', 'detection_rules.json')) || {};
      const result = buildTimeline(db, dateStr, { minConf, maxEvents, lat, lon, ebirdFreq, rules });
      resultCache.set(cacheKey, result, dateStr === todayStr ? TIMELINE_TTL_TODAY : TIMELINE_TTL_PAST);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (e) {
      console.error('[timeline] Error:', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to compute timeline data' }));
    }
  })();
  return true;
}

module.exports = { handle, buildTimeline };
