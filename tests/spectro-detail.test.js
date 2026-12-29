'use strict';
// Detailed spectrogram view (1.86.0): spectrogram as numbers, drawn at any
// zoom; the window the model listened to; axis ticks; advanced cleaning route.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const pub = p => fs.readFileSync(path.join(__dirname, '..', 'public', p), 'utf8');

function loadShared() {
  const window = { addEventListener() {}, location: { pathname: '/birds/' } };
  const ctx = {
    window, BIRD_CONFIG: { apiUrl: '/birds/api' }, console,
    document: { addEventListener() {}, documentElement: {}, querySelector() { return null; } },
    localStorage: { getItem() { return null; }, setItem() {} },
    navigator: {}, performance: { now: () => 0, getEntriesByType: () => [] },
    PerformanceObserver: function () { return { observe() {} }; },
    setTimeout, clearTimeout, fetch: async () => ({ ok: false }),
  };
  ctx.self = window;
  vm.createContext(ctx);
  vm.runInContext(pub('js/bird-shared.js'), ctx);
  return window.BIRDASH_UTILS;
}
const U = loadShared();

function tone(sr, seconds, hz, amp = 0.5) {
  const pcm = new Float32Array(Math.round(sr * seconds));
  for (let i = 0; i < pcm.length; i++) pcm[i] = amp * Math.sin(2 * Math.PI * hz * i / sr);
  return pcm;
}

test('computeSpectrogram: a 3 kHz tone peaks in the 3 kHz bin', () => {
  const sr = 24000, spec = U.computeSpectrogram(tone(sr, 1, 3000), sr, { fftSize: 1024, hopSize: 256, maxHz: 12000 });
  assert.equal(spec.maxBin, 512);
  assert.equal(spec.binHz, sr / 1024);
  assert.ok(Math.abs(spec.duration - 1) < 1e-9);
  const f = spec.frames[10];
  let best = 1; for (let b = 1; b < spec.maxBin; b++) if (f[b] > f[best]) best = b;
  assert.equal(Math.round(best * spec.binHz / 100) * 100, 3000);
  assert.equal(f[0], f[1], 'DC bin takes its neighbour, no white line');
  assert.ok(spec.hi > spec.lo);
});

test('computeSpectrogram: "fade background" removes a steady tone, keeps a short call', () => {
  const sr = 24000, pcm = tone(sr, 2, 2000, 0.3);
  const call = tone(sr, 0.1, 5000, 0.3);
  pcm.set(call.map((v, i) => v + pcm[12000 + i]), 12000);         // 0.1 s at 0.5 s
  const plain = U.computeSpectrogram(pcm, sr, { fftSize: 1024, hopSize: 256 });
  const bg = U.computeSpectrogram(pcm, sr, { fftSize: 1024, hopSize: 256, background: true });
  const b2k = Math.round(2000 / bg.binHz), b5k = Math.round(5000 / bg.binHz);
  const fr = Math.round(0.55 / bg.hopSec);
  // Plain: the steady 2 kHz tone is as bright as the call. Background: gone.
  assert.ok(plain.frames[fr][b2k] > plain.lo + 0.8 * (plain.hi - plain.lo));
  assert.ok(bg.frames[fr][b2k] < bg.lo + 0.2 * (bg.hi - bg.lo), 'steady tone faded');
  assert.ok(bg.frames[fr][b5k] > bg.lo + 0.8 * (bg.hi - bg.lo), 'short call stands out');
});

test('drawSpectrogramView draws the asked part: zoom on the tone fills the picture', () => {
  const sr = 24000, spec = U.computeSpectrogram(tone(sr, 1, 3000), sr, { fftSize: 1024, hopSize: 256 });
  const W = 40, H = 20;
  let img = null;
  const canvas = { width: W, height: H, getContext: () => ({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: i => { img = i; },
  }) };
  U.drawSpectrogramView(spec, canvas, { t0: 0.2, t1: 0.8, f0: 2900, f1: 3100 });
  // Every pixel inside 2.9–3.1 kHz is the tone: bright, the same top colour.
  const px = (x, y) => Array.from(img.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
  assert.deepEqual(px(5, 10), px(35, 10));
  assert.ok(px(20, 10).reduce((a, b) => a + b) > 400);
});

test('modelWindow: 1.5 s margins of the engine, cut at the edges of the recording', () => {
  assert.deepEqual({ ...U.modelWindow(6) }, { start: 1.5, end: 4.5 });
  assert.deepEqual({ ...U.modelWindow(8) }, { start: 1.5, end: 6.5 });
  const w = (d, offset, chunk) => ({ ...U.modelWindow(d, { offset, chunk }) });
  assert.deepEqual(w(6.5, 0, 5), { start: 0, end: 5 }, 'first window of a recording');
  assert.deepEqual(w(4.5, 0, 3), { start: 0, end: 3 });
  assert.deepEqual(w(8, 0, 5), { start: 1.5, end: 6.5 }, 'old rows: the time of the recording, a whole clip');
  assert.deepEqual(w(6, 40, 5), { start: 1.5, end: 6 }, 'last window, cut by the end');
  assert.deepEqual(w(6, 40, 3), { start: 1.5, end: 4.5 });
  assert.equal(U.modelWindow(3), null);
  assert.equal(U.modelWindow(undefined), null);
  const cut = fs.readFileSync(path.join(__dirname, '..', 'engine', 'clips.py'), 'utf8');
  assert.match(cut, /^MARGIN_S = 1\.5$/m, 'the margins still match the engine');
});

/** The first bytes of a clip, as ffmpeg writes them. */
const tagged = text => {
  const body = Buffer.from('birdash_window\0' + text + '\0'), n = body.length + 1;
  return new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, n + 10, ...Buffer.from('TXXX'), 0, 0, 0, n, 0, 0, 3, ...body, 0xff, 0xfb, 0x94, 0x64, ...new Array(3000).fill(0x55)]);
};

test('a clip says where its window is', () => {
  assert.deepEqual({ ...U.clipWindow(tagged('3.000-8.000').buffer) }, { start: 3, end: 8 });
  assert.equal(U.clipWindow(new Uint8Array(2000).buffer), null, 'made before 1.143.0');
  assert.equal(U.clipWindow(new Uint8Array(4).buffer), null);
  assert.equal(U.mp3SampleRate(tagged('3.000-8.000').buffer), 48000);
  const w = (d, info, heard) => ({ ...U.modelWindow(d, U.windowHint(info, heard)) });
  assert.deepEqual(w(15, { known: true, offset: 20, chunk: 5 }, { start: 3, end: 8 }), { start: 3, end: 8 });
  assert.deepEqual(w(8.5, null, { start: 6, end: 9 }), { start: 6, end: 8.5 }, 'never past the clip');
  assert.deepEqual(w(8, { known: true, offset: 9, chunk: 5 }, null), { start: 1.5, end: 6.5 }, 'an old clip');
  assert.deepEqual(w(6, { known: false }, null), { start: 1.5, end: 4.5 });
});

test('the clearest clip of the day is judged on what the detector heard', t => {
  const { part } = require('../server/lib/clip-clarity'), dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'clip-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, 'a.mp3'), old = path.join(dir, 'b.mp3');
  fs.writeFileSync(f, tagged('3.000-8.000')); fs.writeFileSync(old, Buffer.alloc(10));
  assert.deepEqual([part(f), part(old), part(path.join(dir, 'none.mp3'))], [['-ss', '1.5', '-to', '9.5'], [], []]);
});

test('the length of the clips: a setting, short unless chosen, 15 s on a new station', () => {
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8'), { SETTINGS_VALIDATORS: v } = require('../server/lib/config');
  assert.deepEqual(['short', '15', '30', '', 'x'].map(x => v.CLIP_LENGTH(x)), [true, true, false, false, false]);
  assert.match(read('engine', 'engine.py'), /conf\.get\("CLIP_LENGTH", "short"\)\)\.strip\(\) == "15"/);
  assert.match(read('public', 'settings.html'), /CLIP_LENGTH: 'short'/);
  assert.match(read('install.sh'), /^CLIP_LENGTH=15$/m);
  assert.match(read('engine', 'trial.py'), /cut_clip\(/, 'the two sides of a blind listening are cut alike');
});

test('room taken by a month of clips', () => {
  const Database = require('better-sqlite3'), { month } = require('../server/lib/clip-size'), { localDateOffset } = require('../server/lib/local-date');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE detections (Date, Model, File_Name)');
  assert.equal(month(db), null);
  const other = new Database(':memory:');
  other.exec('CREATE TABLE detections (Date, Model, File_Name)');
  const add = other.prepare('INSERT INTO detections VALUES (?, ?, ?)');
  for (const d of [1, 2]) { for (let i = 0; i < 10; i++) add.run(localDateOffset(-d), 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', `a${d}-${i}`); for (let i = 0; i < 20; i++) add.run(localDateOffset(-d), 'perch_v2', `b${d}-${i}`); add.run(localDateOffset(-d), 'perch_v2', ''); }
  assert.deepEqual(month(other), { short: 30 * (10 * 6 + 20 * 8) * 16000, long: Math.round(30 * 30 * 14.6 * 16000) });
});

test('axisTicks: round values, about the asked number', () => {
  assert.deepEqual([...U.axisTicks(0, 6, 8, [0.5, 1, 2])], [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...U.axisTicks(1.23, 1.71, 8, [0.05, 0.1, 0.2])], [1.3, 1.4, 1.5, 1.6, 1.7]);
  assert.deepEqual([...U.axisTicks(5, 5, 8, [1])], []);
});

test('opening the view resets every field, settings handed over included', () => {
  const core = pub('js/bird-vue-core.js');
  assert.match(core, /fileName: '', speciesName: '', sciName: '', confidence: 0, date: '', time: '', initial: null, audioUrl: '', marks: false,\s*\}, opts \|\| \{\}, \{ open: true \}\);/);
  assert.match(pub('today.html'), /initial: \{\s*filters: \{ gain: filters\.gain/);
  // Recordings (1.97.0): no player of its own, the card opens the shared view.
  assert.match(pub('recordings.html'), /@click="openSpectro\(r\)"/);
  assert.match(pub('recordings.html'), /BIRDASH\.openSpectroModal\(\{ fileName: r\.File_Name/);
  const modal = pub('js/bird-spectro-modal.js');
  for (const k of ['@pointerdown="onPointerDown"', '@wheel="onWheel"', 'playbackRate.value = speed.value', 'U.filterPcmOffline', '/birds/api/audio/denoise'])
    assert.ok(modal.includes(k), k);
  assert.doesNotMatch(modal, /onCanvasMousedown/, 'mouse-only loop replaced by pointer events');
});

// ── Advanced cleaning route ────────────────────────────────────────────────
const denoise = require('../server/routes/audio/denoise');

test('denoise: clip names are checked before any path is built', () => {
  const root = path.join(os.tmpdir(), 'songs');
  const ok = 'Merle_noir-82-2026-12-21-birdnet-16:49:01.mp3';
  assert.equal(denoise.clipPath(root, ok), path.join(root, '2026-12-21', 'Merle_noir', ok));
  for (const bad of ['../x-1-2026-12-21-a.mp3', 'a/b-1-2026-12-21-x.mp3', 'x.mp3', 'Merle-82-2026-12-21-x.wav', '', null, 'Merle-1-2026-12-21-x.mp3\0'])
    assert.equal(denoise.clipPath(root, bad), null, String(bad));
});

test('denoise: strength 0.2 to 1, by 0.05, default 0.75', () => {
  assert.equal(denoise.strengthOf(null), 0.75);
  assert.equal(denoise.strengthOf('0.5'), 0.5);
  assert.equal(denoise.strengthOf('0.62'), 0.6);
  for (const bad of ['0.1', '1.5', 'abc', 'Infinity']) assert.ok(Number.isNaN(denoise.strengthOf(bad)), bad);
});

function call(url) {
  return new Promise(resolve => {
    const req = Object.assign(new EventEmitter(), { method: 'GET', url, headers: {} });
    let status;
    const res = { writeHead(s) { status = s; }, end(b) { resolve({ status, body: String(b) }); } };
    const handled = denoise.handle(req, res, url.split('?')[0], { SONGS_DIR: path.join(os.tmpdir(), 'songs-none') });
    if (!handled) resolve({ status: 'not handled' });
  });
}

test('denoise: bad requests answer 400, other paths are left alone', async () => {
  assert.equal((await call('/api/audio/denoise?file=..%2Fetc%2Fpasswd')).status, 400);
  assert.equal((await call('/api/audio/denoise?file=Merle-82-2026-12-21-x.mp3&strength=3')).status, 400);
  assert.equal((await call('/api/audio/other')).status, 'not handled');
  const av = await call('/api/audio/denoise/available');
  assert.equal(av.status, 200);
  assert.equal(typeof JSON.parse(av.body).available, 'boolean');
});

test('mp3SampleRate reads the first frame header, after an ID3 tag', () => {
  // MPEG-2 layer III, 24 kHz: FF F3 + (bitrate 9, sr index 1) → 0x94
  const frame = [0xff, 0xf3, 0x94, 0x64];
  const id3 = [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 5, 1, 2, 3, 4, 5];
  assert.equal(U.mp3SampleRate(new Uint8Array([...frame, 0, 0]).buffer), 24000);
  assert.equal(U.mp3SampleRate(new Uint8Array([...id3, ...frame, 0, 0]).buffer), 24000);
  assert.equal(U.mp3SampleRate(new Uint8Array([0xff, 0xfb, 0x94, 0x64, 0, 0]).buffer), 48000);   // MPEG-1
  assert.equal(U.mp3SampleRate(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer), null);
});
const devices='**** List of CAPTURE Hardware Devices ****\ncard 0: AIMicro [RØDE AI-Micro], device 0: USB Audio [USB Audio]';
for (const rec of ['dsnoop:CARD=AIMicro,DEV=0','default','plughw:CARD=Other,DEV=0']) {
const conf={REC_CARD:rec};
const id = ((conf.REC_CARD || '').match(/CARD=([^,]+)/) || [])[1];
const named = id && devices.match(new RegExp('^card \\d+: ' + id.replace(/[^\w-]/g, '') + ' \\[([^\\]]+)\\]', 'm'));
console.log(rec,'→',named ? named[1] : null);}

test('one scale for all clips: dB above the noise of the clip', () => {
  const sr = 24000, noise = (n, a, seed = 1) => { const p = new Float32Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 16807) % 2147483647; p[i] = a * (x / 1073741823.5 - 1); } return p; };
  const opts = { fftSize: 1024, hopSize: 256 };
  const quiet = noise(sr * 2, 0.003), loud = noise(sr * 2, 0.03);          // 20 dB apart
  const a = U.computeSpectrogram(quiet, sr, opts), b = U.computeSpectrogram(loud, sr, opts);
  assert.ok(Math.abs(b.ref - a.ref - 20) < 0.5);
  assert.ok(Math.abs((a.hi - a.lo) - (b.hi - b.lo)) < 1e-9, 'the same range');
  assert.equal(a.lo - a.ref, U.SPECTRO_DB[0]); assert.equal(a.hi - a.ref, U.SPECTRO_DB[1]);
  // A loud call does not darken the rest, as it did with a scale of its own.
  const call = tone(sr, 0.1, 5000, 0.3), c = quiet.slice(); c.set(call, sr);
  assert.ok(Math.abs(U.computeSpectrogram(c, sr, opts).ref - a.ref) < 0.5);
  // A cleaned sound is compared with the original.
  const cleaned = quiet.map(v => v / 10), k = U.computeSpectrogram(cleaned, sr, { ...opts, ref: a.ref });
  assert.equal(k.ref, a.ref);
  assert.ok(Math.abs(U.computeSpectrogram(cleaned, sr, opts).ref - (a.ref - 20)) < 0.5);
  // Silence: a scale all the same.
  assert.equal(U.computeSpectrogram(new Float32Array(sr), sr, opts).ref, -98);
  // The reading under the mouse.
  const s = U.computeSpectrogram(tone(sr, 1, 3000, 0.01), sr, { ...opts, ref: -100 });
  assert.ok(Math.abs(U.spectroDbAt(s, 0.5, 3000) - (s.frames[46][128] + 100)) < 1e-9);
  assert.equal(U.spectroDbAt(s, 5, 3000), null);
  assert.equal(U.spectroDbAt(s, 0.5, 13000), null);
});

test('the large view shows the scale; the cleaned sound keeps the noise of the original', () => {
  const js = pub('js/bird-spectro-modal.js');
  assert.match(js, /data-testid="spectro-scale"/);
  assert.match(js, /ref: rawNoise/);
  assert.match(pub('today.html'), /samples === pcm \? \{\} : \{ ref: noise \}/);
  for (const l of require('./helpers/langs')) { const j = JSON.parse(pub(`i18n/${l}.json`)); assert.ok(j.spectro_scale && j.spectro_scale_tip); }
});
