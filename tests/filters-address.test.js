'use strict';
/**
 * 1.152.0: one control for the period, one way to write the choices of a page in
 * its address, one button to go back to the usual ones.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CORE = 'public/js/bird-vue-core.js', LANGS = require('./helpers/langs');
const PAGES = fs.readdirSync(path.join(ROOT, 'public')).filter(f => f.endsWith('.html'));

function tools(search) {
  const src = read(CORE), i = src.indexOf('  function useFilterPeriod('), j = src.indexOf('  /**\n   * useFilterConfidence', i);
  const location = { pathname: '/birds/x.html', search, hash: '' }, went = [];
  const history = { state: 7, replaceState: (s, _t, u) => went.push(['replace', s, u]), pushState: (s, _t, u) => went.push(['push', s, u]) };
  const ref = value => ({ value }), computed = get => ({ get value() { return get(); } });
  const U = { daysAgo: n => { const d = new Date(Date.UTC(2026, 11, 30 - n)); return d.toISOString().slice(0, 10); }, localDateStr: () => '2026-12-30' };
  const made = new Function('ref', 'computed', 'U', 'useI18n', 'fmtDate', 'location', 'history', src.slice(i, j) + '\nreturn { useFilterPeriod, useChoices, keepInAddress };')(
    ref, computed, U, () => ({ t: k => k }), d => d, location, history);
  return { ...made, ref, went, location };
}
const text = fp => fp.writeQuery(new URLSearchParams()).toString();

test('period: read from the address, written only when it is not the usual one', () => {
  const at = (search, opts = {}) => tools(search).useFilterPeriod(opts);
  let fp = at('');
  assert.deepEqual([fp.period.value, fp.dateFrom.value, fp.dateTo.value, fp.isDefault.value, text(fp)], ['7d', '2026-12-24', '2026-12-30', true, '']);
  fp = at('?p=30d');
  assert.deepEqual([fp.period.value, fp.dateFrom.value, text(fp), fp.since()], ['30d', '2026-12-01', 'p=30d', '2026-12-01']);
  assert.equal(at('?p=all').since(), ''); assert.equal(at('?p=1y').dateFrom.value, '2025-12-31');
  assert.equal(at('?p=6m').period.value, '7d', 'a button the page does not have');
  assert.equal(text(at('?from=2026-05-01&to=2026-05-09')), 'from=2026-05-01&to=2026-05-09');
  fp = at('?date=2026-05-01'); assert.deepEqual([fp.period.value, fp.label.value, text(fp)], ['custom', '2026-05-01', 'from=2026-05-01&to=2026-05-01']);
  // Links written until 1.151 said « range ».
  const quick = { default: '1y', buttons: ['30d', '90d', '1y', 'all'], quickOnly: true };
  assert.equal(at('?range=90d', quick).period.value, '90d'); assert.equal(at('?range=season', { ...quick, default: 'all' }).period.value, '1y');
  assert.equal(at('?from=2026-05-01&to=2026-05-09', quick).period.value, '1y', 'a page that has no dates');
});

test('period: a choice tells the page once, going back to the usual one too', () => {
  let n = 0; const fp = tools('?p=90d').useFilterPeriod({ onChange: () => { n++; } });
  assert.equal(n, 0, 'the address is read without a second loading');
  fp.setPeriod('1d'); assert.deepEqual([n, fp.dateFrom.value, fp.dateTo.value], [1, '2026-12-30', '2026-12-30']);
  fp.setCustomRange('2026-01-01', '2026-01-31'); assert.equal(n, 2);
  fp.reset(); assert.deepEqual([n, fp.period.value], [2, '7d']);
});

test('other choices: known values only, « nothing » can be kept', () => {
  const x = tools('?kind=-&sort=wrong&trend=season'), kind = x.ref('regular'), sort = x.ref('share'), trend = x.ref('year');
  const c = x.useChoices({ kind: [kind, ['regular', 'brief', '']], sort: [sort, ['share', 'name']], trend: [trend, ['year', 'season']] });
  assert.deepEqual([kind.value, sort.value, trend.value], ['', 'share', 'season']);
  assert.equal(c.writeQuery(new URLSearchParams()).toString(), 'kind=-&trend=season'); assert.equal(c.isDefault.value, false);
  c.reset(); assert.deepEqual([kind.value, trend.value, c.isDefault.value], ['regular', 'year', true]);
});

test('address: written when it changes, without losing the state of the page', () => {
  const x = tools('?p=30d');
  x.keepInAddress(new URLSearchParams('p=30d')); assert.deepEqual(x.went, []);
  x.keepInAddress(new URLSearchParams()); x.keepInAddress(new URLSearchParams('a=1'), true);
  assert.deepEqual(x.went, [['replace', 7, '/birds/x.html'], ['push', {}, '/birds/x.html?a=1']]);
});

test('one control, one button, on every page', () => {
  const PERIOD = ['detections', 'review', 'rarities', 'recordings', 'stats', 'biodiversity', 'compare', 'analyses', 'quality', 'models'];
  for (const p of PERIOD) assert.match(read(`public/${p}.html`), /<filter-period [^>]*:f="fp"/, p);
  for (const p of ['detections', 'review', 'rarities', 'recordings', 'stats', 'lifelist', 'favorites', 'today', 'weather', 'purge']) assert.match(read(`public/${p}.html`), /<reset-filters :on="/, p);
  for (const f of PAGES) {
    const html = read('public/' + f);
    assert.doesNotMatch(html, /searchParams\.set\('range'|get\('range'\)/, f);
    assert.doesNotMatch(html, /t\('reset_filter'\)/, f + ': its own button');
  }
  for (const l of LANGS) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of ['1d', '7d', '30d', '90d', '6m', '1y', 'all']) assert.ok(d['quick_' + k], l + k);
    for (const k of ['cmp_period_1y', 'default_btn', 'clear_filter', 'weather_search_reset', 'det_chip_clear_all', 'pg_reset']) assert.ok(!(k in d), `${l}: ${k}`);
  }
});
