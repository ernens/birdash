'use strict';
/**
 * audio/denoise — advanced cleaning of one detection clip, for listening.
 *
 *   GET /api/audio/denoise?file=<clip.mp3>&strength=0.75
 *     → audio/wav, the clip through noisereduce (engine/denoise_clip.py).
 *   GET /api/audio/denoise/available → { available }
 *
 * Nothing is written to disk: the cleaned clip goes straight to the browser.
 * One cleaning at a time and at low priority, so the detection engine keeps
 * its pace; a short queue, then 429. The last results are kept in memory.
 */
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { PROJECT_ROOT } = require('./_helpers');

const SCRIPT = path.join(PROJECT_ROOT, 'engine', 'denoise_clip.py');
const ENGINES = [path.join(PROJECT_ROOT, 'engine'), path.join(process.env.HOME || '', 'birdengine')];
const MAX_QUEUE = 3;
const CACHE_SIZE = 12;

function enginePython() {
  return ENGINES.map(d => path.join(d, 'venv', 'bin', 'python')).find(p => fs.existsSync(p)) || null;
}

/** Path of a clip from its name, inside songsDir, or null. */
function clipPath(songsDir, fileName) {
  if (!fileName || /[\/\\\0]/.test(fileName) || fileName.includes('..') || !/\.mp3$/i.test(fileName)) return null;
  const m = fileName.match(/^(.+?)-\d+-(\d{4}-\d{2}-\d{2})-/);
  if (!m) return null;
  const root = path.resolve(songsDir);
  const p = path.resolve(root, m[2], m[1], fileName);
  return p.startsWith(root + path.sep) ? p : null;
}

/** Strength from the query: 0.2 to 1 by 0.05, default 0.75; NaN if invalid. */
function strengthOf(v) {
  if (v == null || v === '') return 0.75;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0.2 || n > 1) return NaN;
  return Math.round(n * 20) / 20;
}

const cache = new Map();          // key → Buffer, oldest first
let running = 0;
const waiting = [];

function runOne(python, file, strength) {
  return new Promise((resolve, reject) => {
    execFile('nice', ['-n', '10', python, SCRIPT, file, String(strength)],
      { encoding: 'buffer', timeout: 30000, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => err
        ? reject(new Error(String(stderr || '').trim().split('\n').pop() || err.message))
        : resolve(stdout));
  });
}

async function cleaned(python, file, strength) {
  const key = file + '|' + strength;
  if (cache.has(key)) { const b = cache.get(key); cache.delete(key); cache.set(key, b); return b; }
  if (running && waiting.length >= MAX_QUEUE) throw Object.assign(new Error('busy'), { status: 429 });
  if (running) await new Promise(r => waiting.push(r));
  running++;
  try {
    const buf = await runOne(python, file, strength);
    cache.set(key, buf);
    while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    return buf;
  } finally {
    running--;
    const next = waiting.shift();
    if (next) next();
  }
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || (pathname !== '/api/audio/denoise' && pathname !== '/api/audio/denoise/available')) return false;
  const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const python = enginePython();
  const available = !!python && fs.existsSync(SCRIPT);
  if (pathname === '/api/audio/denoise/available') { json(200, { available }); return true; }

  const q = new URL(req.url, 'http://localhost').searchParams;
  const file = clipPath(ctx.SONGS_DIR, q.get('file'));
  const strength = strengthOf(q.get('strength'));
  if (!file) { json(400, { error: 'invalid file' }); return true; }
  if (Number.isNaN(strength)) { json(400, { error: 'invalid strength' }); return true; }
  if (!available) { json(503, { error: 'unavailable' }); return true; }
  (async () => {
    try {
      await fs.promises.access(file, fs.constants.R_OK);
    } catch { json(404, { error: 'not found' }); return; }
    try {
      const wav = await cleaned(python, file, strength);
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'private, max-age=3600' });
      res.end(wav);
    } catch (e) {
      json(e.status || 500, { error: e.status ? e.message : 'cleaning failed' });
      if (!e.status) console.warn('[denoise]', e.message);
    }
  })();
  return true;
}

module.exports = { handle, clipPath, strengthOf, enginePython };
