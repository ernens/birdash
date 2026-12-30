'use strict';
// Timeline page (1.90.0): source checks for the fixes that need a browser
// to see (listening, lanes, axis, sharp canvas, touch, midnight, no emoji).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'timeline.html'), 'utf8');
const script = html.slice(html.lastIndexOf('<script>'));
const template = html.slice(html.indexOf('<div id="app"'), html.lastIndexOf('<script>'));

test('Écouter opens the moment\'s own recording', () => {
  assert.match(script, /BIRDASH\.openSpectroModal\(\{ fileName: ev\.audioFile,/);
  assert.match(template, /@click="listen\(popupEvent\)"/);
  assert.doesNotMatch(template, /quickPlay\(popupEvent\.commonName\)/);
});

test('markers stacked in lanes; no clusters; axis labels at least 56 px apart', () => {
  assert.match(script, /let lane = laneEnd\.findIndex\(end => x - end >= gap\);/);
  assert.doesNotMatch(script, /ev\.type === 'cluster' && ev\.species/);
  assert.match(script, /const tickStep = STEPS\.find\(st => st \* pxh\(\) >= 56\) \|\| 6;/);
});

test('sharp canvas, touch gestures, midnight roll-over, Escape closes the popup', () => {
  assert.match(script, /ctx\.setTransform\(dpr, 0, 0, dpr, 0, 0\);/);
  assert.match(template, /@touchstart="onTouchStart" @touchmove="onTouchMove"/);
  assert.match(script, /if \(wasToday && !busy\(\)\) transitionToDay\(1, nowStr/);
  assert.match(template, /v-dialog="\(\) => \{ popupEvent = null \}"/);
});

test('no emoji in the page; sunrise and sunset translated', () => {
  assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
  assert.match(script, /t\(isSunrise \? 'tl_sunrise_full' : 'tl_sunset_full'\)/);
  for (const lang of require('./helpers/langs')) {
    const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n', lang + '.json'), 'utf8'));
    for (const k of ['tl_sunrise_full', 'tl_sunset_full', 'tl_moments_n', 'tl_density_moments', 'tl_tag_dawn_chorus', 'tl_tag_activity_spike'])
      assert.ok(d[k], `${lang}: ${k}`);
  }
});

test('the unused timeline helper file is gone', () => {
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'public', 'js', 'bird-timeline.js')));
  assert.doesNotMatch(html, /bird-timeline\.js/);
});
