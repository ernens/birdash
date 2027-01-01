'use strict';
/**
 * The weather compared like with like (server/lib/weather-effects.js).
 *
 *   GET /api/weather/effects?conf=     station and species effects of frost,
 *                                      heat, rain, wind, fog, storm; species
 *                                      × temperature
 *   GET /api/weather/search?…&conf=    hours matching temp_min/max,
 *                                      precip_min/max, wind_min/max,
 *                                      hour_min/max, date_from/to, codes;
 *                                      species with detections and ratio
 *
 * One hour counts when the station recorded that day and its weather is
 * known. The days before today are kept one by one (lib/day-rows.js); today up
 * to the current hour is read each time.
 */
const resultCache = require('../lib/result-cache');
const effects = require('../lib/weather-effects');
const dayRows = require('../lib/day-rows');
const { localDateStr } = require('../lib/local-date');
const { displayConfidence } = require('../lib/config');

const IDX_TTL = 10 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const HOURS_SQL = `
  SELECT w.date, w.hour, w.temp_c as t, w.precip_mm as p, w.wind_kmh as k, w.weather_code as c
  FROM vdb.weather_hourly w
  WHERE (w.date < ? OR (w.date = ? AND w.hour <= ?)) AND w.date IN (SELECT DISTINCT Date FROM detections WHERE Date <= ?)
  ORDER BY w.date, w.hour`;
const DETS = { kind: 'weather', row: ([d, h, s, cn, n, sc]) => ({ d, h, s, cn, n, sc }), sql: `
  SELECT Date, CAST(SUBSTR(Time,1,2) AS INT) AS h, Sci_Name, Com_Name, COUNT(*), SUM(Confidence)
  FROM active_detections WHERE Confidence >= ? AND Date BETWEEN ? AND ?
  GROUP BY Date, h, Sci_Name, Com_Name` };

function getIndex(db, conf) {
  const today = localDateStr();
  const hourNow = new Date().getHours();
  const key = `wx-idx:${conf}:${today}:${hourNow}`;
  const hit = resultCache.get(key);
  if (hit) return hit;
  const dets = dayRows.past(db, DETS, conf, today).concat(dayRows.now(db, DETS, conf, today));
  const idx = effects.index(db.prepare(HOURS_SQL).all(today, today, hourNow, today), dets);
  idx.from = idx.hours.length ? idx.hours[0].date : null;
  idx.to = idx.hours.length ? idx.hours[idx.hours.length - 1].date : null;
  resultCache.set(key, idx, IDX_TTL);
  return idx;
}
const warm = db => db.prepare('SELECT 1 FROM vdb.weather_hourly LIMIT 1').get() && dayRows.warm(db, DETS, displayConfidence(), localDateStr());

function num(qs, k) {
  const v = qs.get(k);
  if (v == null || v === '') return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || (pathname !== '/api/weather/effects' && pathname !== '/api/weather/search')) return false;
  const { db, JSON_CT } = ctx;
  try {
    const qs = new URL(req.url, 'http://x').searchParams;
    const conf = require('../lib/config').confParam(qs.get('conf'));
    const idx = getIndex(db, conf);
    let body;
    if (pathname === '/api/weather/effects') {
      const key = `wx-eff:${conf}:${localDateStr()}:${new Date().getHours()}`;
      body = resultCache.get(key);
      if (!body) {
        body = { conf, from: idx.from, to: idx.to, hours: idx.hours.length,
          conditions: effects.conditions(idx), temperature: effects.temperature(idx) };
        resultCache.set(key, body, IDX_TTL);
      }
    } else {
      const codes = (qs.get('codes') || '').split(',').map(s => s.trim()).filter(s => /^\d+$/.test(s)).map(Number);
      const df = qs.get('date_from'), dt = qs.get('date_to');
      const f = {
        tempMin: num(qs, 'temp_min'), tempMax: num(qs, 'temp_max'),
        precipMin: num(qs, 'precip_min'), precipMax: num(qs, 'precip_max'),
        windMin: num(qs, 'wind_min'), windMax: num(qs, 'wind_max'),
        hourMin: num(qs, 'hour_min'), hourMax: num(qs, 'hour_max'),
        dateFrom: ISO.test(df || '') ? df : null, dateTo: ISO.test(dt || '') ? dt : null,
        codes: codes.length ? new Set(codes) : null,
      };
      const limit = Math.min(200, Math.max(1, parseInt(qs.get('limit') || '20', 10) || 20));
      body = { conf, from: idx.from, to: idx.to, ...effects.search(idx, f, limit) };
    }
    res.writeHead(200, JSON_CT);
    res.end(JSON.stringify(body));
  } catch (e) {
    console.error('[weather-effects]', e.message);
    res.writeHead(500, JSON_CT);
    res.end(JSON.stringify({ error: 'weather effects failed' }));
  }
  return true;
}

module.exports = { handle, warm };
