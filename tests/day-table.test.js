'use strict';
/** Today: the weather above the day, and the table of the species hour by hour. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const pub = p => fs.readFileSync(path.join(__dirname, '..', 'public', p), 'utf8');
const JS = pub('js/bird-day-table.js');

/** The components, with stand-ins for Vue and the shell. */
function load(weather) {
  const parts = {}, app = { component: (n, c) => { parts[n] = c; } };
  const BIRDASH = {
    useI18n: () => ({ t: (k, v) => (v ? k + JSON.stringify(v) : k) }), useSpeciesNames: () => ({ spName: c => c }),
    useFormat: () => ({ fmtTemp: v => v + '°', fmtWind: v => v + ' km/h', fmtNumber: v => String(v) }),
    weatherAt: (d, h) => weather[h] || null, wmoIcon: c => ({ 0: 'sun', 1: 'cloud-sun', 3: 'cloud', 61: 'cloud-rain', 71: 'snowflake' })[c], wmoLabel: (t, c) => 'w' + c, photoUrl: s => s,
  };
  const Vue = { ref: v => ({ value: v }), computed: f => ({ get value() { return f(); } }), nextTick() {}, onBeforeUnmount() {} };
  const window = { BIRDASH, addEventListener() {}, removeEventListener() {} };
  vm.runInNewContext(JS, { Vue, window, document: { activeElement: null } });
  BIRDASH.registerComponents(app);
  return parts;
}
const hours = o => Array.from({ length: 24 }, (_, h) => o[h] || 0);
const DAY = { date: '2026-12-30', today: '2026-12-30', now: '10:20', sunrise: '08:35', sunset: '16:46', moments: 14, listening: { gaps: [{ from: 4, to: 6 }] }, species: [
  { sci: 'Turdus merula', com: 'Merle noir', n: 12, first: '07:10:00', hours: hours({ 7: 11, 9: 1 }) }, { sci: 'Corvus corax', com: 'Grand Corbeau', n: 2, first: '01:00:00', hours: hours({ 1: 2 }) }] };

test('each hour: weather, light, forecast, not listened to', () => {
  const p = load({ 2: { weather_code: 0, temp_c: 3 }, 9: { weather_code: 61, temp_c: 6, precip_mm: 0.2, wind_kmh: 20 }, 12: { weather_code: 0, temp_c: 7 }, 13: { weather_code: null } });
  const h = p['day-weather'].setup({ day: DAY }).hours.value;
  assert.deepEqual([h[2].sky.icon, h[2].sky.kind, h[9].sky.kind, h[12].sky.kind, h[13].sky], ['moon', 'moon', 'rain', 'sun', null]);
  assert.equal(h[9].said, '9 hph_season_sepw61, 6°, 0.2 mm, 20 km/h');
  assert.deepEqual([h[10].ahead, h[11].ahead, /dt_forecast/.test(h[12].said), /dt_forecast/.test(h[9].said)], [false, true, true, false]);
  assert.deepEqual([h[7].light, h[8].light, h[12].light, h[16].light, h[17].light], ['night', 'rise', 'day', 'set', 'night']);
  assert.equal(h.filter(x => x.deaf).map(x => x.h).join(), '4,5');
  assert.equal(load({})['day-weather'].setup({ day: DAY }).any.value, false, 'no weather, no empty row');
  assert.ok(load({})['day-weather'].setup({ day: { ...DAY, date: '2026-12-01', listening: null, sunrise: null } }).hours.value.every(x => !x.ahead && !x.deaf && x.light === 'day'));
});

test('the table: orders, totals of songs and of species, steps of the colour', () => {
  const s = load({})['day-table'].setup({ day: DAY, title: '' }, { emit() {} });
  const order = () => Array.from(s.rows.value, r => r.sci);
  assert.deepEqual(order(), ['Turdus merula', 'Corvus corax']);
  s.sort.value = 'first'; assert.deepEqual(order(), ['Corvus corax', 'Turdus merula']);
  s.sort.value = 'name'; assert.deepEqual(order(), ['Corvus corax', 'Turdus merula']);
  assert.equal(s.totals.value.reduce((a, b) => a + b), DAY.moments); assert.deepEqual([s.totals.value[7], s.kinds.value[7], s.kinds.value[8]], [11, 1, 0]);
  assert.deepEqual([1, 2, 3, 5, 6, 10, 11, 20, 21, 400].map(s.step), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  assert.deepEqual(Array.from(s.legend, l => l.label), ['1–2', '3–5', '6–10', '11–20', '21+']);
});

test('the page: one table, over every state of the day; its texts and icons exist', () => {
  const page = pub('today.html');
  assert.match(page, /<\/template>\n\s*<day-table v-if="table && data"[^>]*@pick="pickHour"/, 'outside the recorded day: the arrows can cross a day without data');
  assert.ok(page.indexOf('bird-weather-chip.js') < page.indexOf('bird-day-table.js'));
  const icons = pub('js/bird-icons.js');
  for (const i of ['sunrise', 'sunset', 'moon', 'cloud', 'cloud-rain', 'snowflake', 'maximize-2', 'sparkles', 'gem', 'chevron-left']) assert.ok(icons.includes(`'${i}':`), i);
  const fr = JSON.parse(pub('i18n/fr.json'));
  for (const [, k] of (JS + page).matchAll(/'(dt_[a-z_]+)'/g)) assert.ok(fr[k] || k === 'dt_sort_', k);
});
