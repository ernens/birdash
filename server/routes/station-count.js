'use strict';
/**
 * GET /api/station-count — how many stations were counted, month by month
 * (server/lib/station-count.js), and when this one last was. The answer itself,
 * yes or no, is a setting: STATION_COUNT, in POST /api/settings.
 */
const count = require('../lib/station-count');

function handle(req, res, pathname) {
  if (req.method !== 'GET' || pathname !== '/api/station-count') return false;
  count.figures().then(months => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ months, last: count.readState().at || null }));
  });
  return true;
}

module.exports = { handle };
