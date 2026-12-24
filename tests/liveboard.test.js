'use strict';
// Wall displays (1.87.0): weather of today found by its date, this hour's
// reading; the day read at each refresh; last detection at the threshold.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const pub = p => fs.readFileSync(path.join(__dirname, '..', 'public', p), 'utf8');

function loadShared(fetchImpl) {
  const window = { addEventListener() {}, location: { pathname: '/birds/' } };
  const ctx = {
    window, BIRD_CONFIG: { apiUrl: '/birds/api' }, console,
    document: { addEventListener() {}, documentElement: {}, querySelector() { return null; } },
    localStorage: { getItem() { return null; }, setItem() {} },
    navigator: {}, performance: { now: () => 0, getEntriesByType: () => [] },
    PerformanceObserver: function () { return { observe() {} }; },
    setTimeout, clearTimeout, fetch: fetchImpl || (async () => ({ ok: false })),
  };
  ctx.self = window;
  vm.createContext(ctx);
  vm.runInContext(pub('js/bird-shared.js'), ctx);
  return window.BIRDASH_UTILS;
}

const DAILY = {
  time: ['2026-11-21', '2026-12-20', '2026-12-21', '2026-12-22'],
  temperature_2m_max: [6.3, 5, 4.2, 7], temperature_2m_min: [-1.1, 1, 3.2, 2],
  precipitation_sum: [0, 1, 3, 0], windspeed_10m_max: [7.2, 10, 12.6, 5],
};
function fakeFetch(hours) {
  const calls = [];
  const f = async url => {
    calls.push(url);
    if (url.includes('/weather?days=1')) return { ok: true, json: async () => ({ daily: DAILY }) };
    const m = url.match(/weather\/at\?date=([\d-]+)&time=(\d\d):00:00/);
    if (m && hours[m[1] + ' ' + m[2]]) return { ok: true, json: async () => hours[m[1] + ' ' + m[2]] };
    return { ok: false, status: 404 };
  };
  f.calls = calls;
  return f;
}

test('weatherToday: today found by its date, not the first day of the month', async () => {
  const U = loadShared(fakeFetch({ '2026-12-21 23': { temp_c: 4.1, wind_kmh: 10.8, weather_code: 3 } }));
  const w = await U.weatherToday('/api', new Date(2026, 11, 21, 23, 40));
  assert.deepEqual({ ...w }, { min: 3.2, max: 4.2, precip: 3, temp: 4.1, wind: 10.8, code: 3 });
});

test('weatherToday: the hour before until this hour is recorded; never yesterday', async () => {
  const f = fakeFetch({ '2026-12-21 22': { temp_c: 4.2, wind_kmh: 12.2, weather_code: 3 } });
  const U = loadShared(f);
  const w = await U.weatherToday('/api', new Date(2026, 11, 21, 23, 5));
  assert.equal(w.temp, 4.2);
  const f2 = fakeFetch({ '2026-12-21 23': { temp_c: 9, wind_kmh: 1, weather_code: 0 } });
  const U2 = loadShared(f2);
  const atMidnight = await U2.weatherToday('/api', new Date(2026, 11, 22, 0, 10));
  assert.equal(atMidnight.temp, undefined, 'the 23:00 reading of the day before is not today');
  assert.equal(atMidnight.max, 7);
});

test('weatherToday: null when nothing can be read', async () => {
  const U = loadShared(async () => ({ ok: false }));
  assert.equal(await U.weatherToday('/api', new Date(2026, 11, 21, 12)), null);
});

test('detectionMoment and wmo helpers', () => {
  const U = loadShared();
  const m = U.detectionMoment('2026-12-21', '23:14:03');
  assert.deepEqual([m.getFullYear(), m.getMonth(), m.getDate(), m.getHours(), m.getMinutes(), m.getSeconds()], [2026, 11, 21, 23, 14, 3]);
  assert.equal(U.detectionMoment('', '10:00:00'), null);
  assert.equal(U.wmoIcon(0), 'sun');
  assert.equal(U.wmoKey(3), 'weather_cloudy');
  assert.equal(U.shortModel('perch_v2_original'), 'Perch v2');
});

test('live board: the day is read at each refresh, the page reloads on a new day or version', () => {
  const html = pub('liveboard.html');
  assert.doesNotMatch(html, /const today = localDateStr\(\);/);
  assert.match(html, /if \(localDateStr\(now\) !== openedOn\) location\.reload\(\);/);
  // Both wall screens reload on a new version, but never under an open clip.
  for (const f of ['liveboard.html', 'dashboard-kiosk.html']) assert.match(pub(f), /BIRDASH\.useStationVersion\(\)/, f);
  assert.match(pub('js/bird-vue-core.js'), /if \(old && !_spectroModal\.open\) location\.reload\(\)/);
  for (const f of ['liveboard.html', 'dashboard-kiosk.html']) assert.match(pub(f), /Q\.lastHourCount\(/, f);
  assert.match(pub('js/bird-queries.js'), /\(Date \|\| ' ' \|\| Time\) >= datetime\('now','-1 hour','localtime'\)/, 'last hour across midnight');
  assert.match(html, /Q\.latestDetection\(CONF\)/);
  assert.doesNotMatch(html, /latestDetectionRaw/);
  assert.match(html, /photoUrl\(r\.Sci_Name, 160\)/);
  assert.match(html, /<spectro-modal><\/spectro-modal>/);
  assert.match(html, /weatherToday\(API\)/);
});

test('mosaic: same weather and threshold fixes', () => {
  const k = pub('dashboard-kiosk.html');
  assert.match(k, /weatherToday\(API\)/);
  assert.doesNotMatch(k, /temperature_2m_max \|\| \[\]\)\[0\]/);
  assert.match(k, /Q\.latestDetection\(BIRD_CONFIG\.defaultConfidence\)/);
});
