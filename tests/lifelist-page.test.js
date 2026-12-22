'use strict';
/**
 * Life list (1.95.0): a species whose detections are all rejected leaves
 * the lifetime figures; the page marks species with few detections and no
 * confirmation, searches without accents, and checks a species in place.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

function station() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
           CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
           CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const agg = require('../server/lib/aggregates');
  agg.createTables(db);
  const add = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  add.run('2026-11-24', '08:00:00', 'Branta leucopsis', 'Bernache nonnette', 0.8, 'BirdNET', 'a.mp3');
  add.run('2026-11-24', '08:00:05', 'Turdus merula', 'Merle noir', 0.9, 'BirdNET', 'b.mp3');
  add.run('2026-11-20', '07:00:00', 'Erithacus rubecula', 'Rougegorge familier', 0.9, 'BirdNET', 'c.mp3');
  add.run('2026-11-24', '07:00:00', 'Erithacus rubecula', 'Rougegorge familier', 0.95, 'BirdNET', 'd.mp3');
  agg.rebuildAll(db);
  const reject = (sci, date) => db.prepare(`INSERT INTO temp.rejected_rows SELECT rowid FROM detections WHERE Sci_Name = ? AND Date = ?`).run(sci, date);
  return { db, agg, reject };
}

test('a species whose only detection is rejected leaves species_stats', () => {
  const { db, agg, reject } = station();
  reject('Branta leucopsis', '2026-11-24');
  agg.refreshToday(db, '2026-11-24');
  const names = db.prepare('SELECT sci_name FROM species_stats ORDER BY sci_name').all().map(r => r.sci_name);
  assert.deepEqual(names, ['Erithacus rubecula', 'Turdus merula']);
});

test('a species keeps its other days when one day is rejected', () => {
  const { db, agg, reject } = station();
  reject('Erithacus rubecula', '2026-11-24');
  agg.refreshToday(db, '2026-11-24');
  const r = db.prepare("SELECT count_07, first_07, last_07, days_07 FROM species_stats WHERE sci_name = 'Erithacus rubecula'").get();
  assert.deepEqual([r.count_07, r.first_07, r.last_07, r.days_07], [1, '2026-11-20', '2026-11-20', 1]);
});

test('species left over by rejections made before 1.95.0 are dropped at start', () => {
  const { db, agg, reject } = station();
  reject('Branta leucopsis', '2026-11-24');
  // As before 1.95.0: the day recomputed without the species.
  db.prepare("DELETE FROM daily_stats WHERE date = '2026-11-24' AND sci_name = 'Branta leucopsis'").run();
  assert.deepEqual(agg.dropOrphanSpecies(db), ['Branta leucopsis']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM species_stats WHERE sci_name = 'Branta leucopsis'").get().n, 0);
  assert.match(read('server/server.js'), /aggregates\.dropOrphanSpecies\(dbWrite\)/);
});

test('one validation refreshes the day as a bulk one does', () => {
  const src = read('server/routes/detections.js');
  const one = src.slice(src.indexOf("pathname === '/api/validations') {", src.indexOf("req.method === 'POST' && pathname === '/api/validations'")));
  assert.match(one.slice(0, 3000), /refreshDaysLater\(\[date\], dbWrite\)/);
});

test('life list page: statuses, accents, checks, curve, first recording', () => {
  const html = read('public/lifelist.html');
  // No emoji left in the page.
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);
  // Search without accents.
  assert.match(html, /normalize\('NFD'\)/);
  // A species is "to check" with few detections and nothing confirmed.
  assert.match(html, /const FEW = 3/);
  assert.match(html, /status = 'confirmed'/);
  // Checks go through bulk-validate, with the auth headers.
  assert.match(html, /\/bulk-validate/);
  assert.match(html, /authHeaders\(\)/);
  // Local date for the last 30 days, not UTC.
  assert.doesNotMatch(html, /toISOString\(\)\.slice\(0, 10\)\s*;\s*\n\s*return rows/);
  assert.match(html, /daysAgo\(30\)/);
  // Curve and first recording.
  assert.match(html, /canvasCurve/);
  assert.match(html, /openSpectroModal/);
  // The tab carries the site name.
  assert.match(html, /document\.title = /);
});

test('life list strings exist in the four languages', () => {
  const keys = ['ll_confirmed', 'll_to_check', 'll_to_check_tip', 'll_filter_all', 'll_confirmed_n', 'll_check_title', 'll_curve',
    'll_curve_all', 'll_curve_sure', 'll_listen_first', 'll_first_short', 'll_status_confirmed', 'll_status_check', 'll_nothing_left',
    'll_check_hint', 'll_undo'];
  for (const l of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of keys) assert.ok(d[k], `${l}: ${k}`);
    assert.doesNotMatch(d.ll_sort_first_desc, /^Ajout/);
  }
});
