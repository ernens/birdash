'use strict';
/**
 * Weather (1.101.0): the weather compared like with like (same month of the
 * same year, same hour of the day), for the station and each species; species
 * × temperature on the same footing; a search with the ratio to the usual;
 * today's figures hour by hour; no invented forecast of activity.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const fx = require('../server/lib/weather-effects');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** Two months, 24 hours a day. January is cold (frost every other night),
 *  June is warm; rain on some afternoons; a winter thrush in January only,
 *  a robin all year that sings less in the rain, a teal that likes frost. */
function data() {
  const hours = [], dets = [];
  const add = (date, hour, s, n) => dets.push({ d: date, h: hour, s, cn: s, n, sc: n * 0.8 });
  for (const m of ['01', '06']) {
    for (let day = 1; day <= 30; day++) {
      const date = `2025-${m}-${String(day).padStart(2, '0')}`;
      for (let hour = 0; hour < 24; hour++) {
        const frost = m === '01' && hour < 8 && day % 2 === 0;
        const rain = hour >= 14 && hour < 18 && day % 3 === 0;
        hours.push({ date, hour, t: m === '01' ? (frost ? -3 : 4) : 18, p: rain ? 3 : 0, k: 10, c: rain ? 61 : 3 });
        if (hour >= 5 && hour < 20) {
          if (!rain || hour % 2 === 0) add(date, hour, 'Erithacus rubecula', 4);   // half the rainy hours
          if (m === '01') add(date, hour, 'Turdus pilaris', 2);                     // every January hour
        }
        if (frost && hour >= 5) add(date, hour, 'Anas crecca', 1);                 // only frosty dawns
      }
    }
  }
  return { hours, dets };
}

test('like with like: the season is not the weather', () => {
  const { hours, dets } = data();
  const idx = fx.index(hours, dets);
  const cond = Object.fromEntries(fx.conditions(idx).map(c => [c.key, c]));
  // The fieldfare is heard in every January hour, frosty or not: no frost effect.
  const all = [...cond.frost.more, ...cond.frost.less];
  assert.ok(!all.some(x => x.sci === 'Turdus pilaris'), 'a winter visitor is not « more heard by frost »');
  // The teal is heard only on frosty dawns.
  assert.equal(cond.frost.more[0].sci, 'Anas crecca');
  assert.ok(cond.frost.more[0].ratio > 1.8);
  // Rain halves the robin.
  const robin = cond.rain.less.find(x => x.sci === 'Erithacus rubecula');
  assert.ok(robin && Math.abs(robin.ratio - 0.5) < 0.1, JSON.stringify(cond.rain.less));
  assert.ok(cond.rain.station.ratio < 0.9);
  assert.equal(cond.storm.station, null, 'no storm hours: nothing to say');
});

test('species × temperature: only temperatures with enough hours', () => {
  const { hours, dets } = data();
  const tp = fx.temperature(fx.index(hours, dets));
  assert.deepEqual(tp.bins.map(b => b.lo), [-5, 0, 15], 'bins of 5 °C actually met');
  const teal = tp.species.find(s => s.sci === 'Anas crecca');
  assert.ok(teal.cells[0].ratio > 1.5);
});

test('search: filters, detections and ratio to the usual', () => {
  const { hours, dets } = data();
  const idx = fx.index(hours, dets);
  const r = fx.search(idx, { precipMin: 1 });
  assert.equal(r.hours, 4 * 20);
  const robin = r.rows.find(x => x.sci_name === 'Erithacus rubecula');
  assert.ok(robin.ratio < 0.7);
  assert.equal(robin.avg_conf, 80);
  const jan = fx.search(idx, { dateFrom: '2025-01-01', dateTo: '2025-01-31', hourMin: 5, hourMax: 7 });
  assert.equal(jan.hours, 30 * 3);
  assert.equal(fx.search(idx, { codes: new Set([95]) }).hours, 0);
});

function station() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.weather_hourly (date TEXT, hour INTEGER, temp_c REAL, humidity_pct REAL, wind_kmh REAL, wind_dir_deg INTEGER,
      precip_mm REAL, cloud_pct REAL, pressure_hpa REAL, weather_code INTEGER, fetched_at INTEGER, PRIMARY KEY(date, hour));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
    CREATE INDEX idx_date_time ON detections(Date, Time);
    CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
    CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const w = db.prepare('INSERT INTO vdb.weather_hourly VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  for (let h = 0; h < 24; h++) w.run('2025-03-01', h, h < 6 ? -2 : 6, 80, 10, 0, h === 15 ? 2 : 0, 50, 1010, h === 15 ? 61 : 3, 0);
  const d = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  d.run('2025-03-01', '05:10:00', 'Erithacus rubecula', 'Rougegorge familier', 0.9, 'x', 'a');
  d.run('2025-03-01', '07:10:00', 'Erithacus rubecula', 'Rougegorge familier', 0.8, 'x', 'b');
  d.run('2025-03-01', '15:20:00', 'Pica pica', 'Pie bavarde', 0.85, 'x', 'c');
  const r = d.run('2025-03-01', '15:30:00', 'Grus grus', 'Grue cendrée', 0.95, 'x', 'd');
  db.prepare('INSERT INTO rejected_rows VALUES (?)').run(r.lastInsertRowid);
  return db;
}
function call(db, url) {
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    try {
      if (!require('../server/routes/weather-effects').handle({ method: 'GET', url }, res, url.split('?')[0], { db, JSON_CT: {} })) reject(new Error('not handled'));
    } catch (e) { reject(e); }
  });
}

test('GET /api/weather/effects and /api/weather/search', async () => {
  require('../server/lib/result-cache').clearAll();
  const db = station();
  const e = await call(db, '/api/weather/effects?conf=0.7');
  assert.equal(e.status, 200);
  assert.equal(e.body.hours, 24);
  assert.ok(Array.isArray(e.body.conditions) && e.body.temperature);
  const s = await call(db, '/api/weather/search?temp_max=0&conf=0.7');
  assert.equal(s.body.hours, 6);
  assert.deepEqual(s.body.rows.map(r => r.sci_name), ['Erithacus rubecula']);
  const rain = await call(db, '/api/weather/search?precip_min=1');
  assert.deepEqual(rain.body.rows.map(r => r.sci_name), ['Pica pica'], 'the rejected crane is left out');
});

test('the weather service gives today and tomorrow hour by hour', () => {
  const { _trimHourly } = require('../server/lib/weather-prefetch');
  const time = Array.from({ length: 96 }, (_, i) => `t${i}`);
  const out = _trimHourly({ time, precipitation: time.map((_, i) => i) });
  assert.equal(out.time.length, 48);
  assert.equal(out.precipitation[0], 48);
  assert.deepEqual(_trimHourly(undefined), {});
});

test('the page: effects like with like, no invented forecast, every template function given', () => {
  const html = read('public/weather.html');
  assert.match(html, /\/weather\/effects\?/);
  assert.match(html, /\/weather\/search\?/);
  assert.doesNotMatch(html, /pearson|weather_trend|bestConditions/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  const builtins = new Set(['var', 'if', 'map', 'join', 'filter', 'some', 'slice', 'find']);
  const missing = [...called].filter(f => !builtins.has(f) && !new RegExp('\\b' + f + '\\b').test(ret));
  assert.deepEqual(missing, []);
  assert.match(read('server/server.js'), /routes\/weather-effects/);
});
