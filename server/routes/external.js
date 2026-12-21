'use strict';
/**
 * External API routes — BirdWeather, eBird notable, weather
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const resultCache = require('../lib/result-cache');
const weatherPrefetch = require('../lib/weather-prefetch');

// Cache TTL for weather analytics endpoints.
// Weather updates hourly and detections only append, so a 15-min cache
// keeps the page snappy on reload without ever showing stale-by-an-hour
// numbers. Lengthened from 5 min after the 2026-05-13 audit which
// showed cold full-table scans of 60-70 s on weather.html.
const WEATHER_ANALYTICS_TTL = 15 * 60 * 1000;

// Wrapper: try cache by normalized URL key, fall through to compute.
// Returns true if it served a cached response (caller should return).
function serveFromCache(req, res, ctx, label) {
  const key = label + '|' + (req.url.split('?')[1] || '');
  const hit = resultCache.get(key);
  if (hit) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'HIT' });
    res.end(hit);
    return true;
  }
  // Patch res.end to capture the computed response body for caching
  const origEnd = res.end.bind(res);
  res.end = function (body) {
    if (typeof body === 'string' && res.statusCode === 200) {
      resultCache.set(key, body, WEATHER_ANALYTICS_TTL);
    }
    return origEnd(body);
  };
  return false;
}

let _bwCache = null;
const BW_TTL = 5 * 60 * 1000;
let _ebirdCache = null, _ebirdCacheTs = 0;
const EBIRD_TTL = 3600 * 1000;
let _weatherCache = null, _weatherCacheTs = 0;
// Open-Meteo proxy cache: 6 h. Historical days never change after the
// fact and the 2-day forecast resolution is good enough on 6 h — see
// weather-watcher.js for the hourly raw poller. Was 1 h until 2026-05-13
// when we measured 83 s cold-start latency from Pi → Open-Meteo.
const WEATHER_TTL = 6 * 3600 * 1000;

// Fetch JSON from HTTPS URL
function fetchJson(url, extraHeaders = {}) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https') ? https : require('http');
    const headers = { 'User-Agent': 'BIRDASH/1.0', 'Accept': 'application/json', ...extraHeaders };
    lib.get(url, { headers }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch(e) { resolve(null); } });
      res.on('error', () => resolve(null));
    }).on('error', () => resolve(null));
  });
}

// Does the engine send detections to BirdWeather? Same rule as _overlay_station
// in engine.py: a token in config.toml wins, else the one typed in Settings. The
// public station number alone cannot upload. Never returns the token itself.
// The public number of the station. The field holds either the number or the
// token; next to a token, the number goes in BIRDWEATHER_NUMBER.
function bwNumber(conf) {
  const id = String(conf.BIRDWEATHER_ID || '').trim();
  if (/^\d+$/.test(id)) return id;
  const n = String(conf.BIRDWEATHER_NUMBER || '').trim();
  return /^\d+$/.test(n) ? n : '';
}

function bwUploads(id) {
  try {
    const toml = [path.join(process.env.HOME || '', 'birdengine', 'config.toml'),
      path.join(__dirname, '..', '..', 'engine', 'config.toml')].find(f => fs.existsSync(f));
    const section = (fs.readFileSync(toml, 'utf8').split(/^\[birdweather\]\s*$/m)[1] || '').split(/^\[/m)[0];
    if (/^station_id\s*=\s*"[^"]+"/m.test(section)) return /^enabled\s*=\s*true/m.test(section);
  } catch { /* no engine on this machine */ }
  return !!id && !/^\d+$/.test(id);
}

// eBird region of the station: the one of the nearest known birding spot. A
// country, or a state where a country-wide list would say nothing.
const BY_STATE = new Set(['US', 'CA', 'AU', 'BR', 'CN', 'IN', 'RU', 'MX', 'AR']);
let _ebirdRegion = { key: '', region: '' };
async function ebirdRegion(lat, lon, apiKey) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return '';
  const key = `${lat},${lon}`;
  if (_ebirdRegion.key === key) return _ebirdRegion.region;
  const spots = await fetchJson(`https://api.ebird.org/v2/ref/hotspot/geo?lat=${lat}&lng=${lon}&dist=50&fmt=json`,
    { 'X-eBirdApiToken': apiKey });
  if (!Array.isArray(spots)) throw new Error('region lookup failed');
  const scale = Math.cos(lat * Math.PI / 180);
  const far = s => (s.lat - lat) ** 2 + ((s.lng - lon) * scale) ** 2;
  const near = spots.reduce((a, b) => (!a || far(b) < far(a) ? b : a), null);
  const region = near ? (BY_STATE.has(near.countryCode) && near.subnational1Code) || near.countryCode : '';
  _ebirdRegion = { key, region };
  return region;
}

function handle(req, res, pathname, ctx) {
  const { parseBirdnetConf, readJsonFile, birdashDb, db, EBIRD_API_KEY, BW_STATION_ID } = ctx;

  // ── Route : GET /api/birdweather/status ─────────────────────────────────────
  // Lightweight status check — used by the header to decide whether to show
  // the "Open on BirdWeather" button. Reads live from birdnet.conf so the
  // header reflects a station-ID change without restarting birdash.
  // (parseBirdnetConf is async — the original landed without await and
  // always returned an empty stationId.)
  if (req.method === 'GET' && pathname === '/api/birdweather/status') {
    parseBirdnetConf().then((conf) => {
      const id = String(conf.BIRDWEATHER_ID || '').trim();
      // A token is a secret and has no page of its own: only the number links.
      const stationId = bwNumber(conf);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ stationId, enabled: stationId.length > 0, uploads: bwUploads(id) }));
    }).catch(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ stationId: '', enabled: false }));
    });
    return true;
  }

  // ── Route : GET /api/birdweather ─────────────────────────────────────────────
  // Proxy BirdWeather API — évite les CORS + cache 5 min
  // ?endpoint=stats|species|detections  ?period=day|week|month|all
  if (req.method === 'GET' && pathname === '/api/birdweather') {
    const qp       = new URL(req.url, 'http://localhost').searchParams;
    const VALID_ENDPOINTS = ['stats', 'species', 'detections'];
    const VALID_PERIODS   = ['day', 'week', 'month', 'all'];
    const endpoint = VALID_ENDPOINTS.includes(qp.get('endpoint')) ? qp.get('endpoint') : 'stats';
    const period   = VALID_PERIODS.includes(qp.get('period'))     ? qp.get('period')   : 'day';
    const locale   = /^[a-z]{2}$/.test(qp.get('locale') || '')   ? qp.get('locale')   : 'en';
    const limit    = Math.min(20, Math.max(1, parseInt(qp.get('limit') || '10') || 10));
    (async () => {
      const conf = await parseBirdnetConf().catch(() => ({}));
      // The public number when there is one: the token stays on the station.
      const id = bwNumber(conf) || String(conf.BIRDWEATHER_ID || '').trim() || BW_STATION_ID;
      if (!id) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'no_station' }));
        return;
      }
      const cacheKey = [id, endpoint, period, limit, locale].join('_');
      if (_bwCache && _bwCache[cacheKey] && _bwCache[cacheKey]._ts && (Date.now() - _bwCache[cacheKey]._ts) < BW_TTL) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'HIT' });
        res.end(JSON.stringify(_bwCache[cacheKey]));
        return;
      }
      try {
        const BASE = `https://app.birdweather.com/api/v1/stations/${encodeURIComponent(id)}`;
        const url = endpoint === 'stats'
          ? `${BASE}/stats?period=${period}`
          : endpoint === 'species'
          ? `${BASE}/species?period=${period}&limit=${limit}&locale=${locale}`
          : `${BASE}/detections?limit=${limit}&locale=${locale}`;
        const data = await fetchJson(url);
        if (!data) { res.writeHead(502); res.end(JSON.stringify({ error: 'birdweather_unreachable' })); return; }
        // Injecter l'ID de station dans la réponse stats pour que le client l'affiche
        if (endpoint === 'stats') data.stationId = /^\d+$/.test(id) ? id : '';
        if (!_bwCache) _bwCache = {};
        data._ts = Date.now();
        _bwCache[cacheKey] = data;
        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'MISS' });
        res.end(JSON.stringify(data));
      } catch(e) {
        console.error('[BirdWeather]', e.message);
        res.writeHead(500); res.end(JSON.stringify({ error: 'birdweather_error' }));
      }
    })();
    return true;
  }

  // ── Route : GET /api/ebird-notable ─────────────────────────────────────────
  // Notable eBird observations in the station's region.
  // Optional: ?days=7&maxResults=20
  if (req.method === 'GET' && pathname === '/api/ebird-notable') {
    (async () => {
      const conf = await parseBirdnetConf().catch(() => ({}));
      const apiKey = String(conf.EBIRD_API_KEY || '').trim() || EBIRD_API_KEY;
      if (!apiKey) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'no_key' }));
        return;
      }
      const lat = parseFloat(conf.LATITUDE), lon = parseFloat(conf.LONGITUDE);
      const params = new URL(req.url, 'http://localhost').searchParams;
      const days       = Math.min(30, Math.max(1, parseInt(params.get('days')) || 7));
      const maxResults = Math.min(50, Math.max(1, parseInt(params.get('maxResults')) || 20));
      const locale     = /^[a-z]{2}/.exec(conf.DATABASE_LANG || '')?.[0] || 'en';
      const cacheKey   = [apiKey, lat, lon, days, maxResults, locale].join('_');

      if (_ebirdCache && _ebirdCache.key === cacheKey && (Date.now() - _ebirdCacheTs) < EBIRD_TTL) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'HIT' });
        res.end(JSON.stringify(_ebirdCache.data));
        return;
      }
      try {
        const region = await ebirdRegion(lat, lon, apiKey);
        if (!region) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'no_position' }));
          return;
        }
        const url = `https://api.ebird.org/v2/data/obs/${region}/recent/notable?detail=simple&back=${days}&maxResults=${maxResults}&sppLocale=${locale}`;

        const data = await fetchJson(url, { 'X-eBirdApiToken': apiKey });
        if (!data) {
          res.writeHead(502); res.end(JSON.stringify({ error: 'ebird_unreachable' }));
          return;
        }

        // Normaliser les données
        const result = (Array.isArray(data) ? data : []).map(obs => ({
          comName:   obs.comName,
          sciName:   obs.sciName,
          locName:   obs.locName,
          lat:       obs.lat,
          lng:       obs.lng,
          obsDt:     obs.obsDt,
          howMany:   obs.howMany || 1,
          subId:     obs.subId,
          obsUrl:    `https://ebird.org/checklist/${obs.subId}`,
        }));

        _ebirdCache   = { key: cacheKey, data: { obs: result, region, fetchedAt: new Date().toISOString() } };
        _ebirdCacheTs = Date.now();

        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'MISS' });
        res.end(JSON.stringify(_ebirdCache.data));
      } catch(e) {
        console.error('[eBird]', e.message);
        res.writeHead(500); res.end(JSON.stringify({ error: 'ebird_error' }));
      }
    })();
    return true;
  }

  // ── Route : GET /api/weather?days=30 ─────────────────────────────────────
  // Serves the cached daily aggregate that weather-prefetch.js keeps warm
  // on disk. The on-disk read is ~2 ms; the in-memory copy (_weatherCache)
  // is even faster and avoids re-parsing JSON. A background refresh kicks
  // in when the on-disk copy is older than half the prefetch tick, so the
  // user never waits for the external API at request time.
  //
  // Cold-boot fallback: if the cache file isn't there yet (server just
  // started, prefetch first tick hasn't run), trigger a refresh and await
  // it. This is the only path that can still take 30+ s, and it happens
  // at most once per process restart.
  if (req.method === 'GET' && pathname === '/api/weather') {
    (async () => {
      try {
        const params = new URL(req.url, 'http://localhost').searchParams;
        const days = Math.min(90, Math.max(1, parseInt(params.get('days') || '30')));

        // In-memory shortcut: same window, age below WEATHER_TTL.
        if (_weatherCache && _weatherCache._days === days &&
            (Date.now() - _weatherCacheTs) < WEATHER_TTL) {
          res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'HIT' });
          const { _days: _, ...cached } = _weatherCache;
          res.end(JSON.stringify(cached));
          return;
        }

        // Read the prefetched copy. It's refreshed every 30 min in the
        // background by weather-prefetch.js, so unless we're seconds into
        // a fresh boot it's always there. The prefetch window matches
        // weather.html's default 30 d, but we serve it for any `days`
        // value ≤ that — the page only ever slices, never extends.
        const cached = weatherPrefetch.read();
        if (cached && cached._days >= days) {
          _weatherCache = cached;
          _weatherCacheTs = Date.now() - cached.ageMs;
          res.writeHead(200, { 'Content-Type': 'application/json',
            'X-Cache': cached.ageMs < WEATHER_TTL ? 'HIT-DISK' : 'STALE-DISK' });
          const { _days: _, ageMs: __, ...responseData } = cached;
          res.end(JSON.stringify(responseData));
          // Trigger a background refresh if the disk copy is past mid-life;
          // keeps the on-disk copy fresher than the cron tick alone.
          if (cached.ageMs > (15 * 60 * 1000)) weatherPrefetch.refresh(days);
          return;
        }

        // Cold-boot fallback: no disk cache. Await an inline refresh.
        const fresh = await weatherPrefetch.refresh(days);
        if (!fresh) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'open_meteo_error' }));
          return;
        }
        _weatherCache = fresh;
        _weatherCacheTs = Date.now();
        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'MISS' });
        const { _days: _, ...responseData } = fresh;
        res.end(JSON.stringify(responseData));
      } catch(e) {
        console.error('[weather]', e.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'weather_error', message: e.message }));
      }
    })();
    return true;
  }

  // ── Route : GET /api/weather/range?from=YYYY-MM-DD&to=YYYY-MM-DD ─────────
  // Returns all hourly snapshots in the date range (inclusive). Used by pages
  // that display many detections at once — avoids N round-trips for N visible
  // detections by letting the frontend look up by (date, hour) from one fetch.
  if (req.method === 'GET' && pathname === '/api/weather/range') {
    try {
      if (!birdashDb) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'weather_unavailable' }));
        return true;
      }
      const params = new URL(req.url, 'http://localhost').searchParams;
      const from = params.get('from');
      const to = params.get('to') || from;
      if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad_request' }));
        return true;
      }
      const rows = birdashDb.prepare(`SELECT date, hour, temp_c, humidity_pct, wind_kmh,
          wind_dir_deg, precip_mm, cloud_pct, pressure_hpa, weather_code
          FROM weather_hourly WHERE date >= ? AND date <= ? ORDER BY date, hour`).all(from, to);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ from, to, count: rows.length, snapshots: rows }));
    } catch(e) {
      console.error('[weather/range]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'weather_error', message: e.message }));
    }
    return true;
  }

  // ── Route : GET /api/weather/at?date=YYYY-MM-DD&time=HH:MM:SS ────────────
  // Returns the hourly weather snapshot covering the given moment, populated
  // by the weather-watcher background poller. 404 if no snapshot recorded
  // yet (typical for very recent detections before the next hourly poll).
  if (req.method === 'GET' && pathname === '/api/weather/at') {
    try {
      if (!birdashDb) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'weather_unavailable' }));
        return true;
      }
      const params = new URL(req.url, 'http://localhost').searchParams;
      const date = params.get('date');
      const time = params.get('time');
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !time) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad_request' }));
        return true;
      }
      const hour = parseInt(time.split(':')[0], 10);
      if (isNaN(hour) || hour < 0 || hour > 23) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad_time' }));
        return true;
      }
      const row = birdashDb.prepare(`SELECT temp_c, humidity_pct, wind_kmh, wind_dir_deg,
          precip_mm, cloud_pct, pressure_hpa, weather_code FROM weather_hourly
          WHERE date = ? AND hour = ?`).get(date, hour);
      if (!row) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ date, hour, ...row }));
    } catch(e) {
      console.error('[weather/at]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'weather_error', message: e.message }));
    }
    return true;
  }

  // ════════════════════════════════════════════════════════════════════════
  // ── Weather analytics (phase C) ────────────────────────────────────────
  // ════════════════════════════════════════════════════════════════════════
  // All four endpoints below JOIN active_detections (read DB) with
  // weather_hourly via the ATTACH'd `vdb` schema. The PK on
  // weather_hourly(date, hour) keeps each lookup O(log N).

  // WMO weather code → category bucket. Mirrored client-side in
  // bird-weather-chip.js wmoIcon/wmoLabel for consistency.
  const WMO_CASE = `CASE
    WHEN w.weather_code = 0 THEN 'clear'
    WHEN w.weather_code <= 2 THEN 'partly_cloudy'
    WHEN w.weather_code = 3 THEN 'cloudy'
    WHEN w.weather_code <= 48 THEN 'fog'
    WHEN w.weather_code <= 57 THEN 'drizzle'
    WHEN w.weather_code <= 67 OR (w.weather_code BETWEEN 80 AND 82) THEN 'rain'
    WHEN w.weather_code BETWEEN 71 AND 86 THEN 'snow'
    WHEN w.weather_code >= 95 THEN 'storm'
    ELSE 'unknown' END`;

  // Shared FROM + JOIN clause — used by every analytics query so we only
  // have to change the join shape in one place if the schema ever moves.
  //
  // Drives FROM weather_hourly (the small, 23 k-row side), then JOINs into
  // active_detections via the composite expression index idx_date_hour_conf.
  // Putting weather first is the only way SQLite's planner picks the right
  // plan when a date floor is present: with `FROM detections d JOIN
  // weather w` SQLite synthesised an automatic partial covering index on
  // (hour) alone, scanning weather_hourly per row → 10-17 s on heatmap.
  // Measured 2026-05-13; flipped layout brings the same query to 0.04-0.4 s.
  // Starts from the weather hours, then finds their detections through the
  // (Date, Time) index. The other way round (d.Date = w.date, d.Date being of
  // NUMERIC affinity and w.date TEXT) read all the detections: up to 67 s for
  // one card, with the whole server waiting. Same rows either way.
  const WEATHER_FROM_JOIN = `FROM vdb.weather_hourly w
      CROSS JOIN active_detections d
        ON d.Date = w.date
       AND d.Time >= printf('%02d:00:00', w.hour) AND d.Time < printf('%02d:00:00', w.hour + 1)`;

  // ── Route : GET /api/weather/condition-summary ───────────────────────────
  // Overall counts of detections + distinct species per WMO category.
  // Drives the pie/bar overview at the top of the analytics section.
  if (req.method === 'GET' && pathname === '/api/weather/condition-summary') {
    if (serveFromCache(req, res, ctx, 'cond-summary')) return true;
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const minConf = require('../lib/config').confParam(params.get('conf'));
      const rows = db.prepare(`SELECT ${WMO_CASE} AS condition,
          COUNT(*) AS detections, COUNT(DISTINCT d.Sci_Name) AS species
        ${WEATHER_FROM_JOIN}
        WHERE d.Confidence >= ? GROUP BY condition ORDER BY detections DESC`).all(minConf);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows }));
    } catch(e) {
      console.error('[weather/condition-summary]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'analytics_error', message: e.message }));
    }
    return true;
  }

  // Shared filter parser for /species-by-condition and /match-summary.
  // Reads weather + time + date filters from URLSearchParams and returns
  // { wherePred: [...], args: [...] } ready to splice into a query.
  function parseWeatherFilters(params) {
    const wherePred = ['d.Confidence >= ?'];
    const args = [require('../lib/config').confParam(params.get('conf'))];
    const numFilter = (key, col, op) => {
      const v = params.get(key);
      if (v == null || v === '') return;
      const n = parseFloat(v);
      if (!isNaN(n)) { wherePred.push(`w.${col} ${op} ?`); args.push(n); }
    };
    numFilter('temp_min',   'temp_c',   '>=');
    numFilter('temp_max',   'temp_c',   '<=');
    numFilter('precip_min', 'precip_mm', '>=');
    numFilter('precip_max', 'precip_mm', '<=');
    numFilter('wind_min',   'wind_kmh', '>=');
    numFilter('wind_max',   'wind_kmh', '<=');
    const hourMin = params.get('hour_min'), hourMax = params.get('hour_max');
    if (hourMin != null && hourMin !== '') {
      const h = parseInt(hourMin, 10);
      if (!isNaN(h)) { wherePred.push(`w.hour >= ?`); args.push(h); }
    }
    if (hourMax != null && hourMax !== '') {
      const h = parseInt(hourMax, 10);
      if (!isNaN(h)) { wherePred.push(`w.hour <= ?`); args.push(h); }
    }
    const dateFrom = params.get('date_from'), dateTo = params.get('date_to');
    // Filter on w.date (not d.Date) so the planner can drive from the PK
    // on weather_hourly. They are equal by the JOIN ON clause.
    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) { wherePred.push(`w.date >= ?`); args.push(dateFrom); }
    if (dateTo   && /^\d{4}-\d{2}-\d{2}$/.test(dateTo))   { wherePred.push(`w.date <= ?`); args.push(dateTo); }
    const codesRaw = (params.get('codes') || '').split(',').map(s => s.trim()).filter(s => /^\d+$/.test(s));
    if (codesRaw.length) {
      wherePred.push(`w.weather_code IN (${codesRaw.map(() => '?').join(',')})`);
      args.push(...codesRaw.map(Number));
    }
    return { wherePred, args };
  }

  // ── Route : GET /api/weather/species-by-condition ────────────────────────
  // Top species matching weather predicates. Drives the cold/storm/rain/wind
  // leaderboards AND the custom-search card. All filters optional, AND'd.
  // Params:
  //   temp_min, temp_max          (°C)
  //   codes=95,96,99               WMO codes (comma list)
  //   precip_min, precip_max       (mm)
  //   wind_min, wind_max           (km/h)
  //   hour_min, hour_max           (0-23, by detection time)
  //   date_from, date_to           (YYYY-MM-DD, season filter)
  //   conf=0.7  limit=20
  if (req.method === 'GET' && pathname === '/api/weather/species-by-condition') {
    if (serveFromCache(req, res, ctx, 'species-by-cond')) return true;
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const { wherePred, args } = parseWeatherFilters(params);
      const limit = Math.min(500, Math.max(1, parseInt(params.get('limit') || '20')));
      const rows = db.prepare(`SELECT d.Sci_Name AS sci_name, d.Com_Name AS com_name,
          COUNT(*) AS detections, ROUND(AVG(d.Confidence) * 100, 1) AS avg_conf
        ${WEATHER_FROM_JOIN}
        WHERE ${wherePred.join(' AND ')}
        GROUP BY d.Sci_Name, d.Com_Name
        ORDER BY detections DESC LIMIT ?`).all(...args, limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows, total: rows.length }));
    } catch(e) {
      console.error('[weather/species-by-condition]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'analytics_error', message: e.message }));
    }
    return true;
  }

  // ── Route : GET /api/weather/match-summary ───────────────────────────────
  // Same filter shape as species-by-condition, but returns just the totals
  // — used by the live "12 348 détections · 47 espèces" header on the
  // custom-search card so we don't transfer the full row list just to count.
  if (req.method === 'GET' && pathname === '/api/weather/match-summary') {
    if (serveFromCache(req, res, ctx, 'match-summary')) return true;
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const { wherePred, args } = parseWeatherFilters(params);
      // Implicit 30-day window when caller didn't pass date_from. Without
      // it the COUNT(*) walks the full 350 k-row detections table on every
      // miss — ~32-67 s in May 2026. The custom-search card on weather.html
      // shows a 30-day chart above, so this window is the matching scope.
      if (!params.get('date_from')) {
        wherePred.push(`w.date >= date('now','-30 days')`);
      }
      const row = db.prepare(`SELECT COUNT(*) AS detections,
          COUNT(DISTINCT d.Sci_Name) AS species
        ${WEATHER_FROM_JOIN}
        WHERE ${wherePred.join(' AND ')}`).get(...args);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(row || { detections: 0, species: 0 }));
    } catch(e) {
      console.error('[weather/match-summary]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'analytics_error', message: e.message }));
    }
    return true;
  }

  // ── Route : GET /api/weather/species-heatmap ─────────────────────────────
  // Cross-tab: top N species × temperature buckets. Returns dense matrix
  // suitable for ECharts/Chart.js heatmap rendering.
  // Params: top=30  conf=0.7  bin_size=5  bin_min=-15  bin_max=35
  if (req.method === 'GET' && pathname === '/api/weather/species-heatmap') {
    if (serveFromCache(req, res, ctx, 'species-heatmap')) return true;
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const minConf = require('../lib/config').confParam(params.get('conf'));
      const top = Math.min(60, Math.max(5, parseInt(params.get('top') || '30')));
      const binSize = Math.min(10, Math.max(1, parseInt(params.get('bin_size') || '5')));
      const binMin = parseInt(params.get('bin_min') || '-15');
      const binMax = parseInt(params.get('bin_max') || '35');
      // Window: default 30 d, override via ?days=N (use 0 for all-time).
      // Without it both queries below scan the full 350 k detections × JOIN,
      // measured at 60-73 s on Pi 4 in May 2026.
      const daysParam = params.get('days');
      const days = daysParam === null ? 30 : Math.max(0, parseInt(daysParam, 10) || 0);
      const dateFloor = days > 0 ? ` AND w.date >= date('now','-${days} days')` : '';

      // Step 1: top N species in the joined dataset (i.e. species with at
      // least one detection that has weather data).
      const topSpecies = db.prepare(`SELECT d.Sci_Name AS sci_name, d.Com_Name AS com_name,
          COUNT(*) AS total
        ${WEATHER_FROM_JOIN}
        WHERE d.Confidence >= ?${dateFloor}
        GROUP BY d.Sci_Name, d.Com_Name
        ORDER BY total DESC LIMIT ?`).all(minConf, top);
      if (!topSpecies.length) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ bins: [], species: [] }));
        return true;
      }
      // Step 2: per-(species, bin) count using bin index from temperature.
      // bin_idx = floor((temp_c - bin_min) / bin_size); clamped at edges so
      // outliers fall into the first/last bin rather than being dropped.
      const placeholders = topSpecies.map(() => '?').join(',');
      const sciNames = topSpecies.map(s => s.sci_name);
      const cells = db.prepare(`SELECT d.Sci_Name AS sci_name,
          MAX(0, MIN(?, CAST((w.temp_c - ?) / ? AS INT))) AS bin_idx,
          COUNT(*) AS n
        ${WEATHER_FROM_JOIN}
        WHERE d.Confidence >= ?${dateFloor} AND w.temp_c IS NOT NULL
          AND d.Sci_Name IN (${placeholders})
        GROUP BY d.Sci_Name, bin_idx`).all(
          Math.floor((binMax - binMin) / binSize) - 1, binMin, binSize, minConf, ...sciNames);

      const binCount = Math.floor((binMax - binMin) / binSize);
      const bins = [];
      for (let i = 0; i < binCount; i++) {
        const lo = binMin + i * binSize, hi = lo + binSize;
        bins.push({ idx: i, label: `${lo}…${hi}°C`, lo, hi });
      }
      const cellMap = new Map();
      for (const c of cells) cellMap.set(`${c.sci_name}|${c.bin_idx}`, c.n);
      const species = topSpecies.map(s => ({
        sci_name: s.sci_name, com_name: s.com_name, total: s.total,
        counts: bins.map(b => cellMap.get(`${s.sci_name}|${b.idx}`) || 0),
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ bins, species }));
    } catch(e) {
      console.error('[weather/species-heatmap]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'analytics_error', message: e.message }));
    }
    return true;
  }

  // ── Route : GET /api/weather/species-profile?species=Sci_name ────────────
  // Per-species distribution across weather conditions and temperature ranges.
  // Drives the "Profil météo" panel on species.html.
  if (req.method === 'GET' && pathname === '/api/weather/species-profile') {
    if (serveFromCache(req, res, ctx, 'species-profile')) return true;
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const sciName = params.get('species') || '';
      const minConf = require('../lib/config').confParam(params.get('conf'));
      if (!sciName) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad_request', message: 'species param required' }));
        return true;
      }
      // Callers pass the scientific or the common name: find the species
      // first, then read its detections through the Sci_Name index and look
      // each hour up in weather_hourly by its key. The shared join (weather
      // first, then every detection of that hour) read the whole table for
      // one species and held the server 10 to 33 s (Robin, Blackbird,
      // Sparrow), every request waiting behind it. CAST(d.Date AS TEXT): the
      // Date column is declared DATE, and comparing it to the TEXT date of
      // weather_hourly as is keeps SQLite off the (date, hour) key.
      const sci = db.prepare('SELECT 1 FROM detections WHERE Sci_Name = ? LIMIT 1').get(sciName)
        ? sciName
        : (db.prepare('SELECT Sci_Name FROM detections WHERE Com_Name = ? LIMIT 1').get(sciName) || {}).Sci_Name || sciName;
      const SPECIES_WEATHER = `FROM active_detections d
        CROSS JOIN vdb.weather_hourly w
          ON w.date = CAST(d.Date AS TEXT) AND w.hour = CAST(SUBSTR(d.Time, 1, 2) AS INT)`;
      const cond = db.prepare(`SELECT ${WMO_CASE} AS condition, COUNT(*) AS n
        ${SPECIES_WEATHER}
        WHERE d.Sci_Name = ? AND d.Confidence >= ?
        GROUP BY condition ORDER BY n DESC`).all(sci, minConf);
      // Temperature distribution in 5°C bins (clamped -15…+35)
      const temps = db.prepare(`SELECT
          MAX(0, MIN(9, CAST((w.temp_c - (-15)) / 5 AS INT))) AS bin_idx,
          COUNT(*) AS n
        ${SPECIES_WEATHER}
        WHERE d.Sci_Name = ? AND d.Confidence >= ? AND w.temp_c IS NOT NULL
        GROUP BY bin_idx ORDER BY bin_idx`).all(sci, minConf);
      const tempBins = [];
      for (let i = 0; i < 10; i++) tempBins.push({ idx: i, label: `${-15 + i * 5}…${-10 + i * 5}°C`, n: 0 });
      for (const t of temps) if (tempBins[t.bin_idx]) tempBins[t.bin_idx].n = t.n;
      // Quick stats
      const stats = db.prepare(`SELECT COUNT(*) AS total,
          ROUND(AVG(w.temp_c), 1) AS avg_temp,
          ROUND(MIN(w.temp_c), 1) AS min_temp,
          ROUND(MAX(w.temp_c), 1) AS max_temp,
          ROUND(AVG(w.wind_kmh), 1) AS avg_wind,
          ROUND(SUM(CASE WHEN w.precip_mm > 0 THEN 1 ELSE 0 END) * 100.0 / COUNT(*), 1) AS pct_with_precip
        ${SPECIES_WEATHER}
        WHERE d.Sci_Name = ? AND d.Confidence >= ? AND w.temp_c IS NOT NULL`)
        .get(sci, minConf);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ species: sciName, conditions: cond, temp_bins: tempBins, stats }));
    } catch(e) {
      console.error('[weather/species-profile]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'analytics_error', message: e.message }));
    }
    return true;
  }

  return false;
}

module.exports = { handle };
