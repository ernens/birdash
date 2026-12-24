/**
 * BIRDASH — Route smoke tests
 *
 * One GET per page-loadbearing endpoint, asserting the route is *registered*
 * and doesn't throw a 5xx on an empty database. Catches the regression we
 * hit twice:
 *   - "Route inconnue : GET /api/quality" (route file forgotten in
 *     server.js dispatcher)
 *   - hasUpdate=true on equal commits (handler returning a wrong shape)
 *
 * Doesn't validate response bodies — that's the job of feature tests in
 * server.test.js. The signal here is "the wiring still works" across all
 * the pages.
 *
 * Server boot is shared with server.test.js via spawn — node:test's test
 * runner runs files in separate processes, so they don't conflict.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startStation } = require('./helpers/station');

const PORT = 17475;  // distinct from server.test.js (17474) to avoid collision
let station = null;

before(async () => { station = await startStation(PORT); });
after(() => station && station.stop());

function get(reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: PORT, path: reqPath, method: 'GET' },
      (res) => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => resolve({ status: res.statusCode, data }));
      });
    req.on('error', reject);
    req.end();
  });
}

// Page-loadbearing GET endpoints. Each must be registered and not 5xx
// on an empty DB. Some endpoints might 401 (auth-protected) or 404
// (resource missing) — both are valid signals of "route exists".
//
// Anything returning 500 means the handler crashed on the empty fixture
// path — surfaces real wiring bugs.
const ENDPOINTS = [
  // Core / global
  '/api/health',
  '/api/changelog',
  '/api/settings',
  '/api/auth/status',
  '/api/hardware',
  '/api/network-info',
  '/api/system-health',
  '/api/services',
  '/api/analysis-status',
  '/api/engine-status',
  // Data (pages fetch detections via POST /api/query)
  '/api/flagged-detections?limit=5',
  '/api/rare-today',
  '/api/ebird-regional',
  '/api/comparison/weekly',
  '/api/seasons/report',
  '/api/purge/summary?status=rejected',
  '/api/purge/species',
  '/api/today',
  '/api/today/moments?sci=Turdus%20merula',
  '/api/today/usual',
  '/api/trends',
  '/api/phenology?sci=Turdus%20merula',
  '/api/migrations',
  '/api/migrations/news',
  '/api/compare?a=Turdus%20merula&b=Pica%20pica',
  '/api/compare/pairs',
  '/api/groups',
  '/api/groups/detail?by=guild&key=corvids',
  '/api/groups/clip?sci=Turdus%20merula',
  '/api/weather/effects',
  '/api/weather/search?temp_max=0',
  // Cockpit / quality
  '/api/quality',
  '/api/models/compare',
  '/api/biodiversity?lang=fr',
  '/api/quality/random-sample?n=3&days=7',
  // Audio
  '/api/audio-device',
  '/api/audio/config',
  '/api/audio/devices',
  '/api/audio/boost',
  // Favorites / purge
  '/api/favorites',
  '/api/favorites/stats',
  '/api/purge/stats',
  '/api/purge/list?limit=5',
  // Settings dependencies
  '/api/species-lists',
  '/api/birdweather/status',
  '/api/apprise',
  '/api/notifications/history?limit=5',
  '/api/backup-status',
  '/api/backup-history',
  '/api/backup-config',
  '/api/backup-schedule',
  '/api/backup-sizes',
  // Update / system
  '/api/update-status',
  '/api/bug-report/status',
  // Setup wizard
  '/api/setup/status',
  '/api/setup/hardware-profile',
];

describe('Route smoke — every page-essential GET responds without 5xx', () => {
  for (const ep of ENDPOINTS) {
    it(`GET ${ep}`, async () => {
      const res = await get(ep);
      // 5xx = the route exists but the handler crashed on empty fixture.
      // 404 with the server's "Route inconnue" body = route NOT registered
      // (the regression we want to catch).
      const isUnknownRoute = res.status === 404 && res.data.includes('Route inconnue');
      assert.ok(!isUnknownRoute, `route not registered: ${ep}`);
      assert.ok(res.status < 500, `5xx from ${ep}: ${res.status} ${res.data.slice(0, 200)}`);
    });
  }
});
