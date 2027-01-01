'use strict';
/**
 * 1.150.0: a page that could not read its data says so, the same way everywhere;
 * « rare » is one rule; the wall screens count songs like Today.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const LANGS = ['fr', 'en', 'de', 'nl', 'es', 'it'];

test('every page with data has the common failure note, and none its own', () => {
  const pages = ['overview', 'today', 'detections', 'favorites', 'lifelist', 'rarities', 'recordings', 'species', 'calendar', 'timeline', 'stats', 'biodiversity',
    'comparison', 'phenology', 'migrations', 'weather', 'compare', 'analyses', 'quality', 'models', 'review', 'share', 'report', 'recorders', 'curiosities'];
  for (const p of pages) {
    const html = read(`public/${p}.html`), tags = html.match(/<load-failed [^>]*>/g) || [];
    assert.ok(tags.length, p);
    for (const tag of tags) {
      const call = /@retry="(\w+)/.exec(tag);
      assert.ok(call, `${p}: ${tag}`);
      // What the button calls is given to the page by its setup.
      assert.match(html.slice(html.indexOf('<script>')), new RegExp(`return \\{[^}]*\\b${call[1]}\\b`), `${p}: ${call[1]}`);
    }
  }
  assert.match(read('public/js/bird-vue-core.js'), /app\.component\('load-failed', LoadFailed\)/);
  assert.doesNotMatch(read('public/js/bird-shared.js'), /<span>API unavailable/);
});

test('« rare » is said only of the common rule', () => {
  const RARE = { fr: /\brares?\b|raret/i, en: /\brar(e|ity|ities)\b/i, de: /\bselten(e|er|heit\w*)?\b(?! gehört)/i, nl: /zeldza/i, es: /\brar(a|as|eza\w*)\b/i, it: /\brar(a|e|ità)\b/i };
  const KEYS = ['nav_rarities', 'page_title_rarities', 'rr_period_hint', 'rr_kpi_rare', 'rr_latest', 'rarity_threshold_label', 'rare_species', 'cal_rare_species', 'cal_legend_rare',
    'cal_legend_very_rare', 'cal_label_rare', 'cal_label_very_rare', 'cal_tip_rare', 'cal_tip_very_rare', 'cal_legend_frame'];
  for (const l of LANGS) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of KEYS) assert.doesNotMatch(d[k], RARE[l], `${l} ${k}: ${d[k]}`);
    assert.doesNotMatch(/"hl_rare": "([^"]*)"/.exec(read(`server/i18n/${l}.json`))[1], RARE[l], l);
    for (const k of ['lf_text', 'help_songs', 'help_songs_one_model', 'lb_songs', 'rr_new_among']) assert.ok(d[k], `${l} ${k}`);
    assert.notEqual(d.ll_to_check, d.nav_review, `${l}: a species to confirm is not a song to check`);
  }
});

const base = () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100), Com_Name VARCHAR(100), Confidence FLOAT, File_Name VARCHAR(100), Model VARCHAR(50), Audio_Purged_At INTEGER);
    CREATE VIEW active_detections AS SELECT * FROM detections;
    CREATE TABLE daily_stats (date TEXT, sci_name TEXT, com_name TEXT, count_07 INTEGER);
    ATTACH ':memory:' AS vdb; CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT);
    CREATE TABLE temp.aside_rows (id INTEGER PRIMARY KEY);`);
  return { db, heard: (d, t, s, c = .9, m = 'BirdNET') => db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)').run(d, t, s, 'fr ' + s, c, `${s}-${d}-${t}-${m}.mp3`, m).lastInsertRowid };
};

test('wall screens: the day in songs, two detectors on one song count once, the rejected ones do not', () => {
  const { day } = require('../server/routes/live'), { db, heard } = base();
  heard('2026-12-30', '08:00:00', 'Pica pica'); heard('2026-12-30', '08:00:00', 'Pica pica', .8, 'Perch');
  heard('2026-12-30', '11:30:00', 'Pica pica'); heard('2026-12-30', '11:45:00', 'Turdus merula'); heard('2026-12-30', '11:50:00', 'Parus major', .5);
  heard('2026-12-30', '09:00:00', 'Buteo buteo'); db.exec("INSERT INTO vdb.validations VALUES ('2026-12-30', '09:00:00', 'Buteo buteo', 'rejected')");
  db.prepare('INSERT INTO temp.aside_rows VALUES (?)').run(heard('2026-12-30', '02:00:00', 'Corvus corax'));
  const d = day(db, .7, new Date(2026, 11, 30, 12, 0, 0));
  assert.deepEqual([d.songs, d.lastHour], [3, 2]);
  assert.deepEqual(d.species.map(s => [s.sci, s.n, s.last]), [['Turdus merula', 1, '11:45:00'], ['Pica pica', 2, '11:30:00']]);
  // Twenty past midnight: the last hour started the day before.
  heard('2026-12-30', '23:40:00', 'Strix aluco'); heard('2026-12-31', '00:10:00', 'Strix aluco');
  const n = day(db, .7, new Date(2026, 11, 31, 0, 20, 0));
  assert.deepEqual([n.songs, n.lastHour], [1, 2]);
});

test('migrations: a day heard follows the threshold of the station', () => {
  const { heardDays } = require('../server/routes/migrations'), { db, heard } = base();
  heard('2026-10-01', '10:00:00', 'Grus grus', .75); heard('2026-10-02', '10:00:00', 'Grus grus', .95);
  db.exec("INSERT INTO daily_stats VALUES ('2026-10-01', 'Grus grus', 'Grue', 1), ('2026-10-02', 'Grus grus', 'Grue', 1), ('2026-10-03', 'Grus grus', 'Grue', 0)");
  assert.deepEqual(heardDays(db, .7).get('Grus grus').days, ['2026-10-01', '2026-10-02']);
  assert.deepEqual(heardDays(db, .9).get('Grus grus').days, ['2026-10-02']);
});

test('last thirty days: today and the twenty-nine before, like the statistics', () => {
  assert.match(read('public/lifelist.html'), /daysAgo\(29\)/);
});
