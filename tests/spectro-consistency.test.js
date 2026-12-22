'use strict';
// Spectrogram players share their filter steps, and on the Today page
// everything laid over the spectrogram is measured against the canvas only,
// not against the time axis below it (1.85.0).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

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

test('photoUrl gives server thumbnails at 160 and 320 px only', () => {
  const U = loadShared();
  assert.equal(U.photoUrl('Pica pica', 160), '/birds/api/photo?sci=Pica%20pica&w=160');
  assert.equal(U.photoUrl('Pica pica', 320), '/birds/api/photo?sci=Pica%20pica&w=320');
  assert.equal(U.photoUrl('Pica pica', 'large'), '/birds/api/photo?sci=Pica%20pica&size=large');
  assert.equal(U.photoUrl('Pica pica', 200), '/birds/api/photo?sci=Pica%20pica');
  assert.equal(U.photoUrl('Pica pica'), '/birds/api/photo?sci=Pica%20pica');
});

test('one set of filter steps, used by every spectrogram player', () => {
  const U = loadShared();
  assert.deepEqual([...U.SPECTRO_FILTER_STEPS.gain], [0, 5, 10, 15, 20]);
  assert.deepEqual([...U.SPECTRO_FILTER_STEPS.highpass], [0, 200, 500, 1000, 2000]);
  assert.deepEqual([...U.SPECTRO_FILTER_STEPS.lowpass], [0, 3000, 6000, 9000, 12000]);
  assert.match(pub('js/bird-vue-core.js'), /SPECTRO_FILTER_STEPS:\s*U\.SPECTRO_FILTER_STEPS/);
  assert.match(pub('js/bird-spectro-modal.js'), /U\.SPECTRO_FILTER_STEPS/);
  // Recordings (1.97.0) has no filters of its own any more: the shared view.
  assert.doesNotMatch(pub('recordings.html'), /gainOptions|createBiquadFilter/);
  const today = pub('today.html');
  assert.match(today, /v-for="g in filterSteps\.gain"/);
  assert.doesNotMatch(today, /v-for="[ghl] in \[/);
});

test('today: scale, band and buttons sit in the plot box, the time axis outside it', () => {
  const html = pub('today.html');
  const plot = html.indexOf('<div class="spectro-plot">');
  assert.ok(plot > 0, 'plot box present');
  // Walk the divs from the plot box to find where it closes.
  const re = /<div\b|<\/div>/g; re.lastIndex = plot + 1; let depth = 1, end = -1, m;
  while ((m = re.exec(html))) { depth += m[0] === '</div>' ? -1 : 1; if (!depth) { end = m.index; break; } }
  const inside = html.slice(plot, end);
  for (const cls of ['spectro-canvas', 'spectro-freq-labels', 'spectro-expand-btn', 'freq-toggle-btn', 'spectro-cursor', 'freq_expected'])
    assert.ok(inside.includes(cls), cls + ' inside the plot box');
  assert.ok(!inside.includes('spectro-axes'), 'time axis outside the plot box');
  assert.ok(html.indexOf('class="spectro-axes"', end) > end, 'time axis after the plot box');
  assert.match(html, /photoUrl\(r\.sci \|\| r\.Com_Name, 160\)/);
});

test('mobile: the Today grid can shrink below its content', () => {
  const css = pub('css/bird-pages.css');
  assert.doesNotMatch(css, /\.today-layout \{ grid-template-columns: 1fr; \}/);
  assert.match(css, /\.today-layout \{ grid-template-columns: minmax\(0,1fr\); \}/);
});

test('no emoji in search placeholders', () => {
  for (const f of ['today.html', 'detections.html', 'js/bird-vue-core.js'])
    assert.doesNotMatch(pub(f), /placeholder="'🔍/, f);
});
