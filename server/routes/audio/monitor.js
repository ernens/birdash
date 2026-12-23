'use strict';
/**
 * audio/monitor — GET /api/audio/monitor: live level of the microphone, as
 * server-sent events (server/lib/mic-level.js). An event named `down` comes
 * last when the microphone cannot be read.
 */
const { openStream } = require('../../lib/event-stream');
const mic = require('../../lib/mic-level');

function handle(req, res, pathname) {
  if (req.method !== 'GET' || pathname !== '/api/audio/monitor') return false;
  openStream(res);
  res.write(':\n\n');
  const leave = mic.subscribe({
    data: e => res.write(`data: ${JSON.stringify(e)}\n\n`),
    down: () => { res.write('event: down\ndata: {}\n\n'); res.end(); },
  });
  req.on('close', leave);
  return true;
}

module.exports = { handle };
