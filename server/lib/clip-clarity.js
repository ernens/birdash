'use strict';
/**
 * How far a clip rises above its own background noise, in decibels.
 * `node clip-clarity.js file...` -> one JSON line per file: { file, db } (db
 * null when it cannot be read). In its own process: decoding and transforming
 * a clip takes a few tenths of a second on a Pi.
 *
 * The level of each frequency, over its median along the clip, between 600 Hz
 * and 10 kHz; the mean of the strongest thousandth. Of a long clip, only what
 * the detector listened to and 1.5 s on each side, as in a short one: another
 * bird may sing louder further on.
 */
const fs = require('fs');
const { spawnSync } = require('child_process');

const SR = 22050, N = 1024, HOP = 512, LOW = Math.ceil(600 / SR * N), HIGH = Math.floor(10000 / SR * N);
const HANN = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), SIN = COS.map((_, i) => -Math.sin(2 * Math.PI * i / N));
const REV = Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 0; b < 10; b++) r |= (i >> b & 1) << (9 - b); return r; });

function fft(re, im) {
  for (let i = 0; i < N; i++) if (REV[i] > i) { [re[i], re[REV[i]]] = [re[REV[i]], re[i]]; [im[i], im[REV[i]]] = [im[REV[i]], im[i]]; }
  for (let size = 2; size <= N; size *= 2) {
    const half = size / 2, step = N / size;
    for (let s = 0; s < N; s += size) for (let k = 0; k < half; k++) {
      const a = s + k, b = a + half, c = COS[k * step], d = SIN[k * step], x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c;
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
  }
}

/** pcm: Float32Array at SR -> dB, or null when too short. */
function clarity(pcm) {
  const frames = Math.floor((pcm.length - N) / HOP) + 1, bins = HIGH - LOW;
  if (frames < 20) return null;
  const level = new Float32Array(frames * bins), re = new Float64Array(N), im = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = pcm[f * HOP + i] * HANN[i]; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < bins; b++) level[f * bins + b] = 10 * Math.log10(re[LOW + b] ** 2 + im[LOW + b] ** 2 + 1e-14);
  }
  const col = new Float32Array(frames);
  for (let b = 0; b < bins; b++) {
    for (let f = 0; f < frames; f++) col[f] = level[f * bins + b];
    const med = col.slice().sort()[frames >> 1];
    for (let f = 0; f < frames; f++) level[f * bins + b] -= med;
  }
  const top = Math.max(50, Math.round(level.length / 1000)), s = level.sort();
  let sum = 0;
  for (let i = s.length - top; i < s.length; i++) sum += s[i];
  return +(sum / top).toFixed(1);
}

/** ffmpeg's options for the part to measure: the window written in the clip (engine/clips.py). */
function part(file) {
  const b = Buffer.alloc(1024);
  let fd, n = 0;
  try { fd = fs.openSync(file, 'r'); n = fs.readSync(fd, b, 0, b.length, 0); } catch { /* ffmpeg will say */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  const m = /birdash_window\0(\d+\.\d+)-(\d+\.\d+)/.exec(b.toString('latin1', 0, n));
  return m ? ['-ss', String(Math.max(0, m[1] - 1.5)), '-to', String(+m[2] + 1.5)] : [];
}

if (require.main === module) {
  for (const file of process.argv.slice(2)) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, ...part(file), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024, timeout: 20000 });
    let db = null;
    if (r.status === 0 && r.stdout.length) db = clarity(new Float32Array(Uint8Array.from(r.stdout).buffer, 0, r.stdout.length >> 2));
    process.stdout.write(JSON.stringify({ file, db }) + '\n');
  }
}

module.exports = { SR, clarity, part };
