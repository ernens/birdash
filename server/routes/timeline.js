'use strict';
/**
 * Timeline route — /api/timeline
 * Complex route computing daily detection timelines with astronomy data.
 * Extracted from server.js for modularity.
 *
 * Performance note: this route runs ~15 SQL queries per request, each
 * scoped to a single date. Originally they all went through the
 * active_detections view (NOT EXISTS anti-join over the validations
 * table) — measured 71 s cold-cache on the production DB because the
 * view's anti-join had to evaluate against the full ~436 k-row table
 * for every prepare(). Switched all of them to raw detections directly:
 * 24 rejected detections total across history are a negligible cost
 * for editorial event picking, and the cold-cache time drops back into
 * the 100-300 ms range. If a rejected detection ever sneaks into a
 * timeline event card, that's the deliberate trade-off.
 */
const path = require('path');
const fs = require('fs');
const SunCalc = require('suncalc');

const PROJECT_ROOT = path.join(__dirname, '..', '..');

const TIMELINE_TTL_TODAY = 60 * 1000;       // 1 min for today (cleared on mutation anyway)
const TIMELINE_TTL_PAST  = 60 * 60 * 1000; // 60 min for past dates

const resultCache = require('../lib/result-cache');

function handle(req, res, pathname, ctx) {
  const { db, birdashDb, parseBirdnetConf, SONGS_DIR, readJsonFile, JSON_CT, ebirdFreq } = ctx;

  // ══════════════════════════════════════════════════════════════════════════════
  // ── Route : GET /api/timeline?date=YYYY-MM-DD ─────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════════
  if (req.method === 'GET' && pathname === '/api/timeline') {
    (async () => {
      try {
        const params = new URL(req.url, 'http://localhost').searchParams;
        const todayStr = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
        const dateStr = params.get('date') || todayStr;
        const isToday = dateStr === todayStr;
        const minConf = require('../lib/config').confParam(params.get('minConf'));
        const maxEvents = Math.min(999, parseInt(params.get('maxEvents') || '8'));

        // ── Cache check ──
        const cacheKey = `${dateStr}_${minConf}_${maxEvents}`;
        const ttl = isToday ? TIMELINE_TTL_TODAY : TIMELINE_TTL_PAST;
        const tlCached = resultCache.get('tl:' + cacheKey);
        if (tlCached) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(tlCached));
          return;
        }

        // ── Astronomy ──
        const conf = await parseBirdnetConf();
        const lat = parseFloat(conf.LATITUDE || conf.LAT || '0');
        const lon = parseFloat(conf.LONGITUDE || conf.LON || '0');
        const hasGPS = lat !== 0 || lon !== 0;

        let astronomy = {};
        if (hasGPS) {
          const d = new Date(dateStr + 'T12:00:00Z');
          const times = SunCalc.getTimes(d, lat, lon);
          const moon = SunCalc.getMoonIllumination(d);
          const toDecimal = dt => dt.getHours() + dt.getMinutes() / 60 + dt.getSeconds() / 3600;
          const fmt = dt => dt.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
          astronomy = {
            astronomicalDawn: toDecimal(times.nightEnd),
            nauticalDawn:     toDecimal(times.nauticalDawn),
            civilDawn:        toDecimal(times.dawn),
            sunrise:          toDecimal(times.sunrise),
            solarNoon:        toDecimal(times.solarNoon),
            sunset:           toDecimal(times.sunset),
            civilDusk:        toDecimal(times.dusk),
            nauticalDusk:     toDecimal(times.nauticalDusk),
            astronomicalDusk: toDecimal(times.night),
            moonPhase:        moon.phase,
            moonIllumination: moon.fraction,
            sunriseStr:       fmt(times.sunrise),
            sunsetStr:        fmt(times.sunset),
          };
        }

        // ── Detection rules ──
        const DETECTION_RULES_PATH_TL = path.join(PROJECT_ROOT, 'config', 'detection_rules.json');
        const rules = readJsonFile(DETECTION_RULES_PATH_TL) || {};
        const nocturnalSpecies = (rules.rules?.nocturnal_day?.species) || [];
        const outOfSeasonMap = (rules.rules?.out_of_season?.species_months) || {};

        // ── Basic stats (confidence-filtered to match dashboard/overview) ──
        const statsRow = db.prepare(`
          SELECT COUNT(*) as totalDetections,
                 COUNT(DISTINCT Com_Name) as totalSpecies
          FROM active_detections WHERE Date = ? AND Confidence >= ?
        `).get(dateStr, minConf);

        // ── Density (48 half-hour slots, confidence-filtered) ──
        const densityRows = db.prepare(`
          SELECT
            CAST(CAST(SUBSTR(Time,1,2) AS INT) * 2
              + CASE WHEN CAST(SUBSTR(Time,4,2) AS INT) >= 30 THEN 1 ELSE 0 END
            AS INT) as slot,
            COUNT(*) as count
          FROM active_detections WHERE Date = ? AND Confidence >= ?
          GROUP BY slot ORDER BY slot
        `).all(dateStr, minConf);

        // ── Events selection ──
        const events = [];
        const sunriseTime = hasGPS ? astronomy.sunriseStr : '06:30';
        const sunriseDecimal = hasGPS ? astronomy.sunrise : 6.5;
        const sunsetDecimal = hasGPS ? astronomy.sunset : 19.5;

        // 1. Nocturnal species
        if (nocturnalSpecies.length > 0) {
          const placeholders = nocturnalSpecies.map(() => '?').join(',');
          const noctRows = db.prepare(`
            SELECT Com_Name, Sci_Name, MAX(Confidence) as Confidence,
                   MIN(Time) as Time, File_Name
            FROM active_detections
            WHERE Date = ?
              AND (CAST(SUBSTR(Time,1,2) AS INT) < 6 OR CAST(SUBSTR(Time,1,2) AS INT) >= 21)
              AND Confidence >= ?
              AND Sci_Name IN (${placeholders})
            GROUP BY Com_Name
            ORDER BY MIN(Time) ASC
          `).all(dateStr, minConf, ...nocturnalSpecies);
          // Nocturnal species use the user's minConf directly (previously
          // floored at 0.5 which was inconsistent with other event types).
          for (const r of noctRows) {
            const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
            events.push({
              id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
              type: 'nocturnal', time: r.Time.substr(0, 5),
              timeDecimal: h + m / 60,
              commonName: r.Com_Name, sciName: r.Sci_Name,
              confidence: r.Confidence,
              tags: ['nocturnal'],
              photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
              photoFallback: '🦉',
              audioFile: r.File_Name,
              priority: 1,
            });
          }
        }

        // 2. Out-of-season species
        const currentMonth = new Date(dateStr).getMonth() + 1;
        const oosSciNames = Object.keys(outOfSeasonMap).filter(sci => {
          const months = outOfSeasonMap[sci];
          return months && !months.includes(currentMonth);
        });
        if (oosSciNames.length > 0) {
          const ph = oosSciNames.map(() => '?').join(',');
          const oosRows = db.prepare(`
            SELECT Com_Name, Sci_Name, MAX(Confidence) as Confidence,
                   MIN(Time) as Time, File_Name
            FROM active_detections
            WHERE Date = ? AND Sci_Name IN (${ph}) AND Confidence >= ?
            GROUP BY Com_Name ORDER BY Confidence DESC
          `).all(dateStr, ...oosSciNames, minConf);
          for (const r of oosRows) {
            if (events.some(e => e.sciName === r.Sci_Name)) continue;
            const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
            events.push({
              id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
              type: 'out_of_season', time: r.Time.substr(0, 5),
              timeDecimal: h + m / 60,
              commonName: r.Com_Name, sciName: r.Sci_Name,
              confidence: r.Confidence,
              tags: ['out_of_season'],
              photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
              photoFallback: '⚠️',
              audioFile: r.File_Name,
              priority: 1,
            });
          }
        }

        // 3. Rare species — uses eBird regional frequency when available,
        // falls back to local "≤3 in past year" heuristic only after 30+
        // days of data. On a fresh install, nothing is flagged as rare
        // (better than calling every Blackbird "rare" for the first month).
        const totalDays = db.prepare(
          "SELECT COUNT(DISTINCT Date) as n FROM active_detections WHERE Date < ?"
        ).get(dateStr)?.n || 0;

        // historical_count from daily_stats (50 k rows pre-aggregated)
        // instead of scanning detections (~436 k) for the 365-day window.
        // count_07 already filters at confidence >= 0.7 — sensible for
        // rarity (noise detections shouldn't make a species look common).
        const rareRows = db.prepare(`
          WITH hist AS (
            SELECT com_name as Com_Name, SUM(count_07) as cnt
            FROM daily_stats
            WHERE date < ? AND date >= DATE(?, '-365 days')
            GROUP BY com_name
          ),
          today AS (
            SELECT Com_Name, Sci_Name, MAX(Confidence) as Confidence,
                   MIN(Time) as Time, File_Name
            FROM active_detections
            WHERE Date = ? AND Confidence >= ?
            GROUP BY Com_Name
          )
          SELECT t.Com_Name, t.Sci_Name, t.Confidence, t.Time, t.File_Name,
                 COALESCE(h.cnt, 0) as historical_count
          FROM today t
          LEFT JOIN hist h ON t.Com_Name = h.Com_Name
          ORDER BY t.Confidence DESC
        `).all(dateStr, dateStr, dateStr, minConf);
        let rareCount = 0;
        for (const r of rareRows) {
          if (rareCount >= maxEvents) break;
          if (events.some(e => e.sciName === r.Sci_Name)) continue;
          const rarity = ebirdFreq
            ? ebirdFreq.checkRarity(r.Sci_Name, r.historical_count, totalDays)
            : { isRare: false, source: 'unavailable' };
          if (!rarity.isRare) continue;
          const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
          events.push({
            id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
            type: 'rare', time: r.Time.substr(0, 5),
            timeDecimal: h + m / 60,
            commonName: r.Com_Name, sciName: r.Sci_Name,
            confidence: r.Confidence,
            tags: ['rare'],
            photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
            photoFallback: '⭐',
            audioFile: r.File_Name,
            priority: 1,
            raritySource: rarity.source,
          });
          rareCount++;
        }

        // 4. First of the year
        // Prior-this-year list from daily_stats — DISTINCT com_name over
        // ~150 species × YTD days is still much faster than DISTINCT over
        // ~150 k detections.
        const yearStart = dateStr.substring(0, 4) + '-01-01';
        const foyRows = db.prepare(`
          WITH today AS (
            SELECT Com_Name, Sci_Name, MAX(Confidence) as Confidence,
                   MIN(Time) as Time, File_Name
            FROM active_detections
            WHERE Date = ? AND Confidence >= ?
            GROUP BY Com_Name
          ),
          prior AS (
            SELECT DISTINCT com_name as Com_Name FROM daily_stats
            WHERE date >= ? AND date < ?
          )
          SELECT t.Com_Name, t.Sci_Name, t.Confidence, t.Time, t.File_Name
          FROM today t
          LEFT JOIN prior p ON t.Com_Name = p.Com_Name
          WHERE p.Com_Name IS NULL
          ORDER BY t.Time ASC
          LIMIT ?
        `).all(dateStr, minConf, yearStart, dateStr, maxEvents);
        for (const r of foyRows) {
          if (events.some(e => e.sciName === r.Sci_Name)) continue;
          const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
          events.push({
            id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
            type: 'firstyear', time: r.Time.substr(0, 5),
            timeDecimal: h + m / 60,
            commonName: r.Com_Name, sciName: r.Sci_Name,
            confidence: r.Confidence,
            tags: ['firstyear'],
            photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
            photoFallback: '🪶',
            audioFile: r.File_Name,
            priority: 1,
          });
        }

        // 5. First diurnal detection of the day
        const firstDiurnal = db.prepare(`
          SELECT Com_Name, Sci_Name, Confidence, Time, File_Name
          FROM active_detections
          WHERE Date = ? AND Time >= ? AND Confidence >= ?
          ORDER BY Time ASC LIMIT 1
        `).get(dateStr, sunriseTime, minConf);
        if (firstDiurnal && !events.some(e => e.sciName === firstDiurnal.Sci_Name && e.time === firstDiurnal.Time.substr(0, 5))) {
          const h = parseInt(firstDiurnal.Time.substr(0, 2)), m = parseInt(firstDiurnal.Time.substr(3, 2));
          events.push({
            id: `evt_${dateStr.replace(/-/g, '')}_${firstDiurnal.Time.replace(/:/g, '')}_${firstDiurnal.Sci_Name.replace(/ /g, '-')}`,
            type: 'firstday', time: firstDiurnal.Time.substr(0, 5),
            timeDecimal: h + m / 60,
            commonName: firstDiurnal.Com_Name, sciName: firstDiurnal.Sci_Name,
            confidence: firstDiurnal.Confidence,
            tags: ['firstday'],
            photoUrl: `/birds/api/photo?sci=${encodeURIComponent(firstDiurnal.Sci_Name)}`,
            photoFallback: '🐦',
            audioFile: firstDiurnal.File_Name,
            priority: 1,
          });
        }

        // 6. Best detection of the day
        const bestDet = db.prepare(`
          SELECT Com_Name, Sci_Name, Confidence, Time, File_Name
          FROM active_detections
          WHERE Date = ? ORDER BY Confidence DESC LIMIT 1
        `).get(dateStr);
        if (bestDet && !events.some(e => e.sciName === bestDet.Sci_Name && e.time === bestDet.Time.substr(0, 5))) {
          const h = parseInt(bestDet.Time.substr(0, 2)), m = parseInt(bestDet.Time.substr(3, 2));
          events.push({
            id: `evt_${dateStr.replace(/-/g, '')}_${bestDet.Time.replace(/:/g, '')}_${bestDet.Sci_Name.replace(/ /g, '-')}`,
            type: 'best', time: bestDet.Time.substr(0, 5),
            timeDecimal: h + m / 60,
            commonName: bestDet.Com_Name, sciName: bestDet.Sci_Name,
            confidence: bestDet.Confidence,
            tags: ['best'],
            photoUrl: `/birds/api/photo?sci=${encodeURIComponent(bestDet.Sci_Name)}`,
            photoFallback: '🎵',
            audioFile: bestDet.File_Name,
            priority: 1,
          });
        }

        // 7. Species return (absent >= 10 days, back today)
        try {
          // last_date from daily_stats (MAX over per-day species rows).
          // Measured 12× faster than scanning detections for the 90-day
          // window.
          const returnRows = db.prepare(`
            WITH last AS (
              SELECT com_name as Com_Name, MAX(date) as last_date
              FROM daily_stats
              WHERE date < ? AND date >= DATE(?, '-90 days')
              GROUP BY com_name
            ),
            today AS (
              SELECT Com_Name, Sci_Name, MAX(Confidence) as Confidence,
                     MIN(Time) as Time, File_Name
              FROM active_detections
              WHERE Date = ? AND Confidence >= ?
              GROUP BY Com_Name
            )
            SELECT t.Com_Name, t.Sci_Name, t.Confidence, t.Time, t.File_Name,
                   l.last_date as last_seen
            FROM today t
            JOIN last l ON t.Com_Name = l.Com_Name
            WHERE l.last_date <= DATE(?, '-10 days')
            ORDER BY t.Confidence DESC
            LIMIT 5
          `).all(dateStr, dateStr, dateStr, minConf, dateStr);
          for (const r of returnRows) {
            if (events.some(e => e.sciName === r.Sci_Name)) continue;
            const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
            const absentDays = r.last_seen ? Math.round((new Date(dateStr) - new Date(r.last_seen)) / 86400000) : 0;
            events.push({
              id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
              type: 'species_return', time: r.Time.substr(0, 5),
              timeDecimal: h + m / 60,
              commonName: r.Com_Name, sciName: r.Sci_Name,
              confidence: r.Confidence,
              tags: ['species_return'],
              photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
              photoFallback: '🔄',
              audioFile: r.File_Name,
              priority: 2, absentDays,
            });
          }
        } catch(e) { console.error('[timeline species_return]', e.message); }

        // 8. Activity spike (species with 2x+ their daily average today)
        try {
          // baseline from daily_stats: sum of count_07 over the 30-day
          // window divided by the number of days that species was seen.
          const spikeRows = db.prepare(`
            WITH today AS (
              SELECT Com_Name, Sci_Name, COUNT(*) as today_count,
                     MIN(Time) as Time, MAX(Confidence) as Confidence, File_Name
              FROM active_detections
              WHERE Date = ? AND Confidence >= ?
              GROUP BY Com_Name
            ),
            baseline AS (
              SELECT com_name as Com_Name,
                     CAST(SUM(count_07) AS FLOAT) / COUNT(DISTINCT date) as avg_count
              FROM daily_stats
              WHERE date < ? AND date >= DATE(?, '-30 days') AND count_07 > 0
              GROUP BY com_name
            )
            SELECT t.Com_Name, t.Sci_Name, t.today_count, b.avg_count,
                   ROUND(CAST(t.today_count AS FLOAT) / b.avg_count, 1) as ratio,
                   t.Time, t.Confidence, t.File_Name
            FROM today t
            JOIN baseline b ON t.Com_Name = b.Com_Name
            WHERE b.avg_count >= 2 AND t.today_count >= b.avg_count * 2
            ORDER BY ratio DESC
            LIMIT 3
          `).all(dateStr, minConf, dateStr, dateStr);
          for (const r of spikeRows) {
            if (events.some(e => e.sciName === r.Sci_Name)) continue;
            const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
            events.push({
              id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
              type: 'activity_spike', time: r.Time.substr(0, 5),
              timeDecimal: h + m / 60,
              commonName: r.Com_Name, sciName: r.Sci_Name,
              confidence: r.Confidence,
              tags: ['activity_spike'],
              photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
              photoFallback: '📈',
              audioFile: r.File_Name,
              priority: 3, spikeRatio: r.ratio,
            });
          }
        } catch(e) { console.error('[timeline activity_spike]', e.message); }

        // 9. Dawn chorus — top species detected in first hour after sunrise
        if (hasGPS) {
          try {
            const chorusEnd = `${String(Math.floor(sunriseDecimal + 1)).padStart(2, '0')}:${String(Math.round(((sunriseDecimal + 1) % 1) * 60)).padStart(2, '0')}`;
            const chorusRows = db.prepare(`
              SELECT Com_Name, Sci_Name, MAX(Confidence) as Confidence,
                     MIN(Time) as Time, File_Name
              FROM active_detections
              WHERE Date = ? AND Time >= ? AND Time <= ? AND Confidence >= ?
              GROUP BY Com_Name
              ORDER BY MIN(Time) ASC
              LIMIT 5
            `).all(dateStr, sunriseTime, chorusEnd, minConf); // Use minConf param instead of hardcoded value
            for (const r of chorusRows) {
              if (events.some(e => e.sciName === r.Sci_Name)) continue;
              const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
              events.push({
                id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
                type: 'firstday', time: r.Time.substr(0, 5),
                timeDecimal: h + m / 60,
                commonName: r.Com_Name, sciName: r.Sci_Name,
                confidence: r.Confidence,
                tags: ['firstday'],
                photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
                photoFallback: '🐦',
                audioFile: r.File_Name,
                priority: 3,
              });
            }
          } catch(e) { console.error('[timeline dawn_chorus]', e.message); }
        }

        // 10. Top species — fill gaps with most-detected species of the day
        const MAX_BIRD_EVENTS = Math.max(12, maxEvents * 2);
        if (events.length < MAX_BIRD_EVENTS) {
          try {
            const topRows = db.prepare(`
              SELECT Com_Name, Sci_Name, COUNT(*) as n, MIN(Time) as Time,
                     MAX(Confidence) as Confidence, File_Name
              FROM active_detections
              WHERE Date = ? AND Confidence >= ?
              GROUP BY Com_Name
              ORDER BY COUNT(*) DESC
              LIMIT ?
            `).all(dateStr, minConf, MAX_BIRD_EVENTS);
            for (const r of topRows) {
              if (events.length >= MAX_BIRD_EVENTS) break;
              if (events.some(e => e.sciName === r.Sci_Name)) continue;
              const h = parseInt(r.Time.substr(0, 2)), m = parseInt(r.Time.substr(3, 2));
              events.push({
                id: `evt_${dateStr.replace(/-/g, '')}_${r.Time.replace(/:/g, '')}_${r.Sci_Name.replace(/ /g, '-')}`,
                type: 'top_species', time: r.Time.substr(0, 5),
                timeDecimal: h + m / 60,
                commonName: r.Com_Name, sciName: r.Sci_Name,
                confidence: r.Confidence,
                tags: ['top_species'],
                photoUrl: `/birds/api/photo?sci=${encodeURIComponent(r.Sci_Name)}`,
                photoFallback: '🐦',
                audioFile: r.File_Name,
                priority: 3, detectionCount: r.n,
              });
            }
          } catch(e) { console.error('[timeline top_species]', e.message); }
        }

        // ── Add astronomical events ──
        if (hasGPS) {
          events.push({
            id: `evt_${dateStr.replace(/-/g, '')}_sunrise`,
            type: 'astro', time: astronomy.sunriseStr,
            timeDecimal: astronomy.sunrise,
            commonName: 'Lever du soleil', sciName: '',
            confidence: 1, tags: [], photoFallback: '🌅',
            isAstro: true, priority: 0,
          });
          events.push({
            id: `evt_${dateStr.replace(/-/g, '')}_sunset`,
            type: 'astro', time: astronomy.sunsetStr,
            timeDecimal: astronomy.sunset,
            commonName: 'Coucher du soleil', sciName: '',
            confidence: 1, tags: [], photoFallback: '🌇',
            isAstro: true, priority: 0,
          });
        }

        // ── Clustering: group ≥3 events within 30 min window ──
        const sortedEvents = events.filter(e => !e.isAstro).sort((a, b) => a.timeDecimal - b.timeDecimal);
        const clusters = [];
        let i = 0;
        while (i < sortedEvents.length) {
          let j = i + 1;
          while (j < sortedEvents.length && sortedEvents[j].timeDecimal - sortedEvents[i].timeDecimal < 0.5) {
            j++;
          }
          const group = sortedEvents.slice(i, j);
          // Only cluster non-P1 events
          const p1Events = group.filter(e => e.priority === 1);
          const clusterableEvents = group.filter(e => e.priority > 1);
          if (clusterableEvents.length >= 3) {
            // Keep P1 events standalone, cluster the rest
            p1Events.forEach(e => clusters.push(e));
            const avgTime = clusterableEvents.reduce((s, e) => s + e.timeDecimal, 0) / clusterableEvents.length;
            const h = Math.floor(avgTime), m = Math.round((avgTime - h) * 60);
            clusters.push({
              id: `cluster_${dateStr.replace(/-/g, '')}_${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}`,
              type: 'cluster',
              time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
              timeDecimal: avgTime,
              count: clusterableEvents.length,
              species: clusterableEvents.map(e => ({ commonName: e.commonName, sciName: e.sciName, type: e.type, photoFallback: e.photoFallback, photoUrl: e.photoUrl, confidence: e.confidence, time: e.time, tags: e.tags })),
              colors: clusterableEvents.map(e => {
                const typeColors = { nocturnal: '#818cf8', rare: '#f43f5e', firstyear: '#fbbf24', firstday: '#34d399', best: '#60a5fa' };
                return typeColors[e.type] || '#8b949e';
              }),
              priority: 3,
            });
          } else {
            group.forEach(e => clusters.push(e));
          }
          i = j;
        }

        // Re-add astro events
        const astroEvents = events.filter(e => e.isAstro);
        const allEvents = [...clusters, ...astroEvents].sort((a, b) => a.timeDecimal - b.timeDecimal);

        // ── Assign above/below positions ──
        let lastPos = 'below';
        for (const ev of allEvents) {
          if (ev.isAstro || ev.type === 'cluster') continue;
          if (ev.priority === 1) {
            ev.position = 'above';
          } else {
            ev.position = lastPos === 'above' ? 'below' : 'above';
          }
          lastPos = ev.position;
          ev.vOff = 62 + Math.floor(Math.random() * 28);
        }

        // ── Notable count ──
        const notableCount = allEvents.filter(e => !e.isAstro && e.type !== 'cluster' && e.priority <= 2).length;

        // ── Navigation ──
        const prevRow = db.prepare(`SELECT MAX(Date) as prev_date FROM active_detections WHERE Date < ?`).get(dateStr);
        const nextRow = db.prepare(`SELECT MIN(Date) as next_date FROM active_detections WHERE Date > ?`).get(dateStr);

        // ── Moon phase name + emoji icon ──
        let moonPhaseName = '', moonIcon = '';
        if (hasGPS) {
          const p = astronomy.moonPhase;
          // 8 standard Unicode moon phase emoji (U+1F311–1F318).
          // Ranges divide the 0→1 cycle into 8 equal slices.
          const MOON = [
            { max: 0.0625, name: 'new_moon',         icon: '🌑' },
            { max: 0.1875, name: 'waxing_crescent',  icon: '🌒' },
            { max: 0.3125, name: 'first_quarter',    icon: '🌓' },
            { max: 0.4375, name: 'waxing_gibbous',   icon: '🌔' },
            { max: 0.5625, name: 'full_moon',        icon: '🌕' },
            { max: 0.6875, name: 'waning_gibbous',   icon: '🌖' },
            { max: 0.8125, name: 'last_quarter',     icon: '🌗' },
            { max: 0.9375, name: 'waning_crescent',  icon: '🌘' },
            { max: 1.01,   name: 'new_moon',         icon: '🌑' },
          ];
          const m = MOON.find(x => p < x.max) || MOON[0];
          moonPhaseName = m.name;
          moonIcon = m.icon;
        }

        const result = {
          date: dateStr,
          meta: {
            totalDetections: statsRow?.totalDetections || 0,
            totalSpecies: statsRow?.totalSpecies || 0,
            notableCount,
            sunrise: hasGPS ? astronomy.sunriseStr : null,
            sunset: hasGPS ? astronomy.sunsetStr : null,
            sunriseDecimal: hasGPS ? astronomy.sunrise : null,
            sunsetDecimal: hasGPS ? astronomy.sunset : null,
            moonPhase: hasGPS ? astronomy.moonPhase : null,
            moonIllumination: hasGPS ? astronomy.moonIllumination : null,
            moonPhaseName,
            moonIcon,
            isToday,
            hasPrevDay: !!prevRow?.prev_date,
            hasNextDay: !!nextRow?.next_date,
            astronomy: hasGPS ? astronomy : null,
          },
          events: allEvents,
          density: densityRows,
          navigation: {
            prevDate: prevRow?.prev_date || null,
            nextDate: nextRow?.next_date || null,
          },
        };

        resultCache.set('tl:' + cacheKey, result, ttl);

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


  return false;
}

module.exports = { handle };
