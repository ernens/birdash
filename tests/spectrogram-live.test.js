'use strict';
// Live spectrogram page (1.88.0): one renderer, true axes, labels at the
// detection's own time, Space and Stop close the microphone stream.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const pub = p => fs.readFileSync(path.join(__dirname, '..', 'public', p), 'utf8');
const html = pub('spectrogram.html');
const script = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];

test('the inline script parses', () => {
  assert.doesNotThrow(() => new Function(script));
});

test('frequency rows follow the chosen max frequency and the real sample rate', () => {
  assert.match(script, /nyquist\.value = _ctx\.sampleRate \/ 2;/);
  assert.match(script, /rows\[py\] = Math\.min\(binCount - 1, Math\.max\(1, Math\.floor\(f \/ nyquist\.value \* binCount\)\)\);/);
  assert.doesNotMatch(script, /hsl\(280/, 'no second, BirdNET-Pi style renderer');
});

test('the picture scrolls with the clock over 1, 2 or 5 minutes (2 by default); the axis shows real times', () => {
  assert.match(script, /const WINDOW_OPTIONS = \[60, 120, 300\];/);
  assert.match(script, /WINDOW_OPTIONS\.includes\(v\) \? v : 120/);
  assert.match(script, /\(nowX\.value - LEFT_AXIS\) \/ windowS\.value/);
  assert.match(script, /_acc \+= dt \* pps\.value;/);
  assert.match(script, /hms\(new Date\(tms\)\)/);
  assert.doesNotMatch(html, /'-60s'/);
});

test('smooth scroll: a ring of 1-pixel columns, shifted by the fraction of a pixel; time moves every frame', () => {
  assert.match(script, /_offCtx\.putImageData\(_col, _head, 0\);/);
  assert.match(script, /const dx = nowX\.value - _offW - _acc;/);
  assert.match(script, /blit\(\);\s*nowMs\.value = Date\.now\(\);/);
  assert.doesNotMatch(script, /copyWithin/, 'no whole-picture copy per column');
});

test('labels at the detection time, looked up over 2 minutes, at the threshold', () => {
  assert.match(script, /const LOOKBACK_MIN_S = 120;/);
  assert.match(script, /Math\.max\(LOOKBACK_MIN_S, windowS\.value\)/);
  assert.match(script, /for \(const r of rows\) addDet\(r, atOf\(r\)\);/);
  assert.match(script, /Confidence>=\? ORDER BY Time LIMIT 300/);
  assert.match(script, /x: xAt\(l\.at\)/);
});

test('Space starts the chosen mode or stops; stop closes the microphone stream', () => {
  assert.match(script, /if \(status\.value === 'live'\) stop\(\); else if \(status\.value !== 'connecting'\) start\(\);/);
  assert.match(script, /_micAudio\.pause\(\); _micAudio\.removeAttribute\('src'\); _micAudio\.load\(\);/);
  assert.doesNotMatch(script, /startLive\(\)|stopLiveMic/);
});

test('filters before the analyser, gain and volume after; shared steps; replay asks only for new rows', () => {
  assert.match(script, /_hp\.connect\(_lp\); _lp\.connect\(_analyser\); _analyser\.connect\(_out\);/);
  assert.match(script, /BIRDASH\.SPECTRO_FILTER_STEPS/);
  assert.match(script, /detectionsSince\(lastSeen\)/);
  assert.doesNotMatch(script, /LIMIT 5000/);
});

test('no emoji controls, touch to listen', () => {
  for (const e of ['⏹', '⏩', '⏳', '▶ {{']) assert.ok(!html.includes(e), e);
  assert.match(html, /@click="openDet\(d\)"/);
});

test('link previews name no place ("Town, Country")', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html'))) {
    const m = pub(f).match(/<meta property="og:description" content="([^"]*)">/);
    if (m) assert.doesNotMatch(m[1], /[A-Z][a-z]+, [A-Z][a-z]+/, f);
  }
});
