'use strict';
/** GET /api/tasks → { running: [{ kind, startedAt, percent, step?, done?, total? }], ended: [{ kind, outcome, quiet, at }] } */
const fs = require('fs');
const path = require('path');
const tasks = require('../lib/tasks');
const backup = require('./backup');
const display = require('./tft-display');

const PROGRESS = path.join(__dirname, '..', '..', 'config', 'update-progress.json');
const UPDATE_LOST_MS = 10 * 60 * 1000;   // as in updates.js

tasks.watch('backup', () => {
  const s = backup.readStatus();
  if (s.state === 'idle') return null;
  // "nas" and the like: a script of the user's own, which has no known steps.
  const step = ['init', 'connect', 'db', 'config', 'audio', 'images'].includes(s.step) ? s.step : undefined;
  return { state: { running: 'running', completed: s.partial ? 'partial' : 'ok', stopped: 'stopped' }[s.state] || 'failed', step, percent: s.percent > 0 ? s.percent : null, startedAt: s.startedAt, at: s.updatedAt };
});
tasks.watch('update', () => {
  const s = JSON.parse(fs.readFileSync(PROGRESS, 'utf8')), lost = Date.now() - Date.parse(s.updatedAt) > UPDATE_LOST_MS;
  if (s.state === 'done' && s.step === 'up-to-date') return null;
  if (s.state === 'running' && lost) return { state: 'failed', at: new Date(Date.parse(s.updatedAt) + UPDATE_LOST_MS).toISOString() };
  return { state: { done: 'ok', failed: 'failed' }[s.state] || 'running', at: s.updatedAt };
});
tasks.watch('display', () => {
  const s = display.installState();
  return s && { state: { running: 'running', done: 'ok', reboot: 'ok' }[s.state] || 'failed', startedAt: s.startedAt, at: s.endedAt || s.startedAt };
});

tasks.watch('places', () => require('../lib/places').task());

function handle(req, res, pathname) {
  if (req.method !== 'GET' || pathname !== '/api/tasks') return false;
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(tasks.list()));
  return true;
}

module.exports = { handle };
