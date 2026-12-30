'use strict';
/**
 * Suspicious detections for the review page (review.html).
 *
 * The rules live in config/detection_rules.json. Each flagged detection
 * carries rule codes (`reason_codes`), translated by the page. What is then
 * asked, song by song, is decided by review-queue.js.
 *
 * Day and night follow the sun (rules `nocturnal_day` and `diurnal_night`,
 * `"mode": "sun"`, the default when the station has coordinates): a night
 * bird is suspect from one hour after sunrise to one hour before sunset, a
 * day bird from one hour after sunset to one hour before sunrise
 * (`margin_minutes`). `"mode": "hours"` keeps the fixed hours of the file.
 *
 * Mimic: a mimic (the Marsh Warbler) sang at night within a few minutes, and what is
 * heard then may be its imitations. Whatever the species, night birds apart.
 *
 * Out of season: the calendar of the region (migration-data.js), for every
 * species that migrates there; the months written in the file for the others,
 * and for all of them as long as there is no calendar, or one made
 * without the geographic model (both curves have to agree).
 *
 * Only the rows a rule flags are read: the species of the time rules at
 * the flagged hours of each date, the season species, the species with
 * few detections that day, the unstable clips and the non-European names.
 * Reading every detection took 7 s for the whole history.
 */
const SunCalc = require('suncalc');
const { STABILITY } = require('./call-location');
const { oddWeek, weekOf } = require('./migration');

const CODES = ['nocturnal_day', 'diurnal_night', 'mimic', 'out_of_season', 'isolated_low_confidence', 'non_european', 'recentering_unstable'];
const DEFAULT_MARGIN = 60;
const MIMIC_CONF = 0.7;      // a mimic this sure to have sung

const toMin = t => (+t.slice(0, 2)) * 60 + (+t.slice(3, 5)) + (+t.slice(6, 8) || 0) / 60;
// Rounded down or up to the second, so that the SQL bounds never cut a
// row the exact check below would keep.
const hhmmss = (m, round = Math.round) => {
  const s = Math.max(0, Math.min(86399, round(m * 60)));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
};

/** Sunrise and sunset of a local date, in minutes after local midnight (null near the poles). */
function sunMinutes(dateStr, lat, lon) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const t = SunCalc.getTimes(new Date(y, mo - 1, d, 12), lat, lon);
  if (isNaN(t.sunrise) || isNaN(t.sunset)) return null;
  const m = x => x.getHours() * 60 + x.getMinutes() + x.getSeconds() / 60;
  return { rise: m(t.sunrise), set: m(t.sunset) };
}

/**
 * Time windows of the two time rules for one date: `day` (night birds are
 * suspect inside it) and `night` (day birds are suspect inside it), as
 * functions of minutes after midnight.
 */
function timeRules(rules, lat, lon) {
  const nd = rules.nocturnal_day || {}, dn = rules.diurnal_night || {};
  const hasSun = Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0);
  const cache = new Map();
  function forDate(dateStr) {
    let w = cache.get(dateStr);
    if (w) return w;
    const sun = hasSun ? sunMinutes(dateStr, lat, lon) : null;
    const dayH = [(nd.day_start_hour ?? 8) * 60, (nd.day_end_hour ?? 20) * 60];
    const nightH = [(dn.night_start_hour ?? 23) * 60, (dn.night_end_hour ?? 4) * 60];
    const ndSun = sun && nd.mode !== 'hours', dnSun = sun && dn.mode !== 'hours';
    const ndM = nd.margin_minutes ?? DEFAULT_MARGIN, dnM = dn.margin_minutes ?? DEFAULT_MARGIN;
    // Day: [from, to). Night: from `start` to `end` across midnight.
    const day = ndSun ? [sun.rise + ndM, sun.set - ndM] : dayH;
    const night = dnSun ? [sun.set + dnM, sun.rise - dnM] : nightH;
    w = {
      day, night,
      isDay: m => m >= day[0] && m < day[1],
      isNight: m => night[0] > night[1] ? (m >= night[0] || m < night[1]) : (m >= night[0] && m < night[1]),
      sun: { day: !!ndSun, night: !!dnSun },
    };
    cache.set(dateStr, w);
    return w;
  }
  return forDate;
}

/**
 * Flagged detections between two dates, newest first, validations not
 * applied. Two models reporting the same second for the same species give
 * one item (`models` lists both): they share one validation.
 */
function flagDetections(db, rulesFile, { dateFrom, dateTo, lat, lon, calendar = null }) {
  const r = (rulesFile && rulesFile.rules) || {};
  const on = code => !!(r[code] && r[code].enabled);
  const forDate = timeRules(r, lat, lon);

  // One query per rule, each on an index, merged below. A single query
  // with every rule in an OR read the whole range (7 s for the history).
  const COLS = 'a.Date, a.Time, a.Sci_Name, a.Com_Name, a.Confidence, a.File_Name, a.Model';
  const list = x => x.map(() => '?').join(',');
  const found = new Map();
  // The view has no rowid: a row is its date, time, species, model and clip.
  const add = rs => { for (const x of rs) found.set(`${x.Date}|${x.Time}|${x.Sci_Name}|${x.Model}|${x.File_Name}`, x); };

  // Time rules: day and night windows of every date, joined by date.
  const nd = on('nocturnal_day') ? (r.nocturnal_day.species || []) : [];
  const dn = on('diurnal_night') ? (r.diurnal_night.species || []) : [];
  if (nd.length || dn.length) {
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS flag_windows (d TEXT PRIMARY KEY, dlo TEXT, dhi TEXT, ns TEXT, ne TEXT);
             DELETE FROM temp.flag_windows;`);
    const first = db.prepare('SELECT MIN(Date) AS d FROM detections WHERE Date >= ?').get(dateFrom).d;
    if (first && first <= dateTo) {
      const ins = db.prepare('INSERT INTO temp.flag_windows VALUES (?,?,?,?,?)');
      const [y, m, d] = first.split('-').map(Number);
      db.transaction(() => {
        for (let day = new Date(y, m - 1, d, 12); ; day.setDate(day.getDate() + 1)) {
          const ds = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
          if (ds > dateTo) break;
          const w = forDate(ds);
          // Bounds rounded outwards: the exact check below has the last word.
          ins.run(ds, hhmmss(w.day[0], Math.floor), hhmmss(w.day[1], Math.ceil), hhmmss(w.night[0], Math.floor), hhmmss(w.night[1], Math.ceil));
        }
      })();
      if (nd.length) add(db.prepare(`SELECT ${COLS} FROM active_detections a JOIN temp.flag_windows w ON w.d = a.Date
        WHERE a.Date BETWEEN ? AND ? AND a.Sci_Name IN (${list(nd)}) AND a.Time >= w.dlo AND a.Time < w.dhi`).all(dateFrom, dateTo, ...nd));
      if (dn.length) add(db.prepare(`SELECT ${COLS} FROM active_detections a JOIN temp.flag_windows w ON w.d = a.Date
        WHERE a.Date BETWEEN ? AND ? AND a.Sci_Name IN (${list(dn)})
          AND (CASE WHEN w.ns > w.ne THEN a.Time >= w.ns OR a.Time < w.ne ELSE a.Time >= w.ns AND a.Time < w.ne END)`).all(dateFrom, dateTo, ...dn));
    }
  }
  // What was heard at night around a mimic: its songs, then the minutes around them.
  const mimicked = new Set(), rm = on('mimic') ? r.mimic : { mimics: [] }, mimics = rm.mimics || [];
  if (mimics.length) {
    const nightBirds = (r.nocturnal_day || {}).species || [], span = rm.minutes ?? 5;
    const sang = db.prepare(`SELECT DISTINCT a.Date AS d, a.Time AS t FROM active_detections a WHERE a.Sci_Name IN (${list(mimics)}) AND a.Date BETWEEN ? AND ? AND a.Confidence >= ?`).all(...mimics, dateFrom, dateTo, MIMIC_CONF);
    const around = db.prepare(`SELECT ${COLS} FROM active_detections a WHERE a.Date = ? AND a.Time BETWEEN ? AND ?`);
    for (const x of sang) {
      const at = toMin(x.t), w = forDate(x.d);
      if (!w.isNight(at)) continue;
      const near = around.all(x.d, hhmmss(at - span), hhmmss(at + span)).filter(y => !mimics.includes(y.Sci_Name) && !nightBirds.includes(y.Sci_Name) && w.isNight(toMin(y.Time)));
      for (const y of near) mimicked.add(`${y.Date}|${y.Time}|${y.Sci_Name}`);
      add(near);
    }
  }
  // Season rule: its species, months checked below.
  const known = on('out_of_season') && calendar && calendar.model ? calendar.species : {}, odd = (sci, date) => !!known[sci] && oddWeek(known[sci], weekOf(date));
  if (Object.keys(known).length) {
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS flag_season (d TEXT, s TEXT, PRIMARY KEY (d, s));
             DELETE FROM temp.flag_season;`);
    const ins = db.prepare('INSERT INTO temp.flag_season VALUES (?, ?)');
    const days = db.prepare('SELECT DISTINCT Date AS d, Sci_Name AS s FROM detections WHERE Date BETWEEN ? AND ?').all(dateFrom, dateTo);
    db.transaction(() => { for (const x of days) if (odd(x.s, x.d)) ins.run(x.d, x.s); })();
    add(db.prepare(`SELECT ${COLS} FROM temp.flag_season f JOIN active_detections a ON a.Date = f.d AND a.Sci_Name = f.s`).all());
  }
  const seasonal = on('out_of_season') ? Object.keys(r.out_of_season.species_months || {}).filter(s => !known[s]) : [];
  if (seasonal.length) {
    const mm = sp => (r.out_of_season.species_months[sp] || []).map(m => String(m).padStart(2, '0'));
    const clause = seasonal.map(sp => `(a.Sci_Name = ? AND substr(a.Date, 6, 2) NOT IN (${list(mm(sp)) || "''"}))`).join(' OR ');
    add(db.prepare(`SELECT ${COLS} FROM active_detections a WHERE a.Date BETWEEN ? AND ? AND a.Sci_Name IN (${list(seasonal)}) AND (${clause})`)
      .all(dateFrom, dateTo, ...seasonal, ...seasonal.flatMap(sp => [sp, ...mm(sp)])));
  }
  // Isolated rule: species with few detections that day (counted over the
  // active rows, as the rule says), one of them at low confidence.
  const isolated = new Set();
  if (on('isolated_low_confidence')) {
    const iso = r.isolated_low_confidence;
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS flag_isolated (d TEXT, s TEXT, PRIMARY KEY (d, s));
             DELETE FROM temp.flag_isolated;`);
    db.prepare(`INSERT INTO temp.flag_isolated SELECT Date, Sci_Name FROM active_detections WHERE Date BETWEEN ? AND ?
      GROUP BY Date, Sci_Name HAVING COUNT(*) <= ? AND MIN(Confidence) < ?`).run(dateFrom, dateTo, iso.max_daily_count, iso.max_confidence);
    for (const x of db.prepare('SELECT d, s FROM temp.flag_isolated').all()) isolated.add(x.d + '|' + x.s);
    add(db.prepare(`SELECT ${COLS} FROM temp.flag_isolated i JOIN active_detections a ON a.Date = i.d AND a.Sci_Name = i.s
      WHERE a.Confidence < ?`).all(iso.max_confidence));
  }
  // Recentring check (stability worker); the table may not exist yet. The
  // verdicts of its first version were centred on noise: not read. A
  // clip name holds its recording date: rows are dated that day or the next.
  let stability = new Map();
  try { stability = new Map(db.prepare('SELECT file_name, stability_status FROM detection_stability_v1 WHERE algorithm_version = ?').all(STABILITY).map(x => [x.file_name, x.stability_status])); } catch {}
  if (on('recentering_unstable')) {
    // A clip name holds its recording's start: the detection is within the
    // next 45 s (two minutes allowed), on the time index.
    const q = db.prepare(`SELECT ${COLS} FROM active_detections a WHERE a.Date = ? AND a.Time BETWEEN ? AND ? AND a.File_Name = ?`);
    const other = [];
    const ymd = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    const hms = x => [x.getHours(), x.getMinutes(), x.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
    for (const [f, st] of stability) {
      if (st !== 'unstable') continue;
      const m = /-(\d{4})-(\d{2})-(\d{2})-[^-]*-(\d{2}):(\d{2}):(\d{2})/.exec(f);
      if (!m) { other.push(f); continue; }   // a name without its date: one read of the range below
      const start = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
      const end = new Date(start.getTime() + 120 * 1000);
      const spans = ymd(start) === ymd(end) ? [[ymd(start), hms(start), hms(end)]]
        : [[ymd(start), hms(start), '23:59:59'], [ymd(end), '00:00:00', hms(end)]];
      for (const [d, t1, t2] of spans) if (d >= dateFrom && d <= dateTo) add(q.all(d, t1, t2, f));
    }
    for (let i = 0; i < other.length; i += 500) {
      const part = other.slice(i, i + 500);
      add(db.prepare(`SELECT ${COLS} FROM active_detections a WHERE a.Date BETWEEN ? AND ? AND a.File_Name IN (${list(part)})`).all(dateFrom, dateTo, ...part));
    }
  }
  // Non-European names: matching names first (name index), then their rows.
  const keywords = on('non_european') ? (r.non_european.excluded_keywords || []) : [];
  if (keywords.length) {
    const names = db.prepare('SELECT DISTINCT Com_Name AS n FROM detections').all().map(x => x.n).filter(n => keywords.some(k => (n || '').includes(k)));
    if (names.length) add(db.prepare(`SELECT ${COLS} FROM active_detections a WHERE a.Date BETWEEN ? AND ? AND a.Com_Name IN (${list(names)})`).all(dateFrom, dateTo, ...names));
  }
  const rows = [...found.values()].sort((x, y) => (y.Date + y.Time).localeCompare(x.Date + x.Time) || y.Confidence - x.Confidence);

  // One item per second and species: the two models can report the same
  // second, and the validation key (date, time, species) is shared.
  const groups = new Map();
  for (const d of rows) {
    const codes = [];
    const m = toMin(d.Time), w = forDate(d.Date);
    if (on('nocturnal_day') && r.nocturnal_day.species.includes(d.Sci_Name) && w.isDay(m)) codes.push('nocturnal_day');
    if (on('diurnal_night') && r.diurnal_night.species.includes(d.Sci_Name) && w.isNight(m)) codes.push('diurnal_night');
    if (mimicked.has(`${d.Date}|${d.Time}|${d.Sci_Name}`)) codes.push('mimic');
    if (odd(d.Sci_Name, d.Date)) codes.push('out_of_season');
    else if (seasonal.length && !known[d.Sci_Name]) {
      const months = r.out_of_season.species_months[d.Sci_Name];
      if (months && !months.includes(+d.Date.slice(5, 7))) codes.push('out_of_season');
    }
    if (on('isolated_low_confidence') && d.Confidence < r.isolated_low_confidence.max_confidence && isolated.has(d.Date + '|' + d.Sci_Name)) codes.push('isolated_low_confidence');
    if (keywords.length && keywords.some(k => (d.Com_Name || '').includes(k))) codes.push('non_european');
    if (on('recentering_unstable') && stability.get(d.File_Name) === 'unstable') codes.push('recentering_unstable');
    const key = `${d.Date}|${d.Time}|${d.Sci_Name}`;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { rows: [], codes: [] });
    g.rows.push(d);
    for (const c of codes) if (!g.codes.includes(c)) g.codes.push(c);
  }
  const out = [];
  for (const g of groups.values()) {
    if (!g.codes.length) continue;
    const best = g.rows[0]; // highest confidence of that second
    out.push({
      date: best.Date, time: best.Time, sci_name: best.Sci_Name, com_name: best.Com_Name,
      confidence: best.Confidence, file_name: best.File_Name, model: best.Model,
      models: g.rows.map(x => ({ model: x.Model, confidence: x.Confidence, file_name: x.File_Name })),
      reason_codes: g.codes.sort((a, b) => CODES.indexOf(a) - CODES.indexOf(b)),
      stability_status: stability.get(best.File_Name) || null,
    });
  }
  return out;
}

module.exports = { flagDetections, timeRules, sunMinutes, CODES };
