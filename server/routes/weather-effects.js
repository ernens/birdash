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
 * known. The days before today are read once (cleared with every change of
 * the detections); today up to the current hour is read each time.
 */
const resultCache = require('../lib/result-cache');
const effects = require('../lib/weather-effects');
const { localDateStr } = require('../lib/local-date');

const PAST_TTL = 6 * 60 * 60 * 1000;
const IDX_TTL = 10 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function readRows(db, conf, today, hourNow, past) {
  const dayCond = past ? 'w.date < ?' : 'w.date = ? AND w.hour <= ?';
  const dayArgs = past ? [today] : [today, hourNow];
  const hours = db.prepare(`
    SELECT w.date, w.hour, w.temp_c as t, w.precip_mm as p, w.wind_kmh as k, w.weather_code as c
    FROM vdb.weather_hourly w
    WHERE ${dayCond} AND w.date IN (SELECT DISTINCT Date FROM detections WHERE Date ${past ? '<' : '='} ?)
    ORDER BY w.date, w.hour`).all(...dayArgs, today);
  const dets = db.prepare(`
    SELECT w.date, w.hour, d.Sci_Name as s, d.Com_Name as cn, COUNT(*) as n, SUM(d.Confidence) as sc
    FROM vdb.weather_hourly w
    CROSS JOIN active_detections d
      ON d.Date = w.date
     AND d.Time >= printf('%02d:00:00', w.hour) AND d.Time < printf('%02d:00:00', w.hour + 1)
    WHERE ${dayCond} AND d.Confidence >= ?
    GROUP BY w.date, w.hour, d.Sci_Name, d.Com_Name`).all(...dayArgs, conf);
  return { hours, dets };
}

function getIndex(db, conf) {
  const today = localDateStr();
  const hourNow = new Date().getHours();
  const key = `wx-idx:${conf}:${today}:${hourNow}`;
  const hit = resultCache.get(key);
  if (hit) return hit;
  const pastKey = `wx-past:${conf}:${today}`;
  let past = resultCache.get(pastKey);
  if (!past) { past = readRows(db, conf, today, hourNow, true); resultCache.set(pastKey, past, PAST_TTL); }
  const now = readRows(db, conf, today, hourNow, false);
  // index() writes into the hour objects: give it copies.
  const idx = effects.index([...past.hours, ...now.hours].map(h => ({ ...h })), past.dets.concat(now.dets));
  idx.from = idx.hours.length ? idx.hours[0].date : null;
  idx.to = idx.hours.length ? idx.hours[idx.hours.length - 1].date : null;
  resultCache.set(key, idx, IDX_TTL);
  return idx;
}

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

module.exports = { handle };
