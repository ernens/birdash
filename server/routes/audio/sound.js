'use strict';
/**
 * audio/sound — what Settings → Audio reads and saves.
 *
 *   GET  /api/audio/devices     — microphones plugged in, the one in use marked
 *   POST /api/audio/microphone  — { id } switch to another one, restart the recorder
 *   GET  /api/audio/boost       — volume of the microphone
 *   POST /api/audio/boost       — { db }
 *   GET  /api/audio/config      — microphone and sound cleaning
 *   POST /api/audio/config      — sound cleaning only; the engine reads it for each recording
 *   POST /api/audio/filter-preview — the latest recording before and after cleaning
 */
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { execFile } = require('child_process');
const safeConfig = require('../../lib/safe-config');
const { readJsonFile } = require('../../lib/config');
const mic = require('../../lib/microphone');
const { AUDIO_CONFIG_PATH, PROJECT_ROOT } = require('./_helpers');

// The engine runs from one or the other, depending on the installation.
const ENGINES = [path.join(PROJECT_ROOT, 'engine'), path.join(process.env.HOME || '', 'birdengine')];

const bool = v => typeof v === 'boolean';
const between = (lo, hi) => v => Number.isFinite(v) && v >= lo && v <= hi;
// What can be saved here, and the values the engine can work with.
const CLEANING = {
  highpass_enabled: bool, highpass_cutoff_hz: between(20, 2000),
  lowpass_enabled: bool, lowpass_cutoff_hz: between(3000, 20000),
  denoise_enabled: bool, denoise_strength: between(0, 1),
  rms_normalize: bool, rms_target: between(0.005, 0.5),
};

/** Keep the known settings; throws on a value the engine cannot use. */
function cleaningOf(body) {
  const out = {};
  for (const [key, valid] of Object.entries(CLEANING)) {
    if (!Object.hasOwn(body || {}, key)) continue;
    if (!valid(body[key])) throw Object.assign(new Error(`Invalid value for ${key}`), { status: 400 });
    out[key] = body[key];
  }
  if (!Object.keys(out).length) throw Object.assign(new Error('No valid config keys provided'), { status: 400 });
  return out;
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 65536) throw Object.assign(new Error('Body too large'), { status: 413 }); }
  try { return JSON.parse(raw || '{}'); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

/** Latest finished recording, on disk for about two hours. */
async function latestRecording() {
  const files = [];
  for (const engine of ENGINES) {
    const dir = path.join(engine, 'audio', 'processed');
    for (const f of await fsp.readdir(dir).catch(() => [])) if (f.endsWith('.wav')) files.push(path.join(dir, f));
  }
  if (!files.length) throw Object.assign(new Error('no_recording'), { status: 404 });
  return files.sort((a, b) => path.basename(a).localeCompare(path.basename(b))).pop();   // named after their date
}

let previewing = false;
async function preview(body) {
  if (previewing) throw Object.assign(new Error('busy'), { status: 409 });
  previewing = true;
  try {
    const settings = cleaningOf(body);
    const wav = await latestRecording();
    const python = ENGINES.map(d => path.join(d, 'venv', 'bin', 'python')).find(p => fs.existsSync(p)) || 'python3';
    const out = await new Promise((resolve, reject) => {
      execFile(python, [path.join(PROJECT_ROOT, 'engine', 'filter_preview.py'), wav, JSON.stringify(settings)],
        { timeout: 90000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => err ? reject(new Error(stderr.trim().split('\n').pop() || err.message)) : resolve(stdout));
    });
    // 2026-12-20-birdnet-17:49:19.wav
    return { ...JSON.parse(out), time: (path.basename(wav).match(/(\d{2}:\d{2}):\d{2}/) || [])[1] || '' };
  } finally { previewing = false; }
}

const ROUTES = {
  'GET /api/audio/devices': async () => ({ devices: await mic.listMicrophones() }),
  'POST /api/audio/microphone': async body => ({ ok: true, ...(await mic.useMicrophone(body.id)) }),
  'GET /api/audio/boost': () => mic.readVolume(),
  'POST /api/audio/boost': async body => {
    if (!Number.isFinite(body.db)) throw Object.assign(new Error('db must be a number'), { status: 400 });
    return { ok: true, ...(await mic.setVolume(body.db)) };
  },
  'GET /api/audio/config': () => readJsonFile(AUDIO_CONFIG_PATH) || {},
  'POST /api/audio/config': async body => {
    const updates = cleaningOf(body);
    return { ok: true, config: await safeConfig.updateConfig(AUDIO_CONFIG_PATH, c => Object.assign(c, updates), null, { label: 'POST /api/audio/config', defaultValue: {} }) };
  },
  'POST /api/audio/filter-preview': preview,
};

function handle(req, res, pathname, ctx) {
  const route = ROUTES[`${req.method} ${pathname}`];
  if (!route) return false;
  if (req.method === 'POST' && !ctx.requireAuth(req, res)) return true;
  const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  (async () => {
    try { send(200, await route(req.method === 'POST' ? await readBody(req) : null)); } catch (e) {
      send(e.status || 500, { error: e.message, ...(e.code ? { code: e.code } : {}) });
    }
  })();
  return true;
}

module.exports = { handle };
