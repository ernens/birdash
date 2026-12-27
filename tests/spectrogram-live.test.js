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

// ── Labels that never cover each other (1.131.1) ──
const placeLabels = new Function(script.slice(script.indexOf('const ROW = 22'), script.indexOf('const { createApp, ref')) + 'return placeLabels;')();
const G = { pps: 10, rows: 12, free: () => true };
const lab = (id, s, key, want = 4, w = 150, score = .8) => ({ id, at: s * 1000, key, w, want, score });
const overlaps = (list, kept, g) => {
  const seen = list.filter(l => kept.get(l.id).row >= 0), out = [];
  for (const a of seen) for (const b of seen) if (a !== b && kept.get(a.id).row === kept.get(b.id).row && a.at <= b.at && (b.at - a.at) / 1000 * g.pps < b.w) out.push(a.id + b.id);
  return out;
};

test('labels: another species close by takes the nearest free row, the same one adds a count', () => {
  const list = [lab('a', 0, 'Merle'), lab('b', 3, 'Rougegorge'), lab('c', 6, 'Pie'), lab('d', 9, 'Merle'), lab('e', 12, 'Merle'), lab('f', 40, 'Merle')];
  list[4].at = 26000; list[3].at = 4000;
  const k = placeLabels(list, new Map(), G);
  assert.deepEqual(['a', 'b', 'c'].map(i => k.get(i).row), [4, 3, 5]);
  assert.deepEqual([k.get('d').row, k.get('d').lead, k.get('a').n], [-1, 'a', 1], '4 s later: the same song');
  assert.equal(k.get('e').lead, 'e', 'its name has gone by: a new one');
  assert.deepEqual(overlaps(list, k, G), []);
  const two = placeLabels([lab('x', 0, 'Merle', 4, 400), lab('y', 20, 'Merle', 4, 400, .95)], new Map(), G);
  assert.deepEqual([two.get('x').n, two.get('x').best], [2, .95]);
});

test('labels: a row is kept when others come, whatever the order; nothing overlaps; no room leaves the line', () => {
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const pps of [3, 11, 23]) for (const rows of [5, 14, 30]) {
    const g = { pps, rows, free: () => true }, list = []; let kept = new Map();
    for (let i = 0; i < 40; i++) {
      list.push(lab('n' + i, Math.round(rnd() * 120), 'S' + Math.floor(rnd() * 9), Math.floor(rnd() * rows), 120 + Math.round(rnd() * 90)));
      const before = new Map([...kept].map(([id, x]) => [id, x.row]));
      kept = placeLabels(list, kept, g);
      for (const [id, row] of before) assert.equal(kept.get(id).row, row, 'no label jumps');
    }
    assert.deepEqual(overlaps(list, kept, g), [], `${pps} px/s, ${rows} rows`);
  }
  const full = placeLabels([lab('a', 0, 'A'), lab('b', 1, 'B')], new Map(), { ...G, rows: 1 });
  assert.deepEqual([full.get('a').row, full.get('b').row], [0, -1]);
  assert.equal(placeLabels([lab('a', 0, 'A', 1)], new Map(), { ...G, free: r => r > 6 }).get('a').row, 7, 'not under the list of the last detections');
});

test('labels: the frequencies of a species are read where bird-shared.js puts them', () => {
  assert.match(script, /BIRDASH_UTILS\.SPECIES_FREQ_RANGES\[sci\]/);
  assert.match(pub('js/bird-shared.js'), /SPECIES_FREQ_RANGES:\s+SPECIES_FREQ_RANGES/);
});
