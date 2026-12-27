'use strict';
/** Nothing brings a scrollbar nobody asked for (1.130.0): thumbnails in full
 *  rows, charts that fit their card. scripts/smoke.mjs measures the pages. */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public'), read = f => fs.readFileSync(path.join(PUB, f), 'utf8');

const shared = read('js/bird-shared.js'), at = shared.indexOf('  function thumbRows(');
const thumbRows = vm.runInNewContext('(' + shared.slice(at, shared.indexOf('\n  }\n', at) + 4).trim() + ')');
const O = { gap: 8, min: 48, max: 110 };
const plain = v => JSON.parse(JSON.stringify(v));

test('thumbnails: every one once, in order, in rows of near equal length that a finger can touch', () => {
  for (let n = 0; n <= 13; n++) for (const w of [288, 320, 368, 481, 609, 669, 753, 1000]) {
    const { rows, h, whole } = plain(thumbRows(n, w, O)), sizes = rows.map(r => r.length);
    assert.deepEqual(rows.flat(), Array.from({ length: n }, (_, i) => i), `${n} at ${w}`);
    if (!n) continue;
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
    assert.ok((w - (sizes[0] - 1) * O.gap) / sizes[0] >= O.min && h >= O.min && h <= O.max, `${n} at ${w}: ${h}`);
    if (whole) assert.equal(h, O.max);
  }
});

test('thumbnails: one row with ten photos and videos on a computer, 6 + 5 on a phone, whole photos when few', () => {
  assert.equal(thumbRows(11, 669, O).rows.length, 1);
  assert.equal(thumbRows(11, 609, O).rows.length, 1);
  assert.deepEqual(plain(thumbRows(11, 368, O).rows.map(r => r.length)), [6, 5]);
  assert.ok(thumbRows(3, 669, O).whole && !thumbRows(11, 669, O).whole && !thumbRows(11, 368, O).whole);
});

test('thumbnails: the pages reach the shared function through the Vue core', () => assert.match(read('js/bird-vue-core.js'), /thumbRows:\s+U\.thumbRows/));

test('pages: charts fit their card, none asks to be pushed sideways', () => {
  const bad = [], TIMELINE = 'tp-scroll';   // zoomed in on purpose, then moved along
  for (const f of fs.readdirSync(PUB).filter(x => x.endsWith('.html'))) {
    const s = read(f), css = (s.match(/<style>[\s\S]*?<\/style>/g) || []).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{};]+)\{([^{}]*overflow(?:-x)?:\s*(?:auto|scroll)[^{}]*)\}/g)) {
      const sel = m[1].trim(); if (/overflow:\s*(auto|scroll)/.test(m[2]) || !/overflow-x/.test(m[2])) continue;
      const cls = (sel.match(/\.([\w-]+)\s*$/) || [])[1];
      if (cls !== TIMELINE && (!cls || !new RegExp(`class="[^"]*\\b${cls}\\b[^"]*\\bno-bar\\b`).test(s))) bad.push(`${f} ${sel}`);
    }
    for (const m of css.matchAll(/min-width:\s*(\d+)px/g)) if (+m[1] >= 400 && !new RegExp(`@(media|container)[^{]*min-width:\\s*${m[1]}px`).test(css)) bad.push(`${f} min-width ${m[1]}px`);
  }
  assert.deepEqual(bad, []);
});

test('tabs: the line is drawn inside, a tab does not hang over it', () => {
  const css = read('css/bird-styles.css');
  for (const s of ['.gallery-tabs {', '.tabs {']) assert.match(css.slice(css.indexOf('\n' + s), css.indexOf('}', css.indexOf('\n' + s))), /box-shadow: inset 0 -1px 0/);
  for (const s of ['.gallery-tab {']) assert.doesNotMatch(css.slice(css.indexOf('\n' + s), css.indexOf('}', css.indexOf('\n' + s))), /margin-bottom: -1px/);
});
