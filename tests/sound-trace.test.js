'use strict';
/** The trace under the spectrograms: the calls stand out of a hum, a click does not flatten them. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const pub = p => fs.readFileSync(path.join(__dirname, '..', 'public', p), 'utf8');

const window = { addEventListener() {}, location: { pathname: '/birds/' } };
const ctx = { window, self: window, BIRD_CONFIG: { apiUrl: '/birds/api' }, console, document: { addEventListener() {}, documentElement: {}, querySelector() { return null; } }, localStorage: { getItem() { return null; }, setItem() {} },
  navigator: {}, performance: { now: () => 0, getEntriesByType: () => [] }, PerformanceObserver: function () { return { observe() {} }; }, setTimeout, clearTimeout, fetch: async () => ({ ok: false }) };
vm.createContext(ctx); vm.runInContext(pub('js/bird-shared.js'), ctx);
const U = window.BIRDASH_UTILS, SR = 48000;
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ''} ${a} is not ${b}`);
/** 3 s: a hum at 50 Hz (0.2) and a call at 5 kHz (0.02) from 1 to 1.3 s. */
const clip = (click = 0) => Float32Array.from({ length: 3 * SR }, (_, i) => 0.2 * Math.cos(2 * Math.PI * 50 * i / SR) + (i >= SR && i < 1.3 * SR ? 0.02 * Math.sin(2 * Math.PI * 5000 * i / SR) : 0) + (i >= 2 * SR && i < 2 * SR + 20 ? click * (i % 2 ? 1 : -1) : 0));
const peak = (x, a, b) => { let m = 0; for (let i = Math.round(a * SR); i < b * SR; i++) m = Math.max(m, Math.abs(x[i])); return m; };

test('a hum ten times louder than the call leaves the trace, from the first instant', () => {
  const src = clip(), copy = src.slice(), tr = U.soundTrace(src, SR, U.soundBand('Turdus merula'));
  assert.deepEqual(src, copy, 'what is played is not touched');
  near(tr.top, 0.02, 0.004, 'the scale is that of the call');
  assert.ok(peak(tr.pcm, 1.05, 1.25) > 20 * peak(tr.pcm, 1.6, 2.9), 'the call stands out');
  assert.ok(peak(tr.pcm, 0, 0.9) < tr.top / 5, 'no knock at the start');
});

test('a click does not set the scale', () => {
  const tr = U.soundTrace(clip(0.9), SR, { lo: 1500, hi: 10000 });
  near(tr.top, 0.02, 0.005);
});

test('above and below the band; a silence is a flat line', () => {
  const tone = hz => Float32Array.from({ length: SR }, (_, i) => i < SR / 4 ? 0.1 * Math.sin(2 * Math.PI * hz * i / SR) : 0), of = hz => U.soundTrace(tone(hz), SR, { lo: 2000, hi: 6000 }).top;
  near(of(3500), 0.1, 0.02); assert.ok(of(600) < 0.002); assert.ok(of(15000) < 0.01);
  const hiss = Float32Array.from({ length: SR }, (_, i) => 0.01 * Math.sin(2 * Math.PI * 4000 * i / SR)); near(U.soundTrace(hiss, SR, { lo: 1500, hi: 10000 }).top, 0.03, 0.004, 'noise alone stays low');
  assert.equal(U.soundTrace(new Float32Array(SR), SR, { lo: 1500, hi: 10000 }).top, 0);
  assert.deepEqual({ ...U.soundBand('Nobody here') }, { lo: 1500, hi: 10000 }); assert.deepEqual({ ...U.soundBand() }, { lo: 1500, hi: 10000 }); assert.deepEqual({ ...U.soundBand('Grus grus') }, { lo: 500, hi: 5000 }); assert.deepEqual({ ...U.soundBand('Parus major') }, { lo: 3000, hi: 10000 });
});

test('drawn for the part shown, never outside', () => {
  const rects = [], canvas = { width: 300, height: 40, getContext: () => ({ clearRect() {}, fillRect(...r) { rects.push(r); }, set fillStyle(_) {} }) };
  const tr = U.soundTrace(clip(0.9), SR, { lo: 1500, hi: 10000 });
  U.drawSoundTrace(tr, canvas, 0, 3, '#fff');
  assert.equal(rects.length, 300);
  assert.ok(rects.every(([, y, , h]) => y >= 0 && y + h <= 40.001 && h >= 1));
  assert.ok(rects[115][3] > 30 && rects[50][3] < 4, 'tall during the call, thin before');
  rects.length = 0; U.drawSoundTrace(tr, canvas, 1.05, 1.25, '#fff'); assert.ok(rects.every(r => r[3] > 25), 'zoomed on the call');
  rects.length = 0; U.drawSoundTrace(tr, canvas, 2.9, 3.1, '#fff'); assert.ok(rects.length < 200, 'nothing past the end');
  U.drawSoundTrace(U.soundTrace(new Float32Array(100), SR, null), canvas, 0, 1);
});

test('black on white: one choice, by CSS, for every large picture', () => {
  const css = pub('css/bird-styles.css'), line = css.split('\n').find(l => l.startsWith('[data-spectro-negative]') && l.includes('invert(1)'));
  for (const c of ['.sm-canvas', '.rf-plot canvas', '.ob-plot canvas', '.bl-view canvas', '.sound-trace canvas']) assert.ok(line.includes(c), c);
  assert.match(pub('js/bird-vue-core.js'), /toggleAttribute\('data-spectro-negative', on\)/);
  assert.match(pub('js/bird-spectro-modal.js'), /setNegative\(!negative\)/);
});

test('the enlarged view: its body scrolls, not the window with its rounded corners', () => {
  const css = pub('css/bird-styles.css'), js = pub('js/bird-spectro-modal.js');
  assert.match(css, /\.sm-body \{[^}]*overflow-y: auto/); assert.doesNotMatch(css, /\n\.sm \{[^}]*overflow-y/);
  assert.match(js, /<div class="sm-body">/); assert.doesNotMatch(js, /sm-seek/);
  assert.match(js, /<reference-sound [^>]*:opener="false"/);
});

test('the same trace in the three places, hidden by one choice', () => {
  for (const f of ['js/bird-spectro-modal.js', 'js/bird-other.js', 'js/bird-reference.js']) assert.match(pub(f), /<sound-trace [^>]*:sound="traced"/, f);
  assert.match(pub('js/bird-vue-core.js'), /app\.component\('sound-trace', SoundTrace\)/);
  assert.match(pub('js/bird-spectro-modal.js'), /setTrace\(!traceOn\)/);
});

test('the cleaning stays under the voice of the species', () => {
  assert.deepEqual(['Strix aluco', 'Columba palumbus', 'Grus grus', 'Turdus merula', 'Parus major', ''].map(U.lowCut), [250, 150, 250, 750, 850, 750]);
  const hoot = Float32Array.from({ length: SR }, (_, i) => (i > SR / 2 && i < SR * 0.8 ? 0.1 * Math.sin(2 * Math.PI * 600 * i / SR) : 0)), kept = cut => peak(U.cleanAudioPipeline(hoot, SR, 0.75, cut), 0.55, 0.75);
  assert.ok(kept(U.lowCut('Strix aluco')) > 1.4 * kept(850), 'an owl at 600 Hz comes out louder');
});

test('the enlarged view: the zoom in force is said, and a loop has two edges to drag', () => {
  const js = pub('js/bird-spectro-modal.js'), ref = pub('js/bird-reference.js');
  for (const x of ['onLoop', 'freqIsBand', 'freqIsAll', '!!duration && !zoomed']) assert.ok(js.includes(`:aria-pressed="${x}"`), x);
  assert.equal(js.split('<i data-edge="start"></i><i data-edge="end"></i>').length - 1, 2, 'on the picture and on the trace');
  assert.equal(ref.split('<i data-edge="start"></i><i data-edge="end"></i>').length - 1, 2);
  assert.match(js, /<reference-sound [^>]*:rate="speed"/);
});

test('the enlarged view: the photo of the species before its name, whole', () => {
  const js = pub('js/bird-spectro-modal.js'), css = pub('css/bird-styles.css');
  assert.match(js, /<div v-if="modal\.sciName" class="bird-ph"[^>]*><bird-img [^>]*photoUrl\(modal\.sciName, 160\)" alt="" blur-fill><\/bird-img><\/div>\s*<div class="sm-names">\s*<div class="sm-title">/);
  assert.match(css, /\.bird-ph img:not\(\.img-fill\) \{ object-fit: contain; \}/);
});
