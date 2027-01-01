'use strict';
// What the look at every page of 1 January 2027 found, so that it does not come back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.join(__dirname, '..', 'public'), read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const pages = fs.readdirSync(PUB).filter(f => f.endsWith('.html')), parts = fs.readdirSync(path.join(PUB, 'settings')).map(f => 'settings/' + f);
const scripts = fs.readdirSync(path.join(PUB, 'js')).filter(f => /^bird.*\.js$/.test(f)).map(f => 'js/' + f);
const css = read('css/bird-styles.css').replace(/\/\*[\s\S]*?\*\//g, '');

test('the result of the model on trial is not caught by the style of another part', () => {
  // `.tr` named both: the card was cut to the 54 px of the trace of the sound.
  assert.doesNotMatch(css, /\.tr(?=[\s,{:)])/);
  assert.match(read('js/bird-trial.js'), /class="card tr"/);
  assert.match(css, /\.sound-trace \{ --tr-h: 54px/); assert.match(read('js/bird-vue-core.js'), /class="sound-trace"/);
});

test('a class that fixes a height serves one component', () => {
  const fixed = [...css.matchAll(/(?:^|[},])\s*\.([a-z][\w-]*)\s*\{([^}]*)\}/g)].filter(m => /(^|[;\s])height:/.test(m[2]) && /overflow:\s*hidden/.test(m[2])).map(m => m[1]);
  assert.ok(fixed.includes('sound-trace'));
  for (const c of fixed) assert.ok(c.length > 3, `.${c}: too short a name for a style that cuts what it holds`);
});

test('no question in the grey window of the browser', () => {
  for (const f of [...pages, ...parts, ...scripts]) assert.doesNotMatch(read(f), /(^|[^.\w])(window\.)?(confirm|alert|prompt)\(/m, f);
  const asked = read('settings.html').match(/BIRDASH\.ask\(/g);
  assert.equal(asked.length, 10); assert.match(read('js/bird-setup-wizard.js'), /!await BIRDASH\.ask\(/);
  for (const m of read('settings.html').matchAll(/(.{0,12})BIRDASH\.ask\(/g)) assert.match(m[1], /await $|\|\| $/, 'without await, the answer is always yes');
  const core = read('js/bird-vue-core.js');
  assert.match(core, /role="alertdialog"[^>]*data-testid="ask-window"/); assert.match(core, /data-first @click="asked\.answer\(false\)"/, 'Enter does not delete');
});

test('dates in words: « 1er », and the names of the months of each language', () => {
  const w = { document: { addEventListener() {}, documentElement: { lang: 'fr' } }, localStorage: { getItem: () => null }, location: { search: '' }, addEventListener() {} };
  const ctx = vm.createContext({ window: w, ...w, BIRD_CONFIG: {}, URLSearchParams, console, setTimeout, Date, Intl });
  const src = read('js/bird-shared.js'), i = src.indexOf('  const monthInText ='), j = src.indexOf('  /**', src.indexOf('const dayMonth ='));
  const U = vm.runInContext(`(() => { ${src.slice(i, j)}; return { dateWords, dayMonth, dayNo }; })()`, ctx);
  const d = (n, l, o = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) => U.dateWords(new Date(2027, 0, n, 12), l, o);
  assert.equal(d(1, 'fr'), 'vendredi 1er janvier 2027'); assert.equal(d(21, 'fr'), 'jeudi 21 janvier 2027'); assert.equal(d(11, 'fr', { day: 'numeric', month: 'long' }), '11 janvier');
  assert.equal(d(1, 'fr', { day: 'numeric', month: 'short' }), '1er janv.'); assert.equal(d(1, 'de', { day: 'numeric', month: 'long' }), '1. Januar');
  const fr = JSON.parse(read('i18n/fr.json'));
  assert.equal(U.dayMonth(1, 5, fr.months_short, 'fr'), '1er\u00a0juin'); assert.equal(U.dayMonth(1, 5, ['', '', '', '', '', 'Jun'], 'en'), '1\u00a0Jun');
  assert.deepEqual(fr.months_short.slice(5, 8), ['Juin', 'Juil', 'Août']);
  assert.ok(!Object.values(fr).some(v => typeof v === 'string' && /\b1ère/.test(v)), 'première s’abrège « 1re »');
  // A day with its month in letters goes through them, on every page.
  for (const f of [...pages, ...scripts.filter(x => !/bird-shared/.test(x))]) assert.doesNotMatch(read(f), /toLocaleDateString\([^)]*day: ?'numeric'[^)]*month: ?'(long|short)'/, f);
});

test('what comes under a part being read waits for it, and always comes', () => {
  assert.match(css, /\.waits \{ visibility: hidden; \}/);
  for (const f of ['today', 'system', 'rarities', 'calendar', 'weather']) assert.match(read(f + '.html'), /waits: /, f);
  const stats = read('stats.html');
  assert.ok(stats.indexOf('kpi-grid-6') < stats.indexOf('st-period-note'), 'the figures come before the notes about them');
  assert.match(stats, /ear, settled, earText/, 'given to the template: without it the charts stay hidden'); assert.match(read('today.html'), /usual, known, heardLine/);
  assert.match(stats, /catch\(\(\) => null\)\.then\(d => \{ if \(epoch === _loadEpoch\) \{ ear\.value = d; settled\.value = true; \} \}\)/, 'also when the listening cannot be read');
});

test('Supervision writes its figures as the other pages', () => {
  const s = read('system.html');
  assert.doesNotMatch(s, /Dashboard API|toFixed\(1\) \+ 's'/);
  assert.equal((s.match(/WHERE Date=\? AND Confidence >= \?/g) || []).length, 2, 'today and yesterday count from the threshold shown');
});

test('every page of the menu has a name in every language, never its bare id', () => {
  const core = read('js/bird-vue-core.js'), menu = read('js/bird-config.js');
  const block = n => Object.fromEntries([...core.match(new RegExp(`const ${n} = \\{([\\s\\S]*?)\\n  \\};`))[1].matchAll(/'?([\w-]+)'?:\s*'(\w+)'/g)].map(m => [m[1], m[2]]));
  const names = block('NAV_KEYS'), titles = block('_PAGE_TITLE_KEYS');
  const items = [...menu.matchAll(/\{ id: '([\w-]+)',[^}]*file: '([\w-]+)\.html'/g)];
  assert.ok(items.length > 20);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`i18n/${l}.json`));
    for (const [, id, file] of items) { assert.ok(d[names[id]], `menu, ${l}: ${id}`); assert.ok(d[titles[file]], `tab, ${l}: ${file}`); }
  }
});

test('the icons of the header share one square', () => {
  assert.match(css, /\.hdr-bug-btn, \.hdr-power-btn, \.bell-btn \{[^}]*width: 32px; height: 32px; padding: 0/);
  for (const c of ['hdr-bug-btn', 'hdr-power-btn', 'bell-btn']) assert.doesNotMatch(css, new RegExp(`(^|\\})\\s*\\.${c} \\{[^}]*(padding|width|height):`), c);
});

test('an icon of the header is red only when something is wrong, and all light up alike', () => {
  const rest = css.match(/\.hdr-bug-btn, \.hdr-power-btn, \.bell-btn \{([^}]*)\}/)[1];
  assert.doesNotMatch(rest, /--danger|--warning|red/);
  assert.match(css, /\.hdr-bug-btn:hover, \.hdr-power-btn:hover, \.bell-btn:hover \{/);
  for (const c of ['hdr-bug-btn', 'hdr-power-btn', 'bell-btn']) assert.doesNotMatch(css, new RegExp(`(^|\\})\\s*(\\[data-theme[^{,]*)?\\.${c}:hover \\{`), `${c}: a hover of its own`);
});

test('the name of the station leads to the home page, and is one stop of the keyboard', () => {
  const core = read('js/bird-vue-core.js');
  assert.match(core, /<a href="overview\.html" class="brand-name"[^>]*data-testid="header-home">\{\{brandName\}\}<\/a>/);
  assert.match(core, /<a href="overview\.html" class="brand-home" tabindex="-1" aria-hidden="true">/, 'the picture says nothing more');
});

test('nothing left to check: what else there is to listen to, and only what there is', () => {
  const r = read('review.html');
  assert.match(r, /v-else-if="over"[^>]*data-testid="review-over"/);
  assert.match(r, /js\/bird-species-check\.js/, 'the species to confirm are counted by the shared tool');
  for (const l of require('./helpers/langs')) { const d = JSON.parse(read(`i18n/${l}.json`)); for (const k of ['rv_more', 'rv_more_period', 'rv_more_all', 'rv_more_low', 'rv_more_species', 'rv_more_aside', 'rv_page_done', 'rv_go_on', 'fold_detectors']) assert.ok(d[k], `${l}: ${k}`); }
});
