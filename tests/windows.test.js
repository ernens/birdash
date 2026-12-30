'use strict';
/**
 * 1.153.0: the same keys in every window, and pages that keep quiet behind one.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const FILES = [...fs.readdirSync(path.join(ROOT, 'public')).filter(f => f.endsWith('.html')).map(f => 'public/' + f),
  ...fs.readdirSync(path.join(ROOT, 'public/js')).filter(f => /^bird-.*\.js$/.test(f)).map(f => 'public/js/' + f)];

/** The window manager with just enough of a page: elements that hold others and take the keyboard. */
function station() {
  const src = read('public/js/bird-shared.js'), i = src.indexOf('  const _windows = [];'), j = src.indexOf('  function buildSpeciesLinks(', i);
  const document = { activeElement: null }, keys = [];
  const window = { addEventListener: (t, f) => keys.push(f), removeEventListener: (t, f) => keys.splice(keys.indexOf(f), 1) };
  const el = (kids = [], extra = {}) => ({ kids, isConnected: true, attrs: {}, ...extra,
    contains(x) { return x === this || kids.some(k => k.contains(x)); }, focus() { document.activeElement = this; },
    querySelectorAll() { return kids; }, querySelector(s) { return kids.find(k => k.is === s) || null; },
    getClientRects() { return this.isConnected ? [1] : []; }, hasAttribute(a) { return a in this.attrs; }, setAttribute(a, v) { this.attrs[a] = v; } });
  document.body = el();
  const made = new Function('document', 'window', 'getComputedStyle', src.slice(i, j) + '\nreturn { openWindow, windowOpen, windowOnTop };')(document, window, () => ({ visibility: 'visible' }));
  const press = (key, more = {}) => { const e = { key, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...more }; [...keys].forEach(f => f(e)); return e; };
  return { ...made, el, document, press, keys };
}

test('a window takes the keyboard, keeps Tab inside, gives it back', () => {
  const s = station(), button = s.el(), a = s.el(), b = s.el(), win = s.el([a, b]);
  button.focus(); let closed = 0;
  const w = s.openWindow(win, () => { closed++; });
  assert.equal(s.document.activeElement, win); assert.ok(s.windowOpen() && s.windowOnTop(win));
  s.press('Tab', { shiftKey: true }); assert.equal(s.document.activeElement, b, 'backwards from the window: its last stop');
  assert.ok(s.press('Tab').prevented); assert.equal(s.document.activeElement, a, 'after the last one, the first');
  assert.equal(s.press('Tab').prevented, false, 'between two stops the browser does it');
  s.document.body.focus(); s.press('Tab'); assert.equal(s.document.activeElement, a, 'brought back inside');
  s.press('Escape'); assert.equal(closed, 1);
  w.leave(); assert.equal(s.document.activeElement, button); assert.equal(s.windowOpen(), false); assert.equal(s.keys.length, 0);
});

test('Escape: the one on top, not while it may not close, the bubble of « i » first', () => {
  const s = station(), one = s.el([s.el()]), two = s.el([s.el()]), log = [];
  s.openWindow(one, () => log.push('one')); const w = s.openWindow(two, null);
  s.press('Escape'); assert.deepEqual(log, []);
  w.setClose(() => log.push('two')); s.press('Escape'); assert.deepEqual(log, ['two']);
  w.leave(); assert.ok(s.windowOnTop(one)); s.press('Escape'); assert.deepEqual(log, ['two', 'one']);
  const help = station(), win = help.el([help.el([], { is: '.bird-help-pop' })]); help.openWindow(win, () => log.push('no'));
  help.press('Escape'); assert.equal(log.length, 2);
});

test('the way back: past a window that is gone, and never over a choice of the page', () => {
  const s = station(), more = s.el(), inDrawer = s.el(), drawer = s.el([inDrawer]), notes = s.el([s.el()]), row = s.el();
  more.focus(); const d = s.openWindow(drawer, null); inDrawer.focus(); const n = s.openWindow(notes, null);
  d.leave(); inDrawer.isConnected = false; assert.equal(s.document.activeElement, notes);
  n.leave(); assert.equal(s.document.activeElement, more);
  const x = s.openWindow(drawer, null); row.focus(); x.leave(); assert.equal(s.document.activeElement, row);
  const go = s.el([], { is: '[data-first]' }); s.openWindow(s.el([s.el(), go]), null); assert.equal(s.document.activeElement, go);
});

test('every window of the application goes through it', () => {
  let n = 0;
  for (const f of FILES) {
    const src = read(f);
    for (const tag of src.match(/<\w+(?:=>|[^<>])*?role="(?:dialog|alertdialog)"(?:=>|[^<>])*>/g) || []) { n++; assert.match(tag, /v-dialog="/, `${f}: ${tag.slice(0, 120)}`); }
    if (f !== 'public/js/bird-shared.js') assert.doesNotMatch(src, /e\.key [!=]== 'Tab'/, f + ': its own trap');
    // What closes on a click has to answer the keyboard as well.
    assert.doesNotMatch(src, /<(div|span)\b[^>]*class="bell-item/, f);
  }
  assert.ok(n >= 16, `${n} windows`);
});

test('the shortcuts of a page ask whether a window is open', () => {
  for (const p of ['calendar', 'detections', 'recordings', 'review', 'species', 'spectrogram', 'timeline', 'today']) assert.match(read(`public/${p}.html`), /BIRDASH_UTILS\.windowOpen\(\)/, p);
  for (const f of ['bird-blind', 'bird-review-sheet']) assert.match(read(`public/js/${f}.js`), /U\.windowOpen\(\)/, f);
  for (const f of ['bird-other', 'bird-spectro-modal']) assert.match(read(`public/js/${f}.js`), /U\.windowOnTop\(root\.value\)/, f);
});
