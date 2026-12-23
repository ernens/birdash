'use strict';
/**
 * Live level of the microphone: one `arecord` for every open page.
 *
 * Every 500 ms: RMS and peak in dBFS of each channel, and the RMS of the ten
 * 50 ms slices of the first one, for a level that moves smoothly. It starts
 * with the first page and stops 3 s after the last one. When the microphone
 * cannot be opened, or goes away, the pages are told ('down').
 */
const { spawn } = require('child_process');
const { readJsonFile } = require('./config');
const { AUDIO_CONFIG_PATH } = require('./microphone');

const RATE = 48000, SLICES = 10, STEP = 0.05, FLOOR = -60;
const GRACE_MS = 3000;
const listeners = new Set();   // { data(event), down() }
let proc = null, open = '', idle = null;

const db = (sum, n) => (sum > 0 ? Math.max(FLOOR, Math.round(100 * Math.log10(sum / n)) / 10) : FLOOR);

/** One 500 ms block of interleaved 16-bit samples -> what the pages receive. */
function measure(block, channels) {
  const slice = Math.round(RATE * STEP), frames = Math.floor(block.length / 2 / channels);
  const sum = [0, 0], peak = [0, 0], lv = [];
  let part = 0;
  for (let f = 0; f < frames; f++) {
    for (let ch = 0; ch < channels && ch < 2; ch++) {
      const s = block.readInt16LE((f * channels + ch) * 2) / 32768, a = Math.abs(s);
      sum[ch] += s * s; if (a > peak[ch]) peak[ch] = a;
      if (ch === 0) part += s * s;
    }
    if ((f + 1) % slice === 0) { lv.push(db(part, slice)); part = 0; }
  }
  const top = p => (p > 0 ? Math.round(200 * Math.log10(p)) / 10 : FLOOR);
  return {
    ch0_rms_db: db(sum[0], frames), ch1_rms_db: channels > 1 ? db(sum[1], frames) : FLOOR, ch0_peak_db: top(peak[0]),
    clipping_ch0: peak[0] > 0.99, clipping_ch1: peak[1] > 0.99, lv, timestamp: Date.now(),
  };
}

function start(device, channels) {
  open = device + '|' + channels;
  const p = proc = spawn('arecord', ['-D', device, '-f', 'S16_LE', '-r', String(RATE), '-c', String(channels), '-t', 'raw'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const size = RATE * channels * 2 * STEP * SLICES;
  let buffer = Buffer.alloc(0);
  p.stdout.on('data', d => {
    buffer = Buffer.concat([buffer, d]);
    while (buffer.length >= size) {
      const e = measure(buffer.subarray(0, size), channels); buffer = buffer.subarray(size);
      if (p === proc) for (const l of listeners) l.data(e);
    }
  });
  // A failed start would otherwise be an unhandled 'error' that stops the server.
  const gone = () => { if (p !== proc) return; proc = null; for (const l of [...listeners]) l.down(); listeners.clear(); };
  p.on('error', gone); p.on('close', gone);
}
function stop() { clearTimeout(idle); idle = null; const p = proc; proc = null; if (p) p.kill(); }

/** Returns how to leave. */
function subscribe(listener) {
  clearTimeout(idle); idle = null;
  const c = readJsonFile(AUDIO_CONFIG_PATH) || {}, device = c.device_id || 'default', channels = c.input_channels || 2;
  listeners.add(listener);
  // Another microphone was chosen meanwhile: everybody moves to it.
  if (!proc || open !== device + '|' + channels) { stop(); start(device, channels); }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && proc && !idle) { idle = setTimeout(() => { idle = null; if (!listeners.size) stop(); }, GRACE_MS); idle.unref(); }
  };
}

module.exports = { subscribe, measure, stop };
