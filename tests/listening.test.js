'use strict';
/**
 * The listening journal (1.141.0): hours really listened, those the weather
 * covered, and what is not known said so. The counts of detections stay raw.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const L = require('../server/lib/listening');
const { localDateStr } = require('../server/lib/local-date');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const EVENTS = 'CREATE TABLE quality_events (Date TEXT, Hour INTEGER, files_processed INTEGER, PRIMARY KEY (Date, Hour))';
const HOURS = 'CREATE TABLE listening_hours (Date TEXT, Hour INTEGER, Source TEXT, seconds REAL, dropped REAL, files INTEGER, noise_sum REAL, hum_sum REAL, PRIMARY KEY (Date, Hour, Source))';
const span = { since: '2026-05-01 10', now: '2026-05-03 00', length: 45 };

function base({ weather = true } = {}) {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb; ${EVENTS}; ${HOURS}; CREATE TABLE hourly_stats (date TEXT, hour INTEGER, sci_name TEXT, count INTEGER, count_07 INTEGER)`);
  if (weather) db.exec('CREATE TABLE vdb.weather_hourly (date TEXT, hour INTEGER, wind_kmh REAL, precip_mm REAL)');
  const q = db.prepare('INSERT INTO quality_events VALUES (?,?,?)');
  for (let h = 10; h < 24; h++) q.run('2026-05-01', h, 80);
  for (let h = 0; h < 24; h++) if (h < 4 || h > 6) q.run('2026-05-02', h, 80);
  return db;
}

test('an hour is listened, covered by the weather, or not listened to', () => {
  const db = base(), w = db.prepare('INSERT INTO vdb.weather_hourly VALUES (?,?,?,?)');
  w.run('2026-05-02', 0, 5, 0.5); w.run('2026-05-02', 1, 20, 0); w.run('2026-05-02', 2, 25, 3); w.run('2026-05-02', 3, 19.9, 0.4); w.run('2026-05-02', 5, 40, 5);
  const p = L.period(db, '2026-05-01', '2026-05-02', span);
  assert.equal(p.days[0].h, ' '.repeat(10) + 'o'.repeat(14), 'the hours before the first one counted are not said to be missed');
  assert.equal(p.days[1].h, 'rwbo---' + 'o'.repeat(17), 'an hour not listened to is not one of rain');
  assert.deepEqual([p.sum.possible, p.sum.listened, p.sum.disturbed, p.sum.off], [38, 35, 3, 3]);
  assert.deepEqual(L.gaps(p.days[1].h), [{ from: 4, to: 7 }]);
});

test('the hour just ended may not be written yet: it is not said to be missed', () => {
  const p = L.period(base(), '2026-05-02', '2026-05-02', { ...span, now: '2026-05-02 07' });
  assert.equal(p.days[0].h, 'oooo-- ' + ' '.repeat(17));
});

test('heard but not counted: listening for a time that is not known, never a stop', () => {
  const db = base(); db.exec("DELETE FROM quality_events WHERE Date = '2026-05-01' AND Hour > 11 AND Hour <> 16; INSERT INTO hourly_stats VALUES ('2026-05-01', 14, 'a', 1, 0), ('2026-05-03', 6, 'a', 1, 1)");
  const p = L.period(db, '2026-05-01', '2026-05-04', { ...span, now: '2026-05-05 01' });
  assert.equal(p.days[0].h.slice(10), 'oo????o-------', 'the silent hours beside a heard one are not known; after a counted one, they are missed');
  assert.equal(p.days[2].h, '?'.repeat(24), 'no count at all that day: nothing is said to be missed');
  assert.equal(p.days[3].h, '-'.repeat(24));
  assert.deepEqual([p.sum.unknown, p.sum.off, p.sum.possible], [28, 34, 58]);
});

test('without weather nothing is said about rain or wind', () => {
  const p = L.period(base({ weather: false }), '2026-05-02', '2026-05-02', span);
  assert.deepEqual([p.sum.weather, p.sum.disturbed, p.sum.listened], [false, 0, 21]);
});

test('measured by the engine: seconds, levels, the hour of the update counted once', () => {
  const db = base(), m = db.prepare('INSERT INTO listening_hours VALUES (?,?,?,?,?,?,?,?)');
  m.run('2026-05-02', 7, '', 900, 0, 20, -1600, -760); m.run('2026-05-02', 8, 'a', 3500, 0, 10, -700, -400); m.run('2026-05-02', 8, 'b', 100, 0, 1, -10, -10); m.run('2026-05-02', 4, '', 3600, 0, 0, 0, 0);
  const h = L.read(db, '2026-05-02', '2026-05-02', 45);
  assert.deepEqual(h.get('2026-05-02 07'), { s: 3600, noise: -80, hum: -38 });
  assert.equal(h.get('2026-05-02 08').noise, -70, 'two microphones: the one that listened most');
  assert.equal(h.get('2026-05-02 04').noise, null, 'listened, not measured');
  assert.deepEqual(L.levels(h, 'day'), [{ at: '2026-05-02', noise: -75, hum: -39 }]);
  assert.equal(L.levels(h, 'hour').length, 2);
});

test('the cost of a covered hour: against the same month and hour, and only with enough of them', () => {
  const db = base(), w = db.prepare('INSERT INTO vdb.weather_hourly VALUES (?,?,?,?)'), s = db.prepare('INSERT INTO hourly_stats VALUES (?,?,?,1,1)');
  const day = i => `2026-04-${String(i).padStart(2, '0')}`;
  for (let i = 1; i <= 30; i++) for (const h of [8, 9]) {
    const bad = i > 18; w.run(day(i), h, bad ? 30 : 5, 0);
    for (let k = 0; k < (bad ? 2 : 4); k++) s.run(day(i), h, 'sp' + k);
  }
  assert.deepEqual(L.cost(db, span), { hours: 24, from: '2026-04-19', ratio: 0.5 });
  db.exec("DELETE FROM vdb.weather_hourly WHERE date > '2026-04-25'");
  assert.equal(L.cost(db, span), null);
});

async function call(db, url) {
  require('../server/lib/result-cache').clearAll();
  const { handle } = require('../server/routes/listening');
  return new Promise(ok => { const res = { writeHead(c) { this.c = c; }, end(b) { ok({ code: this.c, body: JSON.parse(b) }); } }; assert.ok(handle({ method: 'GET', url }, res, url.split('?')[0], { db })); });
}

test('the routes: month, period, a station that never counted', async () => {
  const db = base();
  const { body } = await call(db, '/api/listening?month=2026-05');
  assert.deepEqual([body.since, body.month, body.first, body.last], ['2026-05-01 10', '2026-05', '2026-05', localDateStr().slice(0, 7)]);
  assert.equal(body.days.length, 31); assert.equal(body.levels.length, 0);
  assert.equal((await call(db, '/api/listening?month=2020-01')).body.month, body.last, 'a month never counted: the last one');
  const p = (await call(db, '/api/listening/period?from=2020-01-01&to=2026-05-02')).body;
  assert.deepEqual([p.from, p.partial], ['2026-05-01', [{ date: '2026-05-02', off: 3 }]]);
  assert.equal((await call(db, '/api/listening/period?from=2026-01-01&to=2026-04-01')).body.sum, null);
  assert.equal((await call(db, '/api/listening/period?from=x')).code, 400);
  const empty = new Database(':memory:'); empty.exec("ATTACH ':memory:' AS vdb");
  assert.deepEqual((await call(empty, '/api/listening')).body, { since: null });
});

test('shown beside the counts, on three pages', () => {
  assert.match(read('public/quality.html'), /<listening-journal>/);
  assert.match(read('public/today.html'), /data-testid="today-listening"/);
  assert.match(read('public/stats.html'), /listening\/period/);
  assert.doesNotMatch(read('server/lib/trends.js') + read('server/lib/today.js'), /listening/, 'no count is corrected with it');
});
