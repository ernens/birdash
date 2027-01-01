'use strict';
// The phone (1.167.0): one header line, one menu, the filters in one window, and a computer left as it was.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PUB = path.join(__dirname, '..', 'public'), read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const core = read('js/bird-vue-core.js'), css = read('css/bird-styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
const bar = core.slice(core.indexOf('const phoneBar = ['), core.indexOf('];', core.indexOf('const phoneBar = [')));
const menu = core.slice(core.indexOf('<div v-if="drawerOpen" class="mob-drawer"'), core.indexOf('<theme-window v-if'));

test('the bar: home, today, what waits to be checked with its number, species, the menu', () => {
  assert.deepEqual([...bar.matchAll(/id: '(\w+)'/g)].map(m => m[1]), ['overview', 'today', 'review', 'species']);
  assert.match(core, /b\.id === 'review' && reviewCount > 0" class="mob-nav-n"/);
  assert.match(css, /\.bell-count \{ display: none; \}/, 'the number once, not twice');
});

test('no page is out of reach: the menu leaves out only what the bar holds', () => {
  assert.match(menu, /navSections\.filter\(s => s\.sectionId !== 'home'\)/);
  const home = read('js/bird-config.js').match(/section: 'nav_sec_home'[\s\S]*?\]\}/)[0];
  for (const [, id] of home.matchAll(/id: '(\w+)'/g)) assert.match(bar, new RegExp(`'${id}'`), id);
});

test('what the header no longer shows on a phone is in the menu', () => {
  for (const id of ['theme', 'lang', 'birdweather', 'bug', 'power', 'auth']) assert.match(menu, new RegExp(`data-testid="menu-${id}"`), id);
  assert.match(menu, /v-dialog="\(\) => \{ drawerOpen = false \}" role="dialog"/, 'Escape closes it, the keyboard stays in it');
});

test('the filters fold in one window, the same on every page that folds them', () => {
  for (const p of ['review', 'detections', 'rarities', 'recordings']) {
    const h = read(p + '.html');
    assert.equal(h.split('<phone-sheet').length, 2, p); assert.match(h, /@close="filtersOpen=false"/, p); assert.match(h, /filtersOpen\b[^;]*= ref\(false\)/, p);
  }
  const sheet = core.slice(core.indexOf('const PhoneSheet'), core.indexOf('const PhoneFold'));
  assert.match(sheet, /<slot v-if="!phone"><\/slot>/, 'on a computer, the filters stand where they did');
  assert.match(sheet, /role="dialog" aria-modal="true"/);
});

test('one width decides, in the script and in the style', () => {
  assert.match(core, /matchMedia\('\(max-width: 768px\)'\)/);
  assert.match(css, /@media \(max-width: 768px\) \{ \.off-phone/);
  // Nothing hidden that the bar or the menu does not give.
  const off = fs.readdirSync(PUB).filter(f => f.endsWith('.html')).flatMap(f => [...read(f).matchAll(/class="[^"]*off-phone[^"]*"[^>]*/g)].map(m => f + ' ' + ((m[0].match(/data-testid="([\w-]+)"/) || [])[1] || (m[0].includes('lead') ? 'lead' : 'caret'))));
  assert.deepEqual(off.sort(), ['detections.html caret', 'favorites.html lead', 'overview.html overview-today', 'rarities.html caret', 'recordings.html caret', 'stats.html stats-refresh']);
});

test('long notes: one line to open, the same words when the detectors changed', () => {
  const h = read('stats.html');
  assert.match(h, /<fold-note v-if="settled && remarks" :title="remarks === 1 \? t\('st_remark_one'\)/);
  assert.match(h, /P\.value\.notes\.changes\.length \? 1 : 0\) \+ \(P\.value \? P\.value\.notes\.outages\.length : 0\)/);
  for (const [p, id] of [['stats', 'st-trends-warn'], ['biodiversity', 'bio-mixed'], ['comparison', 'season-why'], ['analyses', 'groups-detectors']]) assert.match(read(p + '.html'), new RegExp(`<fold-note[^>]*><div class="note" data-testid="${id}"`), p);
});
