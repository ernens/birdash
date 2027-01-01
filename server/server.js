#!/usr/bin/env node
/**
 * BIRDASH — Backend API
 * Expose birds.db (SQLite) via HTTP POST /api/query
 * Port 7474 — proxifié par Caddy sous /birds/api/
 */

// A database that does not open: a small server says so and helps (lib/rescue.js).
const _trouble = require('./lib/rescue').look();
if (_trouble) { require('./lib/rescue').serve(_trouble, process.env.BIRDASH_PORT || 7474); return; }

const http = require('http');
const fs   = require('fs');

// ── Modules ──────────────────────────────────────────────────────────────────
const { BIRDNET_CONF, BIRDNET_DIR, ALLOWED_SERVICES, SETTINGS_VALIDATORS,
        parseBirdnetConf, writeBirdnetConf, execCmd } = require('./lib/config');
const { db, dbWrite, birdashDb, taxonomyDb, SONGS_DIR,
        EBIRD_API_KEY, BW_STATION_ID,
        aggregates, refreshRejected, refreshTaxonomy, closeAll: closeAllDbs } = require('./lib/db');
const _alerts        = require('./lib/alerts');
const _backupRoutes  = require('./routes/backup');
const _timelineRoutes = require('./routes/timeline');
const _calendarRoutes = require('./routes/calendar');
const _systemRoutes  = require('./routes/system');
const { logSafe }   = require('./lib/log-safe');
const _homeRoutes   = require('./routes/home');
const _countRoutes  = require('./routes/station-count');
const _stationCount = require('./lib/station-count');
const _migrationRoutes = require('./routes/migrations');
const _dataRoutes    = require('./routes/data');
const _detectionRoutes = require('./routes/detections');
const _detectionListRoutes = require('./routes/detections-list');
const _audioRoutes   = require('./routes/audio');
const _notificationRoutes = require('./routes/notifications');
const _photoRoutes   = require('./routes/photos');
const _externalRoutes = require('./routes/external');
const _purgeRoutes   = require('./routes/purge');
const _qualityRoutes = require('./routes/quality');
const _listeningRoutes = require('./routes/listening');
const _shareRoutes = require('./routes/share');
const _reportRoutes = require('./routes/report');
const _placesRoutes = require('./routes/places');
const _curiositiesRoutes = require('./routes/curiosities');
const _trialRoutes = require('./routes/trial');
const _modelsCompareRoutes = require('./routes/models-compare');
const _biodiversityRoutes = require('./routes/biodiversity');
const _refinementRoutes = require('./routes/refinement');
const _referenceRoutes = require('./routes/reference');
const _tasksRoutes  = require('./routes/tasks');
const _settingsRoutes = require('./routes/settings');
const _comparisonRoutes = require('./routes/comparison');
const _todayRoutes = require('./routes/today');
const _liveRoutes = require('./routes/live');
const _trendsRoutes = require('./routes/trends');
const _compareRoutes = require('./routes/compare');
const _groupsRoutes = require('./routes/groups');
const _weatherEffectsRoutes = require('./routes/weather-effects');
const _updateRoutes  = require('./routes/updates');
const _changelogRoutes = require('./routes/changelog');
const _bugReportRoutes = require('./routes/bug-report');
const _powerRoutes   = require('./routes/power');
const _tftDisplayRoutes = require('./routes/tft-display');
const _notifWatcher = require('./lib/notification-watcher');
const _weatherWatcher = require('./lib/weather-watcher');
const _weatherPrefetch = require('./lib/weather-prefetch');
const _photoPrefetch   = require('./lib/photo-prefetch');
const _weeklyDigest = require('./lib/weekly-digest');
const _cleanup = require('./lib/cleanup');
const _storageRoutes = require('./routes/storage');
const _databaseRoutes = require('./routes/database');
const _mqttPublisher = require('./lib/mqtt-publisher');
const _metrics = require('./lib/metrics');
const _metricsRoutes = require('./routes/metrics');
const _auth = require('./lib/auth');
const _authRoutes = require('./routes/auth');
const _rangeFilterRoutes = require('./routes/range-filter');
const _soundLevelRoutes = require('./routes/sound-level');
const _setupRoutes = require('./routes/setup');
const _detectionProfilesRoutes = require('./routes/detection-profiles');
const _securityRoutes = require('./routes/security');

const JSON_CT = { 'Content-Type': 'application/json' };

// ── Response helpers (reduce boilerplate in route handlers) ──────────────
function jsonOk(res, data) { res.writeHead(200, JSON_CT); res.end(JSON.stringify(data)); }
function jsonErr(res, code, msg) { res.writeHead(code, JSON_CT); res.end(JSON.stringify({ error: msg })); }
const PORT    = process.env.BIRDASH_PORT || 7474;

// ── Security ─────────────────────────────────────────────────────────────────
const API_TOKEN = process.env.BIRDASH_API_TOKEN || '';
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net",
  "img-src 'self' blob: data: https://upload.wikimedia.org https://live.staticflickr.com https://images.unsplash.com https://inaturalist-open-data.s3.amazonaws.com",
  "connect-src 'self'",
  "frame-ancestors 'self'",
].join('; ');

// ── SQL validation ───────────────────────────────────────────────────────────
const ALLOWED_START   = /^\s*(SELECT|PRAGMA|WITH)\s/i;
const FORBIDDEN       = /(DROP|DELETE|INSERT|UPDATE|CREATE|ALTER|ATTACH|DETACH|REINDEX|VACUUM)\s/i;
const FORBIDDEN_CHARS = /;/;
// PRAGMA only to read a table's description: the others change settings of
// the read connection that every page shares (busy_timeout = 0, …).
const READ_PRAGMA     = /^\s*PRAGMA\s+(?:\w+\.)?(table_info|table_xinfo|table_list|index_list|index_info|index_xinfo|foreign_key_list)\s*(?:\(\s*(?:"[^"]*"|'[^']*'|\w+)\s*\))?\s*$/i;

function validateQuery(sql) {
  if (!sql || typeof sql !== 'string') return false;
  if (sql.length > 4000)               return false;
  // Runs on the main thread and cannot be interrupted: one recursive query is
  // enough to freeze the whole dashboard. No page uses them.
  if (/\bRECURSIVE\b|\b(zeroblob|randomblob)\s*\(/i.test(sql)) return false;
  if (!ALLOWED_START.test(sql))        return false;
  const stripped = sql.replace(/'[^']*'/g, '').replace(/"[^"]*"/g, '');
  if (FORBIDDEN.test(stripped))        return false;
  if (FORBIDDEN_CHARS.test(stripped))  return false;
  if (/^\s*PRAGMA\s/i.test(sql) && !READ_PRAGMA.test(sql)) return false;
  return true;
}

// ── CORS ─────────────────────────────────────────────────────────────────────
const ALLOWED_ORIGINS = (process.env.BIRDASH_CORS_ORIGINS || '').split(',').filter(Boolean);

function getCorsOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  if (ALLOWED_ORIGINS.length === 0) {
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
    return null;
  }
  if (ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes('*')) return origin;
  return null;
}

// ── Rate limiter ─────────────────────────────────────────────────────────────
const _rateBuckets = new Map();
const RATE_WINDOW  = 60 * 1000;
const RATE_MAX     = 1200; // the Settings page alone makes ~70 calls
const RATE_MAX_WRITE = 300;
const _rateBucketCleanup = setInterval(() => {
  const now = Date.now();
  for (const [ip, b] of _rateBuckets) {
    if (now - b.ts > RATE_WINDOW * 2) _rateBuckets.delete(ip);
  }
}, 5 * 60 * 1000);

function rateLimit(req) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  let bucket = _rateBuckets.get(ip);
  if (!bucket || now - bucket.ts > RATE_WINDOW) {
    bucket = { count: 0, writes: 0, ts: now };
    _rateBuckets.set(ip, bucket);
  }
  bucket.count++;
  // PUT: the files of a recorder, a thousand in a row (routes/places.js).
  const isWrite = !['GET', 'PUT'].includes(req.method) && !req.url.startsWith('/api/query');
  if (isWrite) bucket.writes++;
  return bucket.count > RATE_MAX || bucket.writes > RATE_MAX_WRITE;
}

// ── Auth ─────────────────────────────────────────────────────────────────────
function requireAuth(req, res) {
  if (!API_TOKEN || req.user) return true; // req.user: signed in, set by the gate
  const auth = req.headers['authorization'] || '';
  if (auth === `Bearer ${API_TOKEN}`) return true;
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Unauthorized — set Authorization: Bearer <token> header' }));
  return false;
}
if (!API_TOKEN) console.warn('[BIRDASH] WARNING: No BIRDASH_API_TOKEN set — write endpoints are unprotected. Set Environment=BIRDASH_API_TOKEN=... in birdash.service for production.');

// ── JSON file helpers ────────────────────────────────────────────────────────
const safeConfig = require('./lib/safe-config');
const { readJsonFile } = require('./lib/config');
// Legacy synchronous helper kept only for code paths that can't yet be made
// async (e.g. periodic background tasks). All new writes — and any
// read-modify-write cycle from a route handler — MUST go through
// safeConfig.updateConfig / writeRaw so the per-file mutex is honoured.
function writeJsonFileAtomic(p, data) {
  const tmp = p + '.' + process.pid + '.' + Date.now() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

// ── Start subsystems ─────────────────────────────────────────────────────────
_alerts.startAlerts({ db, songsDir: SONGS_DIR });
// Rows can be purged or restored behind a validation; cheap, so just redo it.
setInterval(refreshRejected, 10 * 60 * 1000);
setTimeout(() => refreshTaxonomy().catch(e => console.error('[BIRDASH] Taxonomy refresh error:', e.message)), 3000);
// eBird regional frequency — determines "is this species rare?" from actual
// ornithological data instead of the naive "≤3 local observations" heuristic
// that flagged Blackbirds as rare on every fresh install.
const ebirdFreq = require('./lib/ebird-frequency');
// Prefer birdnet.conf (UI-editable) over env/local for the API key so changes
// in Settings propagate without a service restart.
async function _resolveEbirdKey() {
  try {
    const conf = await parseBirdnetConf();
    return (conf.EBIRD_API_KEY || '').trim() || EBIRD_API_KEY || '';
  } catch { return EBIRD_API_KEY || ''; }
}
async function _reloadEbirdFreq({ force = false } = {}) {
  const conf = await parseBirdnetConf();
  const lat = parseFloat(conf.LATITUDE || '0');
  const lon = parseFloat(conf.LONGITUDE || '0');
  const apiKey = (conf.EBIRD_API_KEY || '').trim() || EBIRD_API_KEY || '';
  return force
    ? ebirdFreq.refresh(lat, lon, apiKey)
    : ebirdFreq.loadFrequency(lat, lon, apiKey);
}
setTimeout(() => {
  _reloadEbirdFreq().catch(e => console.warn('[BIRDASH] eBird frequency init:', e.message));
}, 4000);
// Daily refresh — the regional species list shifts with seasons (migrants).
setInterval(() => {
  _reloadEbirdFreq({ force: true }).catch(e => console.warn('[BIRDASH] eBird daily refresh:', e.message));
}, 24 * 3600 * 1000);

// Daily trash retention sweep — hard-purges detections_trashed entries older
// than BIRDASH_TRASH_RETENTION_DAYS (default 90). First run delayed 1 min so
// it doesn't compete with startup aggregate rebuild.
setTimeout(() => {
  _purgeRoutes.runRetention(_routeCtx)
    .then(r => { if (r.purged) console.log(`[BIRDASH] trash retention: ${r.purged} expired rows / ${r.removed} files`); })
    .catch(e => console.warn('[BIRDASH] trash retention:', e.message));
}, 60 * 1000);
setInterval(() => {
  _purgeRoutes.runRetention(_routeCtx)
    .catch(e => console.warn('[BIRDASH] trash retention:', e.message));
}, 24 * 3600 * 1000);
// Pre-aggregated stats: smart rebuild on startup.
// Full rebuild takes ~14s on 1M+ rows and BLOCKS the event loop (better-sqlite3
// is synchronous), causing 502s for every request during that window. So we
// only do a full rebuild when the aggregates are empty or stale (migration,
// first boot). Otherwise we just refresh today's data (~200ms) and start the
// 5-min periodic timer. The sentinel file .rebuild-aggregates forces a full
// rebuild (created by migration 004).
setTimeout(() => {
  try {
    const fs = require('fs');
    const sentinelPath = require('path').join(__dirname, '..', 'config', '.rebuild-aggregates');
    const hasSentinel = fs.existsSync(sentinelPath);
    const aggCount = dbWrite.prepare('SELECT COUNT(*) as n FROM daily_stats').get().n;

    if (aggCount === 0 || hasSentinel) {
      console.log(`[BIRDASH] Full aggregate rebuild needed (rows=${aggCount}, sentinel=${hasSentinel})`);
      aggregates.rebuildAll(dbWrite);
      try { fs.unlinkSync(sentinelPath); } catch {}
    } else {
      aggregates.fillSpeciesIfNeeded(dbWrite);
      // Just refresh the last days — fast, no event-loop block
      aggregates.refreshRecent(dbWrite);
      aggregates.dropOrphanSpecies(dbWrite);
      console.log('[BIRDASH] Aggregates: recent days only (full rebuild skipped, ' + aggCount + ' rows already present)');
    }
  } catch(e) { console.error('[BIRDASH] Aggregate error:', e.message); }
  aggregates.startPeriodicRefresh(dbWrite);
}, 2000);
// Notification watcher: polls detections, sends via Apprise
_notifWatcher.start(db, parseBirdnetConf, ebirdFreq);
// Weather watcher: hourly Open-Meteo snapshots so detections can show
// the weather context they were recorded in. `db` (detections) is passed
// so the archive backfill knows how far back to go.
_weatherWatcher.start(birdashDb, parseBirdnetConf, db);
// Daily-aggregate prefetch for /api/weather (Open-Meteo proxy).
// Keeps a 30-day window on disk so the route never blocks on the
// external API at request time. Refresh tick: 30 min.
_weatherPrefetch.start(parseBirdnetConf);
// Photo prefetch: caches each species' photo right after its first
// detection (5-min tick, backfill once at start), so pages never wait
// on iNaturalist/Wikipedia.
_photoPrefetch.start(db);
// The clips of the day are measured for the sound of the home page.
_homeRoutes.start({ db, SONGS_DIR });
// Once a month, only for a station that agreed: a download that counts it.
_stationCount.start(parseBirdnetConf);
// The migration calendar of the region: made once a year, from public reports.
_migrationRoutes.start({ parseBirdnetConf });
// Weekly digest: every Monday 08:00 local (opt-in via NOTIFY_DIGEST_ENABLED)
_weeklyDigest.startWeeklyDigestCron(db, parseBirdnetConf);
// Nightly: deletes old recordings, only where AUDIO_CLEANUP asks for it.
_cleanup.start({ db, dbWrite, birdashDb, parseBirdnetConf, SONGS_DIR });
_backupRoutes.start();
// MQTT publisher: opt-in (MQTT_ENABLED=1), publishes detections to a broker
_mqttPublisher.start(db, parseBirdnetConf);
// How the detections are made: version, models, microphone, filters, dated.
require('./lib/method').start(birdashDb, parseBirdnetConf);
// Prometheus metrics: lazily refreshed on each scrape of /metrics
_metrics.init({ db, execCmd, parseBirdnetConf });
// Auth: cookie sessions, opt-in (AUTH_MODE in birdnet.conf). Init is
// async (eager AUTH_SECRET generation) — until it resolves, gate falls
// back to mode='off', which matches pre-feature behaviour. Safe.
_auth.init({ parseBirdnetConf, writeBirdnetConf })
  .then(() => console.log(`[auth] mode=${_auth.getConfig().mode}`))
  .catch(e => console.error('[auth] init failed:', e.message));

// ── Route context ────────────────────────────────────────────────────────────
const _routeCtx = {
  requireAuth, execCmd, readJsonFile, writeJsonFileAtomic, JSON_CT, jsonOk, jsonErr,
  safeConfig, ebirdFreq, reloadEbirdFreq: _reloadEbirdFreq,
  db, dbWrite, birdashDb, taxonomyDb, parseBirdnetConf, SONGS_DIR, refreshRejected,
  ALLOWED_SERVICES, BIRDNET_DIR, validateQuery,
  photoCacheKey: _photoRoutes.photoCacheKey, PHOTO_CACHE_DIR: _photoRoutes.PHOTO_CACHE_DIR,
  writeBirdnetConf, SETTINGS_VALIDATORS, BIRDNET_CONF,
  EBIRD_API_KEY, BW_STATION_ID,
};
// At night, the place of the call in the clips that wait to be checked.
require('./lib/locate-ahead').start(_routeCtx, async () => (await require('./routes/detections').toReview(_routeCtx, '2000-01-01', require('./lib/local-date').localDateStr())).open);

// The cards of recorders left elsewhere: those that end, those put back.
require('./lib/places').start();

// The night songs of a day bird that one detector alone names.
require('./lib/set-aside').start(_routeCtx);

// ── HTTP server ──────────────────────────────────────────────────────────────
const MAX_BODY_SIZE = 1024 * 1024;

function answer(req, res) {
  if (req.method === 'POST') {
    let bodySize = 0;
    let bodyLimited = false;
    req.on('data', (chunk) => {
      bodySize += chunk.length;
      if (bodySize > MAX_BODY_SIZE && !bodyLimited) {
        bodyLimited = true;
        req.removeAllListeners('data');
        req._aborted = true;
        if (!res.headersSent) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Request body too large' }));
        }
      }
    });
    req._bodyLimited = () => bodyLimited;
  }

  // Security headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // CORS
  const allowedOrigin = getCorsOrigin(req);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (_auth.isCrossSiteWrite(req, allowedOrigin)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Cross-site request refused', code: 'CROSS_SITE' }));
    return;
  }
  if (rateLimit(req)) {
    res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
    res.end(JSON.stringify({ error: 'Too many requests' }));
    return;
  }
  if (req._aborted) return;

  const pathname = req.url.split('?')[0].replace(/\/$/, '') || '/';
  if (!pathname.startsWith('/api/')) res.setHeader('Content-Security-Policy', CSP);
  // Asked every few seconds by every open page: not worth a line in the journal.
  if (pathname !== '/api/tasks') console.log(`[BIRDASH] ${req.method} ${logSafe(req.url)} → pathname: ${logSafe(pathname)}`);

  // Slow-route log — mirror of the slow-query log added in 1.54. Whole-
  // endpoint wall time, captured by wrapping res.end. Catches latency
  // that doesn't come from SQL (fs walks, external API cascades, large
  // JSON serialization, etc.). 1 s threshold to keep the signal-to-
  // noise high; tweak in code if needed.
  const _routeT0 = Date.now();
  const _origEnd = res.end.bind(res);
  res.end = function (...args) {
    const _dt = Date.now() - _routeT0;
    // An open stream is not a slow answer.
    if (_dt > 1000 && !/event-stream/.test(res.getHeader('Content-Type') || '')) {
      console.warn(`[slow-route ${_dt}ms] ${req.method} ${pathname}`);
    }
    return _origEnd(...args);
  };

  // ── Auth gate (synchronous, attaches req.user) ─────────────────────────
  // Returns false + responds 401 if the route requires auth and the
  // caller isn't authenticated. Sync to avoid losing POST body chunks
  // between the body-size listener and the route handler's own listener.
  if (!_auth.gate(req, res, pathname)) return;

  // ── Route delegations ──────────────────────────────────────────────────
  if (_authRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_photoRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_audioRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_notificationRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_backupRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_timelineRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_calendarRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_systemRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_homeRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_countRoutes.handle(req, res, pathname)) return;
  if (_migrationRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_dataRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_detectionRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_detectionListRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_weatherEffectsRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_externalRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_purgeRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_qualityRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_listeningRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_shareRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_reportRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_placesRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_curiositiesRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_trialRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_modelsCompareRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_biodiversityRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_refinementRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_referenceRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_tasksRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_storageRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_databaseRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_settingsRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_comparisonRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_todayRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_liveRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_trendsRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_compareRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_groupsRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_updateRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_changelogRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_bugReportRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_powerRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_tftDisplayRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_metricsRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_rangeFilterRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_soundLevelRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_setupRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_detectionProfilesRoutes.handle(req, res, pathname, _routeCtx)) return;
  if (_securityRoutes.handle(req, res, pathname, _routeCtx)) return;

  console.warn(`[BIRDASH] 404 — route inconnue : ${req.method} ${pathname}`);
  if (res.headersSent) return;
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: `Route inconnue : ${req.method} ${pathname}` }));
}

// A request that a route cannot read is refused: it must not stop the server,
// which would take the live pages and the running tasks with it.
const server = http.createServer((req, res) => {
  try { answer(req, res); } catch (e) {
    console.error('[BIRDASH] request refused:', logSafe(e.message));
    if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'bad_request' }));
  }
});

// Caddy keeps idle connections to the dashboard open for 2 minutes and
// reuses them; Node closed them after 5 s. A request sent on a connection
// at the moment Node closes it is lost: Caddy answers 502 ("connection reset
// by peer"; 8 times in a week on the station, more often when a slow query
// held the server). Node now keeps them longer than Caddy does, so it is
// always Caddy that closes an idle connection, never in the middle of a request.
server.keepAliveTimeout = 125 * 1000;
server.headersTimeout = 126 * 1000;
// A file of several gigabytes from the card of a recorder takes longer than the
// five minutes Node gives a request. Caddy stands in front, and nobody else gets here.
server.requestTimeout = 0;

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[BIRDASH] API démarrée sur http://127.0.0.1:${PORT}`);

  // Prewarm the heavy result caches so users don't eat the cold-cache
  // cost on first navigation after a restart. better-sqlite3's page
  // cache, the per-route resultCache, and the timeline 60 s cache all
  // get populated by these self-requests; the user-facing first hit
  // then returns from cache in ~2 ms instead of ~15-20 s.
  setTimeout(() => {
    const http = require('http');
    const { localDateStr } = require('./lib/local-date');
    const today = localDateStr();
    const targets = [
      '/api/home',
      `/api/timeline?date=${today}&minConf=${require('./lib/config').displayConfidence()}&maxEvents=8`,
      `/api/rare-today?date=${today}`,
      `/api/calendar/month?from=${today.slice(0,8)}01&to=${today}&conf=${require('./lib/config').displayConfidence()}`,
    ];
    for (const path of targets) {
      const req = http.get({ hostname: '127.0.0.1', port: PORT, path }, (r) => { r.resume(); });
      req.on('error', () => { /* prewarm best-effort */ });
    }
    console.log('[BIRDASH] cache prewarm fired');
  }, 5000);
  // What takes one to three seconds to read, ahead of need and in small steps;
  // then four times a day, for the days read long ago and the pairs of the day.
  const warm = async () => {
    for (const r of [_trendsRoutes, _biodiversityRoutes, _weatherEffectsRoutes, { warm: _compareRoutes.pairs }, _migrationRoutes]) {
      try { await r.warm(db); } catch (e) { console.warn('[BIRDASH] prewarm:', e.message); }
    }
  };
  setTimeout(warm, 20 * 1000).unref();
  setInterval(warm, 6 * 60 * 60 * 1000).unref();
});

// ── Graceful shutdown ────────────────────────────────────────────────────────
function gracefulShutdown() {
  _alerts.stopAlerts();
  if (_rateBucketCleanup) clearInterval(_rateBucketCleanup);
  _backupRoutes.shutdown();
  _homeRoutes.stop();
  _stationCount.stop();
  _migrationRoutes.stop();
  _notifWatcher.stop();
  _weatherWatcher.stop();
  _weatherPrefetch.stop();
  _photoPrefetch.stop();
  _mqttPublisher.stop();
  require('./lib/places').stop();
  closeAllDbs();
  process.exit(0);
}
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT',  gracefulShutdown);
