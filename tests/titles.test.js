'use strict';
/**
 * Titles (1.108.0): one scale for every page, in css/bird-styles.css. Small
 * grey capitals had crept in page after page: titles smaller than the text
 * they announce. Wall screens (kiosk, liveboard) size their text on their own.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PUB = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const PAGES = fs.readdirSync(PUB).filter(f => f.endsWith('.html') && !/kiosk|liveboard|login/.test(f));

/** Every rule of a style sheet or of a page's own styles. */
function rules(f) {
  const src = f.endsWith('.css') ? read(f) : [...read(f).matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
  return [...src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ f, sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] }));
}
const ALL = ['css/bird-styles.css', 'css/bird-pages.css', ...PAGES].flatMap(rules);
const rem = b => { const m = /font-size:\s*([\d.]+)rem/.exec(b); return m && +m[1]; };
const rule = sel => ALL.find(r => r.f === 'css/bird-styles.css' && r.sel === sel).body;

test('the scale: each level larger than the next, in the colour of the text', () => {
  const sizes = ['.page-section', '.card-title', '.sub-title', '.tile-title'].map(s => { const b = rule(s); assert.match(b, /color: var\(--text-main\)/, s); assert.doesNotMatch(b, /uppercase/); return rem(b); });
  assert.deepEqual([...sizes].sort((a, b) => b - a), sizes); assert.equal(new Set(sizes).size, 4);
  assert.ok(sizes[3] > 0.8, 'the smallest title is larger than a label');
});

test('no title in small grey capitals, no title of its own in a page', () => {
  // cal-*, hw-*: labels inside a figure or a list; checked by the next test.
  const bad = ALL.filter(r => /(?<![a-z])title(?![a-z-])/.test(r.sel) && /uppercase/.test(r.body));
  assert.deepEqual(bad.map(r => r.f + ' ' + r.sel), []);
  const own = PAGES.flatMap(rules).filter(r => /^\.[a-z]{2}-title$/.test(r.sel));
  assert.deepEqual(own.map(r => r.f + ' ' + r.sel), [], 'use .card-title, .sub-title or .tile-title');
});

test('labels, legends and hints: .8rem at least', () => {
  // Header, tabs, badges and diagram parts have their own constraints.
  const skip = /hdr-|pipe-lbl|rstb-|badge|tab-label|sw-|health-|cal-legend|hw-audio-lbl|colorbar|time-label|freq-label$|filter-res/;
  const small = ALL.filter(r => /(?<![a-z])(title|label|lbl|legend|hint|head|th)(?![a-z])/.test(r.sel) && !skip.test(r.sel) && rem(r.body) && rem(r.body) < 0.8);
  assert.deepEqual(small.map(r => `${r.f} ${r.sel} ${rem(r.body)}`), []);
});
