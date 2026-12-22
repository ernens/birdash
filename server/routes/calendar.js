'use strict';
/**
 * Calendar route — /api/calendar/month
 *
 * Replaces 7 client-side queries from public/calendar.html with a single
 * server endpoint that aggregates the month from `daily_stats` and
 * `species_stats` instead of scanning the full `detections` table (~436k rows).
 *
 * Fast path (conf == 0.7): uses daily_stats.count_07 + species_stats.count_07.
 * Slow path (other conf): server returns 400; client falls back to its
 * legacy per-query logic. The 0.7 default covers virtually all installs.
 */

const resultCache = require('../lib/result-cache');

const CAL_TTL_TODAY = 60 * 1000;       // 1 min for the current month (today changes)
const CAL_TTL_PAST  = 60 * 60 * 1000;  // 60 min for past months

const FAST_CONF = 0.7;
const CONF_EPS  = 0.001;

function isoDate(d) { return d.toLocaleDateString('sv-SE'); }

function computeMonth(db, from, to) {
  // 1. Daily counts in range — det = sum of conf>=0.7, sp = species with at least one
  const dailyRows = db.prepare(`
    SELECT date,
           SUM(count_07) AS det,
           SUM(CASE WHEN count_07 > 0 THEN 1 ELSE 0 END) AS sp
    FROM daily_stats
    WHERE date >= ? AND date <= ?
    GROUP BY date
    ORDER BY date
  `).all(from, to);

  const map = {};
  let maxDet = 1;
  for (const r of dailyRows) {
    if (!r.det) continue; // skip days with rows but zero conf>=0.7 detections
    map[r.date] = {
      det: r.det, sp: r.sp,
      new_count: 0,
      very_rare_count: 0, rare_count: 0, uncommon_count: 0,
      return_30_count: 0, return_90_count: 0,
      new_names: [],
      very_rare_names: [], rare_names: [], uncommon_names: [],
      return_30_names: [], return_90_names: [],
    };
    if (r.det > maxDet) maxDet = r.det;
  }

  // 2. New species — first day with conf>=0.7 falls in the range. We can't
  //    use species_stats.first_date directly since that's first-ever (any conf).
  const newRows = db.prepare(`
    SELECT sci_name, com_name, MIN(date) AS first_date
    FROM daily_stats
    WHERE count_07 > 0
    GROUP BY sci_name
    HAVING first_date >= ? AND first_date <= ?
  `).all(from, to);
  const newSpeciesSet = new Set();
  for (const r of newRows) {
    newSpeciesSet.add(r.com_name);
    if (map[r.first_date]) {
      map[r.first_date].new_count++;
      map[r.first_date].new_names.push({ com: r.com_name, sci: r.sci_name });
    }
  }

  // 3. Lifetime counts per species — direct from species_stats.
  const lifetimeRows = db.prepare(`
    SELECT sci_name, com_name, count_07 AS lc
    FROM species_stats
    WHERE count_07 > 0
  `).all();
  const lifetimeMap = {};
  for (const r of lifetimeRows) {
    lifetimeMap[r.com_name] = { sci: r.sci_name, count: r.lc };
  }

  // 4. (date, species) pairs in range — bucket by lifetime count.
  const detRows = db.prepare(`
    SELECT date, sci_name, com_name
    FROM daily_stats
    WHERE date >= ? AND date <= ? AND count_07 > 0
  `).all(from, to);
  const veryRareSet = new Set(), rareSet = new Set();
  for (const r of detRows) {
    if (!map[r.date]) continue;
    const lc = lifetimeMap[r.com_name]?.count || 0;
    const item = { com: r.com_name, sci: r.sci_name };
    if (lc === 1) {
      map[r.date].very_rare_count++;
      map[r.date].very_rare_names.push(item);
      veryRareSet.add(r.com_name);
    } else if (lc <= 5) {
      map[r.date].rare_count++;
      map[r.date].rare_names.push(item);
      rareSet.add(r.com_name);
    } else if (lc <= 12) {
      map[r.date].uncommon_count++;
      map[r.date].uncommon_names.push(item);
    }
  }

  // 5. Returns after ≥30j of absence. The original LAG ran over ALL distinct
  //    (date, species) pairs of all history. We restrict the partition to
  //    species that actually appear in the month — typically 50–100 species
  //    instead of the full 146, and we feed off daily_stats (~27k rows)
  //    instead of detections (~436k).
  const returnRows = db.prepare(`
    WITH species_in_month AS (
      SELECT DISTINCT sci_name FROM daily_stats
      WHERE date >= ? AND date <= ? AND count_07 > 0
    ),
    ranked AS (
      SELECT date, sci_name, com_name,
             LAG(date) OVER (PARTITION BY sci_name ORDER BY date) AS prev_date
      FROM daily_stats
      WHERE count_07 > 0
        AND sci_name IN (SELECT sci_name FROM species_in_month)
    )
    SELECT date, sci_name, com_name, prev_date,
           CAST(julianday(date) - julianday(prev_date) AS INTEGER) AS gap
    FROM ranked
    WHERE date >= ? AND date <= ?
      AND prev_date IS NOT NULL
      AND julianday(date) - julianday(prev_date) >= 30
  `).all(from, to, from, to);
  for (const r of returnRows) {
    if (!map[r.date]) continue;
    const item = { com: r.com_name, sci: r.sci_name, gap: r.gap, prev_date: r.prev_date };
    if (r.gap >= 90) {
      map[r.date].return_90_count++;
      map[r.date].return_90_names.push(item);
    } else {
      map[r.date].return_30_count++;
      map[r.date].return_30_names.push(item);
    }
  }

  // 5b. Top 3 species per day (shown as thumbnails in the cell).
  const byDay = {};
  for (const r of db.prepare(`
    SELECT date, sci_name, com_name, count_07 AS n
    FROM daily_stats
    WHERE date >= ? AND date <= ? AND count_07 > 0
    ORDER BY date, count_07 DESC, com_name
  `).all(from, to)) {
    const list = byDay[r.date] || (byDay[r.date] = []);
    if (list.length < 3) list.push({ com: r.com_name, sci: r.sci_name, n: r.n });
  }
  for (const [d, list] of Object.entries(byDay)) if (map[d]) map[d].top = list;

  // 6. Distinct species in the month — for the KPI bar.
  const totalSpecies = new Set();
  for (const r of detRows) totalSpecies.add(r.com_name);

  // 7. Station age — first ever detection (any species, conf >= 0.7).
  const ageRow = db.prepare(`
    SELECT MIN(date) AS first_date FROM daily_stats WHERE count_07 > 0
  `).get();

  return {
    daily: map,
    meta: {
      totalSpecies: totalSpecies.size,
      newSpecies: newSpeciesSet.size,
      rareSpecies: veryRareSet.size + rareSet.size,
    },
    maxDet,
    firstEverDate: ageRow?.first_date || null,
    confidenceUsed: FAST_CONF,
  };
}

// Activity of every month since the first detection — for the month picker.
function computeMonths(db) {
  const rows = db.prepare(`
    SELECT substr(date, 1, 7) AS month,
           SUM(count_07) AS det,
           COUNT(DISTINCT CASE WHEN count_07 > 0 THEN sci_name END) AS sp,
           COUNT(DISTINCT CASE WHEN count_07 > 0 THEN date END) AS days
    FROM daily_stats
    GROUP BY month
    HAVING det > 0
    ORDER BY month
  `).all();
  const ageRow = db.prepare(`SELECT MIN(date) AS first_date FROM daily_stats WHERE count_07 > 0`).get();
  const first = ageRow?.first_date || null;
  // Remarkable days per month, as marked in the cells: a very rare or rare
  // species (1 to 5 detections in all), or a new species once the station
  // is 30 days old. Returns are left out: they happen on a third of days.
  const rare = db.prepare(`
    SELECT substr(ds.date, 1, 7) AS month, COUNT(DISTINCT ds.date) AS n
    FROM daily_stats ds JOIN species_stats ss ON ss.sci_name = ds.sci_name
    WHERE ds.count_07 > 0 AND ss.count_07 BETWEEN 1 AND 5
    GROUP BY month
  `).all();
  const fresh = first ? db.prepare(`
    SELECT substr(fd, 1, 7) AS month, COUNT(DISTINCT fd) AS n FROM (
      SELECT MIN(date) AS fd FROM daily_stats WHERE count_07 > 0 GROUP BY sci_name
    ) WHERE fd >= date(?, '+30 day')
    GROUP BY month
  `).all(first) : [];
  const byMonth = {};
  for (const r of rows) byMonth[r.month] = Object.assign(r, { rare_days: 0, new_days: 0 });
  for (const r of rare) if (byMonth[r.month]) byMonth[r.month].rare_days = r.n;
  for (const r of fresh) if (byMonth[r.month]) byMonth[r.month].new_days = r.n;
  return { months: rows, firstEverDate: first };
}

// One weather summary per day from the hourly snapshots: min/max
// temperature, total rain, and the most significant WMO code of the
// daytime hours (7 h to 19 h), as weather services do for a daily icon.
function dailyWeather(wdb, from, to) {
  const rows = wdb.prepare(`
    SELECT date,
           MIN(temp_c) AS tmin, MAX(temp_c) AS tmax,
           ROUND(SUM(COALESCE(precip_mm, 0)), 1) AS rain,
           MAX(CASE WHEN hour BETWEEN 7 AND 19 THEN weather_code END) AS code_day,
           MAX(weather_code) AS code_any,
           COUNT(*) AS hours
    FROM weather_hourly
    WHERE date >= ? AND date <= ?
    GROUP BY date
    ORDER BY date
  `).all(from, to);
  const out = {};
  for (const r of rows) {
    out[r.date] = {
      tmin: r.tmin == null ? null : Math.round(r.tmin),
      tmax: r.tmax == null ? null : Math.round(r.tmax),
      rain: r.rain || 0,
      code: r.code_day != null ? r.code_day : r.code_any,
      hours: r.hours,
    };
  }
  return out;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function sendJson(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
  return true;
}

function handle(req, res, pathname, ctx) {
  const { db } = ctx;

  if (req.method === 'GET' && pathname === '/api/calendar/months') {
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const conf = parseFloat(params.get('conf') || String(FAST_CONF));
      if (Math.abs(conf - FAST_CONF) > CONF_EPS) return sendJson(res, 400, { error: 'fast path requires conf=0.7', fastConf: FAST_CONF });
      const key = 'cal:months';
      const hit = resultCache.get(key);
      if (hit) return sendJson(res, 200, hit);
      const result = computeMonths(db);
      resultCache.set(key, result, CAL_TTL_TODAY);
      return sendJson(res, 200, result);
    } catch (e) {
      console.error('[calendar/months] Error:', e.message);
      return sendJson(res, 500, { error: 'Failed to compute months' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/calendar/weather') {
    try {
      if (!ctx.birdashDb) return sendJson(res, 503, { error: 'weather_unavailable' });
      const params = new URL(req.url, 'http://localhost').searchParams;
      const from = params.get('from'), to = params.get('to');
      if (!DATE_RE.test(from || '') || !DATE_RE.test(to || '') || to < from) return sendJson(res, 400, { error: 'from/to must be YYYY-MM-DD' });
      const key = `cal:weather:${from}:${to}`;
      const hit = resultCache.get(key);
      if (hit) return sendJson(res, 200, hit);
      const result = { from, to, days: dailyWeather(ctx.birdashDb, from, to) };
      resultCache.set(key, result, to >= isoDate(new Date()) ? CAL_TTL_TODAY : CAL_TTL_PAST);
      return sendJson(res, 200, result);
    } catch (e) {
      console.error('[calendar/weather] Error:', e.message);
      return sendJson(res, 500, { error: 'Failed to compute weather' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/calendar/month') {
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const from = params.get('from');
      const to   = params.get('to');
      const conf = parseFloat(params.get('conf') || String(FAST_CONF));

      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'from/to must be YYYY-MM-DD' }));
        return true;
      }
      if (Math.abs(conf - FAST_CONF) > CONF_EPS) {
        // Slow-path not implemented in Phase 1 — client falls back to its
        // legacy multi-query logic. Document the threshold so the client can
        // log a meaningful warning instead of a generic 400.
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: 'fast path requires conf=0.7',
          fastConf: FAST_CONF,
        }));
        return true;
      }

      const todayStr = isoDate(new Date());
      const isCurrent = to >= todayStr;
      const ttl = isCurrent ? CAL_TTL_TODAY : CAL_TTL_PAST;
      const cacheKey = `cal:${from}:${to}:${conf}`;

      const hit = resultCache.get(cacheKey);
      if (hit) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(hit));
        return true;
      }

      const t0 = Date.now();
      const result = computeMonth(db, from, to);
      result.tookMs = Date.now() - t0;

      resultCache.set(cacheKey, result, ttl);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
      return true;
    } catch (e) {
      console.error('[calendar] Error:', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to compute calendar month' }));
      return true;
    }
  }

  return false;
}

module.exports = { handle, computeMonth, computeMonths, dailyWeather };
