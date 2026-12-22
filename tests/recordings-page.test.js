'use strict';
/**
 * Recordings (1.97.0): the best recording of each species, chosen confirmed
 * first, then heard by both models, then by confidence, then the most
 * recent; one row per scientific name; the shared spectrogram view.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// The query, taken from the page itself.
function bestSql() {
  const html = read('public/recordings.html');
  const src = html.slice(html.indexOf('const BEST_SQL'), html.indexOf('ORDER BY m.com`;') + 'ORDER BY m.com`;'.length);
  const ctx = {};
  vm.runInNewContext(src.replace('const BEST_SQL', 'this.BEST_SQL'), ctx);
  return ctx.BEST_SQL("Confidence >= ? AND Date >= ? AND Date <= ? AND File_Name != ''",
                      "d.Confidence >= ? AND d.Date >= ? AND d.Date <= ? AND d.File_Name != ''");
}

function station() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
           CREATE INDEX idx_date_time ON detections(Date, Time);
           CREATE TABLE validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, PRIMARY KEY (date, time, sci_name));
           CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE NOT EXISTS
             (SELECT 1 FROM validations v WHERE v.date = d.Date AND v.time = d.Time AND v.sci_name = d.Sci_Name AND v.status = 'rejected');`);
  const add = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  // Blackbird: Perch at 0.999 alone, and at 0.990 with BirdNET 2 s later.
  add.run('2026-12-01', '08:00:00', 'Turdus merula', 'Merle noir', 0.999, 'perch_v2_original', 'a.mp3');
  add.run('2026-12-02', '08:00:00', 'Turdus merula', 'Merle noir', 0.990, 'perch_v2_original', 'b.mp3');
  add.run('2026-12-02', '08:00:02', 'Turdus merula', 'Merle noir', 0.75, 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', 'c.mp3');
  // Golden Oriole under two spellings, one confirmed at 0.80.
  add.run('2026-12-03', '09:00:00', 'Oriolus oriolus', "Loriot d'Europe", 0.95, 'perch_v2_original', 'd.mp3');
  add.run('2026-12-04', '09:00:00', 'Oriolus oriolus', 'Loriot dEurope', 0.80, 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', 'e.mp3');
  db.prepare("INSERT INTO validations VALUES ('2026-12-04', '09:00:00', 'Oriolus oriolus', 'confirmed')").run();
  // Robin: the surest detection was rejected.
  add.run('2026-12-05', '07:00:00', 'Erithacus rubecula', 'Rougegorge familier', 0.99, 'perch_v2_original', 'f.mp3');
  add.run('2026-12-06', '07:00:00', 'Erithacus rubecula', 'Rougegorge familier', 0.90, 'perch_v2_original', 'g.mp3');
  db.prepare("INSERT INTO validations VALUES ('2026-12-05', '07:00:00', 'Erithacus rubecula', 'rejected')").run();
  return db;
}

test('one row per species, the surest recording, rejected ones left out', () => {
  const rows = station().prepare(bestSql()).all(0.7, '1900-01-01', '2026-12-31', 0.7, '1900-01-01', '2026-12-31', 0.7, '1900-01-01', '2026-12-31', 0.7);
  const by = Object.fromEntries(rows.map(r => [r.Sci_Name, r]));
  assert.equal(rows.length, 3);
  // Heard by both models beats a higher Perch score.
  assert.deepEqual([by['Turdus merula'].File_Name, by['Turdus merula'].agree], ['b.mp3', 1]);
  // Confirmed by hand beats everything, the oriole counted once.
  assert.deepEqual([by['Oriolus oriolus'].File_Name, by['Oriolus oriolus'].ok, by['Oriolus oriolus'].n], ['e.mp3', 1, 2]);
  assert.equal(by['Erithacus rubecula'].File_Name, 'g.mp3');
});

test('the period and the threshold apply to the choice, the other model\'s detection too', () => {
  const rows = station().prepare(bestSql()).all(0.95, '2026-12-01', '2026-12-03', 0.95, '2026-12-01', '2026-12-03', 0.95, '2026-12-01', '2026-12-03', 0.95);
  // BirdNET at 0.75 is under 0.95: no agreement, the higher Perch score wins;
  // the confirmed oriole (0.80) is under the threshold too.
  assert.deepEqual(rows.map(r => [r.Sci_Name, r.File_Name, r.agree]), [['Oriolus oriolus', 'd.mp3', 0], ['Turdus merula', 'a.mp3', 0]]);
});

test('one view, the shared player, no emoji, the reader\'s formats', () => {
  const html = read('public/recordings.html');
  assert.doesNotMatch(html, /gallery-tab|viewTab|toggleClean|drawCleanSpectro|rec-spectro-toolbar/);
  assert.doesNotMatch(html, /\p{Extended_Pictographic}|[▶⏹⬇⏳]/u);
  assert.match(html, /style: 'percent'/);
  assert.match(html, /fmtDate\(r\.Date\)/);
  assert.match(html, /document\.title = /);
  assert.match(html, /history\.replaceState/);
});

test('recordings strings exist in the four languages', () => {
  const keys = ['rc_intro', 'rc_count', 'rc_why', 'rc_sort_quality', 'rc_sort_date', 'rc_sort_conf', 'rc_sort_n', 'rc_two_models',
    'rc_two_models_tip', 'rc_confirmed_tip', 'rc_n_detections', 'rc_one_detection', 'rc_more_on_species', 'rc_stop'];
  for (const l of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of keys) assert.ok(d[k], `${l}: ${k}`);
    assert.ok(!('gallery_tab_library' in d), l);
  }
});
