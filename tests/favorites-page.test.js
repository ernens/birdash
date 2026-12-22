'use strict';
/**
 * Favourites (1.98.0): each favourite's last detection (date and time of the
 * detection itself) and totals at the station's threshold, by scientific
 * name; cards with photo, state, season and listening; adding from the page,
 * removing with undo; the « favourite back » alert pointed at.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { localDateStr } = require('../server/lib/local-date');

function station() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
           CREATE INDEX idx_date_sci ON detections(Date, Sci_Name);
           CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
           CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);
           CREATE TABLE favorites (com_name TEXT PRIMARY KEY, sci_name TEXT, added_at TEXT DEFAULT (datetime('now')));`);
  const add = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  const today = localDateStr();
  // Robin: late detections on an older day, the last one today at 17:19.
  add.run('2026-12-01', '23:59:15', 'Erithacus rubecula', 'Rougegorge familier', 0.95, 'perch', 'a.mp3');
  add.run(today, '17:19:28', 'Erithacus rubecula', 'Rougegorge familier', 0.91, 'perch', 'b.mp3');
  add.run(today, '06:10:00', 'Erithacus rubecula', 'Rougegorge familier', 0.88, 'perch', 'c.mp3');
  // Bullfinch: last detection above the threshold on 12-17, one under it on 12-21.
  add.run('2026-12-17', '16:08:38', 'Pyrrhula pyrrhula', 'Bouvreuil pivoine', 0.85, 'birdnet', 'd.mp3');
  add.run('2026-12-21', '23:50:28', 'Pyrrhula pyrrhula', 'Bouvreuil pivoine', 0.55, 'birdnet', 'e.mp3');
  require('../server/lib/aggregates').createTables(db);
  require('../server/lib/aggregates').rebuildAll(db);
  db.prepare('INSERT INTO favorites (com_name, sci_name) VALUES (?, ?)').run('Rougegorge familier', 'Erithacus rubecula');
  // Saved by an older version without its scientific name.
  db.prepare('INSERT INTO favorites (com_name, sci_name) VALUES (?, ?)').run('Bouvreuil pivoine', '');
  db.prepare('INSERT INTO favorites (com_name, sci_name) VALUES (?, ?)').run('Loriot d\'Europe', 'Oriolus oriolus');
  return { db, today };
}

function call(db, url, conf = {}) {
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(body) { resolve({ status: this.status, body: JSON.parse(body) }); } };
    const ctx = { db, dbWrite: db, JSON_CT: { 'Content-Type': 'application/json' }, requireAuth: () => true,
      parseBirdnetConf: async () => conf, readJsonFile: () => null };
    try {
      const handled = require('../server/routes/data').handle({ method: 'GET', url }, res, url.split('?')[0], ctx);
      if (!handled) reject(new Error('not handled'));
    } catch (e) { reject(e); }
  });
}

test('the last detection is the detection itself, at the threshold, by scientific name', async () => {
  const { db, today } = station();
  const { status, body } = await call(db, '/api/favorites/stats?conf=0.7');
  assert.equal(status, 200);
  const by = Object.fromEntries(body.favorites.map(f => [f.com_name, f]));
  const robin = by['Rougegorge familier'];
  assert.deepEqual([robin.last_date, robin.last_time, robin.last_file, robin.today_detections, robin.total_detections],
    [today, '17:19:28', 'b.mp3', 2, 3]);
  const bull = by['Bouvreuil pivoine'];
  assert.equal(bull.sci_name, 'Pyrrhula pyrrhula');               // found through its common name
  assert.deepEqual([bull.last_date, bull.last_time, bull.total_detections], ['2026-12-17', '16:08:38', 1]);
  const oriole = by["Loriot d'Europe"];
  assert.deepEqual([oriole.total_detections, oriole.last_date, oriole.today_detections], [0, null, 0]);
  assert.deepEqual(body.stats, { total: 3, today_detections: 2, active_today: 1 });
  assert.equal(body.notify_favorites, false);
});

test('another threshold reads the detections; the alert setting is told', async () => {
  const { db } = station();
  const { body } = await call(db, '/api/favorites/stats?conf=0.5', { NOTIFY_FAVORITES: '1' });
  const bull = body.favorites.find(f => f.com_name === 'Bouvreuil pivoine');
  assert.deepEqual([bull.last_date, bull.last_time, bull.total_detections], ['2026-12-21', '23:50:28', 2]);
  assert.equal(body.conf, 0.5);
  assert.equal(body.notify_favorites, true);
  // A threshold out of range falls back to 0.7.
  assert.equal((await call(db, '/api/favorites/stats?conf=7')).body.conf, 0.7);
});

test('page: cards with photo, state, season and listening; add; remove with undo', () => {
  const html = read('public/favorites.html');
  assert.match(html, /\/favorites\/stats\?conf=\$\{encodeURIComponent\(conf\)\}/);
  assert.match(html, /photoUrl\(f\.sci_name, 'large'\)" :alt="f\.com_name" :credit-sci="f\.sci_name" class="fv-hero-img" blur-fill/);
  assert.match(html, /<season-bars v-if="season\[f\.sci_name\]"/);
  assert.match(html, /js\/bird-season\.js/);
  assert.match(html, /weather-chip v-if="f\.last_time" :date="f\.last_date" :time="f\.last_time"/);
  assert.match(html, /BIRDASH\.openSpectroModal\(\{ fileName: f\.last_file/);
  // Adding among the species heard; removing after a delay, undone or sent on leaving.
  assert.match(html, /FROM species_stats WHERE count_07 > 0/);
  assert.match(html, /const UNDO_MS = 8000/);
  assert.match(html, /keepalive: !!keepalive/);
  assert.match(html, /addEventListener\('pagehide', onLeave\)/);
  // The resync of old favourites signs its requests and speaks the reader's language.
  assert.match(html, /method: 'POST', headers: authHeaders\(\),\s*body: JSON\.stringify\(\{ action: 'add'/);
  assert.doesNotMatch(html, /favori\(s\) synchronisé/);
  assert.match(html, /settings\.html#notif/);
  assert.match(html, /normalize\('NFD'\)/);
  assert.doesNotMatch(html, /[★⚠]|\p{Extended_Pictographic}/u);
});

test('favourites strings exist in the four languages', () => {
  const keys = ['fv_intro', 'fv_today_n', 'fv_yesterday', 'fv_days_ago', 'fv_never', 'fv_never_added', 'fv_last', 'fv_first', 'fv_add_btn',
    'fv_add_ph', 'fv_add_none', 'fv_removed', 'fv_notify_off', 'fv_notify_link', 'fv_notify_on', 'fv_notify_settings', 'fv_sync_done',
    'fv_sync_failed', 'fv_empty'];
  for (const l of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of keys) assert.ok(d[k], `${l}: ${k}`);
    assert.ok(!('fav_last_activity' in d), l);
  }
});
