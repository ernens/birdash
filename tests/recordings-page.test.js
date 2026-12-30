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
  const ctx = { familySql: require('../server/lib/detectors').familySql };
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
  assert.match(html, /const \{ fmtPct, confClass \} = BIRDASH;/);
  assert.match(html, /fmtDate\(r\.Date\)/);
  assert.match(html, /document\.title = /);
  assert.match(html, /BIRDASH\.keepInAddress\(p\)/);
});

test('recordings strings exist in every language', () => {
  const keys = ['rc_intro', 'rc_count', 'rc_why', 'rc_sort_quality', 'rc_sort_date', 'rc_sort_conf', 'rc_sort_n', 'rc_two_models',
    'rc_two_models_tip', 'rc_confirmed_tip', 'rc_n_detections', 'rc_one_detection', 'rc_more_on_species', 'rc_stop', 'rc_all_year', 'rc_season_one', 'rc_season_range', 'rc_peak', 'rc_season_tip'];
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of keys) assert.ok(d[k], `${l}: ${k}`);
    assert.ok(!('gallery_tab_library' in d), l);
  }
});

test('1.97.1: large photo with its credit, the season, a small spectrogram drawn for the cards on screen', () => {
  const html = read('public/recordings.html');
  assert.match(html, /photoUrl\(r\.Sci_Name, 'large'\)" :alt="spName\(r\.Com_Name, r\.Sci_Name\)" :credit-sci="r\.Sci_Name"/);
  // The season lives in bird-season.js since 1.98.0 (shared with the favourites).
  const season = read('public/js/bird-season.js');
  assert.match(season, /FROM monthly_stats WHERE count_07 > 0 GROUP BY sci_name, m/);
  assert.match(season, /FROM hourly_stats WHERE count_07 > 0 GROUP BY sci_name, hour/);
  assert.match(html, /<season-bars v-if="season\[r\.Sci_Name\]"/);
  assert.match(html, /v-mini-spectro="r\.File_Name"/);
  assert.match(read('public/js/bird-mini-spectro.js'), /new window\.IntersectionObserver/); assert.match(html, /js\/bird-mini-spectro\.js/);
  // Not BirdNET-Pi's 870 KB pictures.
  assert.doesNotMatch(html, /\.mp3\.png/);
});

test('the season is told as the shortest run of months holding the busy ones', () => {
  const BIRDASH = { registerComponents: a => a, useI18n: () => ({}) };
  vm.runInNewContext(read('public/js/bird-season.js'), { window: { Vue: { computed() {} }, BIRDASH } });
  const ctx = { describeSeason: BIRDASH.describeSeason };
  const h = Array(24).fill(0); h[6] = 5;
  // A summer migrant: April to September.
  let s = ctx.describeSeason([0, 0, 2, 40, 90, 100, 80, 60, 30, 5, 0, 0], h);
  assert.deepEqual([s.start, s.len, s.peak], [3, 5, 6]);
  // A winter visitor across the new year: November to February.
  s = ctx.describeSeason([100, 80, 30, 2, 0, 0, 0, 0, 0, 5, 50, 90], h);
  assert.deepEqual([s.start, s.len], [10, 4]);
  // A resident: all year.
  s = ctx.describeSeason([50, 60, 70, 80, 90, 100, 90, 80, 70, 60, 50, 40], h);
  assert.ok(s.len >= 10);
});

test("French: « d'avril », « 8 h »", () => {
  const BIRDASH = { registerComponents: a => a };
  vm.runInNewContext(read('public/js/bird-season.js'), { window: { Vue: { computed() {} }, BIRDASH } });
  const t = (k, p) => ({ rc_season_range: 'Surtout de {from} à {to}', rc_peak: 'pic vers {hour}' }[k] || k).replace(/\{(\w+)\}/g, (_, x) => p[x]);
  assert.equal(BIRDASH.seasonLine({ start: 3, len: 2, peak: 8 }, 'fr-FR', t), "Surtout d'avril à juin · pic vers 8 h");
  assert.equal('Surtout de avril à juin'.replace(/\bde ([aeiouéèêh])/gi, "d'$1"), "Surtout d'avril à juin");
  assert.equal('Surtout de mars à octobre'.replace(/\bde ([aeiouéèêh])/gi, "d'$1"), 'Surtout de mars à octobre');
});

test('1.97.2: the whole bird, never cropped', () => {
  const html = read('public/recordings.html');
  assert.match(html, /\.rc-hero-img, \.rc-hero-img img \{[^}]*object-fit: contain/);
  assert.doesNotMatch(html, /\.rc-hero-img[^{]*\{[^}]*object-fit: cover/);
});

test('1.97.3: bands filled with the same photo blurred, on the pages already redone; spectrograms lined up', () => {
  const core = read('public/js/bird-vue-core.js');
  assert.match(core, /blurFill: \{ type: Boolean, default: false \}/);
  assert.match(core, /<img v-if="blurFill && imgSrc && !errored && loaded" class="img-fill" :src="imgSrc" alt="" aria-hidden="true">/);
  const css = read('public/css/bird-styles.css');
  assert.match(css, /\.img-wrap--fill \{ isolation: isolate; \}/);
  assert.match(css, /\.img-wrap--fill img\.img-fill \{[^}]*z-index: -1;[^}]*filter: blur\(18px\)/);
  for (const [page, n] of [['recordings.html', 1], ['species.html', 2], ['liveboard.html', 1], ['dashboard-kiosk.html', 2]]) {
    assert.equal((read('public/' + page).match(/<bird-img [^>]*blur-fill>/g) || []).length, n, page);
  }
  assert.match(read('public/recordings.html'), /\.rc-body \.rc-spectro \{ margin-top: auto; \}/);
});
