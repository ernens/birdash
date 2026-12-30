'use strict';
/**
 * Rarities (1.96.0): rarity over the station's whole history, the period only
 * picks the rare species heard then; figures from the table's own rows;
 * species checked in place with the panel shared with the life list.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('rarity is counted over the whole history, never within the period', () => {
  const html = read('public/rarities.html');
  // Lifetime counts: species_stats at 0.7, every detection otherwise.
  assert.match(html, /FROM species_stats WHERE count_07 BETWEEN 1 AND \?/);
  assert.match(html, /FROM active_detections WHERE Confidence >= \? GROUP BY Sci_Name HAVING n <= \?/);
  // The period is never inside a HAVING (that made a Dunnock "rare" this week).
  assert.doesNotMatch(html, /Date\s*[<>]=\s*\?[^`]*HAVING/);
  // It only keeps the rare species heard then.
  assert.match(html, /AND Sci_Name IN \(\$\{marks\}\) GROUP BY Sci_Name/);
});

test('the figures count the rows of the table', () => {
  const html = read('public/rarities.html');
  assert.match(html, /for \(const r of live\.value\) for \(const k of FILTERS\)/);
  assert.doesNotMatch(html, /first_07\s*>=\s*\?/);
});

test('the default threshold is the station setting', () => {
  assert.match(read('public/rarities.html'), /BIRD_CONFIG\.rarityThreshold/);
});

test('no emoji, numbers and percentages in the reader\'s format', () => {
  for (const f of ['public/rarities.html', 'public/js/bird-species-check.js']) {
    assert.doesNotMatch(read(f), /\p{Extended_Pictographic}|&#x(25B6|2B07|1F50A);/u, f);
  }
  const html = read('public/rarities.html');
  assert.match(html, /const \{ fmtPct, confClass \} = BIRDASH;/);
  assert.doesNotMatch(html, /title="Spectrogramme"/);
});

test('species-check panel: validations through bulk-validate, status rule', () => {
  const src = read('public/js/bird-species-check.js');
  assert.match(src, /BIRDASH\.judge\(/, 'the one way to answer, which tells the menu and the bell');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bird-vue-core.js'), 'utf8'), /bulk-validate`, \{ method: 'POST', headers: U\.authHeaders\(\)/);
  const comps = {};
  const BIRDASH = { registerComponents: app => app };
  vm.runInNewContext(src, { window: { Vue: { ref() {}, watch() {}, onMounted() {} }, BIRDASH }, BIRD_CONFIG: {} });
  BIRDASH.registerComponents({ component: (n, c) => { comps[n] = c; } });
  assert.ok(comps['species-check']);
  assert.equal(BIRDASH.speciesStatus(1, 0), 'check');
  assert.equal(BIRDASH.speciesStatus(3, 0), 'check');
  assert.equal(BIRDASH.speciesStatus(4, 0), '');
  assert.equal(BIRDASH.speciesStatus(1, 1), 'confirmed');
  for (const page of ['public/rarities.html', 'public/lifelist.html']) {
    assert.match(read(page), /js\/bird-species-check\.js/, page);
  }
});

test('eBird regional list: served read-only', () => {
  const ef = require('../server/lib/ebird-frequency');
  assert.deepEqual(ef.regionalList(), { species: [], ts: null });
  assert.match(read('server/routes/data.js'), /pathname === '\/api\/ebird-regional'/);
});

test('rarities strings exist in every language', () => {
  const keys = ['rr_intro', 'rr_filters', 'rr_period_hint', 'rr_threshold_once', 'rr_heard_all', 'rr_heard_period', 'rr_kpi_rare',
    'rr_kpi_once', 'rr_latest', 'rr_listen_spectro', 'rr_table_title', 'rr_col_total', 'rr_col_period', 'rr_sort_last',
    'rr_sort_first', 'rr_sort_fewest', 'rr_sort_conf', 'rr_ebird_tip', 'rr_ebird_hint', 'rr_check', 'rr_mobile_line', 'sc_more'];
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of keys) assert.ok(d[k], `${l}: ${k}`);
    assert.ok(!('never_seen' in d), l);
  }
});

test('a species rejected here leaves the rare count at once', () => {
  assert.match(read('public/rarities.html'), /counts\[k\.f\] : live\.length/);
});
