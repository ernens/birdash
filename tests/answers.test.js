'use strict';
// The history of the answers (server/lib/answers.js) and its routes: one row
// added per answer, a step back gives what stood before, an answer is about a
// detection of the station, and the name of the account stays inside.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const A = require('../server/lib/answers');
const { startStation, addDetections } = require('./helpers/station');

const open = () => {
  const db = new Database(':memory:');
  db.exec("CREATE TABLE validations (date TEXT, time TEXT, sci_name TEXT, status TEXT DEFAULT 'unreviewed', notes TEXT DEFAULT '', updated_at TEXT, heard TEXT, PRIMARY KEY(date, time, sci_name))");
  db.exec(A.SCHEMA);
  return db;
};
const D = { date: '2026-05-01', time: '06:00:00', sci_name: 'Turdus merula' };
const stands = db => db.prepare('SELECT status, notes, heard, updated_at FROM validations WHERE date = ? AND time = ? AND sci_name = ?').get(D.date, D.time, D.sci_name) || null;

test('going back gives the answer before, with its date and its tag, then nothing', () => {
  const db = open();
  A.give(db, [D], { status: 'confirmed', notes: 'calibration' });
  db.exec("UPDATE validations SET updated_at = '2026-05-02 10:00:00'");
  A.give(db, [D], { status: 'rejected', heard: 'Turdus philomelos' });
  assert.deepEqual([stands(db).status, stands(db).notes, stands(db).heard], ['rejected', 'calibration', 'Turdus philomelos'], 'the tag of the draw is kept');
  assert.deepEqual(A.undo(db, [D]), [{ status: 'confirmed', heard: '' }]);
  assert.deepEqual(stands(db), { status: 'confirmed', notes: 'calibration', heard: null, updated_at: '2026-05-02 10:00:00' });
  assert.deepEqual(A.undo(db, [D]), [{ status: '', heard: '' }], 'a second step goes further back, not forward again');
  assert.equal(stands(db), null);
  assert.deepEqual(A.undo(db, [D]), [{ status: '', heard: '' }], 'nothing left to take back');
  assert.deepEqual(A.history(db, D).map(x => [x.status, x.undo]), [['', true], ['confirmed', true], ['rejected', false], ['confirmed', false]]);
  // Another bird, taken back to another bird.
  A.give(db, [D], { status: 'rejected', heard: 'Turdus philomelos' }); A.give(db, [D], { status: 'confirmed' });
  assert.deepEqual(A.undo(db, [D]), [{ status: 'rejected', heard: 'Turdus philomelos' }]);
});

test('one click: the same number and the same second for all, the songs counted, not the rows', () => {
  const db = open(), rows = [D, { ...D, time: '06:00:03' }, { ...D, time: '08:00:00' }, { ...D, sci_name: 'Pica pica' }];
  A.give(db, rows, { status: 'confirmed', who: 'ann', page: 'review', played: d => d.time < '07' });
  const all = db.prepare('SELECT * FROM answers ORDER BY id').all();
  assert.deepEqual([new Set(all.map(r => r.click)).size, all[0].click, new Set(all.map(r => r.at)).size], [1, all[0].id, 1]);
  assert.deepEqual(all.map(r => [r.songs, r.played, r.who, r.page]), [[3, 1, 'ann', 'review'], [3, 1, 'ann', 'review'], [3, 0, 'ann', 'review'], [3, 1, 'ann', 'review']]);
  assert.equal(new Set(db.prepare('SELECT updated_at FROM validations').pluck().all()).size, 1, 'listens.js and share.js tell a batch by it');
});

test('the answers from before enter once; those changed by an older version too', () => {
  const db = open(), put = db.prepare('INSERT OR REPLACE INTO validations (date, time, sci_name, status, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  put.run(D.date, D.time, D.sci_name, 'confirmed', 'calibration', '2026-05-02 10:00:00'); put.run(D.date, '07:00:00', D.sci_name, 'rejected', '', null);
  assert.equal(A.catchUp(db), 2); assert.equal(A.catchUp(db), 0, 'nothing twice');
  assert.deepEqual(A.history(db, D), [{ at: '2026-05-02T10:00:00Z', who: '', status: 'confirmed', heard: '', random: true, before: true, page: '', songs: null, played: null, undo: false }]);
  assert.deepEqual(A.undo(db, [D]), [{ status: '', heard: '' }]);
  put.run(D.date, D.time, D.sci_name, 'rejected', '', '2026-05-03 10:00:00'); db.prepare("DELETE FROM validations WHERE time = '07:00:00'").run();
  // A step back before the history knows: the row goes, nothing false returns.
  const other = open(); other.prepare("INSERT INTO validations VALUES (?, ?, ?, 'rejected', '', '2026-05-03 10:00:00', NULL)").run(D.date, D.time, D.sci_name);
  assert.deepEqual(A.undo(other, [D]), [{ status: '', heard: '' }]); assert.equal(stands(other), null);
  assert.equal(A.catchUp(db), 2); assert.equal(A.catchUp(db), 0);
  assert.deepEqual(A.history(db, { ...D, time: '07:00:00' }).map(x => [x.status, x.undo]), [['', true], ['rejected', false]]);
});

test('the routes: known detections only, what stands is told, the sound played, the name kept in', async t => {
  const port = 17496, station = await startStation(port); t.after(() => station.stop());
  addDetections(station, [{ ...D, file: 'a.mp3' }, { ...D, time: '06:00:03', file: 'b.mp3' }, { ...D, time: '09:00:00', file: 'c.mp3' }]);
  const B = `http://127.0.0.1:${port}/api`, H = { 'Content-Type': 'application/json' };
  const say = async (detections, status, more = {}, headers = H) => { const r = await fetch(B + '/bulk-validate', { method: 'POST', headers, body: JSON.stringify({ detections, status, ...more }) }); return [r.status, await r.json()]; };
  const told = async (d = D, q = '') => (await (await fetch(`${B}/answers?date=${d.date}&time=${d.time}&sci=${encodeURIComponent(d.sci_name)}${q}`)).json()).answers;
  const none = { ...D, sci_name: 'Nemo nullus' };
  assert.deepEqual((r => [r[0], r[1].code])(await say([none], 'confirmed')), [404, 'unknown_detection']);
  assert.equal((await fetch(B + '/validations', { method: 'POST', headers: H, body: JSON.stringify({ date: D.date, time: D.time, sciName: none.sci_name, status: 'confirmed' }) })).status, 404);
  assert.deepEqual((await say([none, D], 'doubtful'))[1], { ok: true, count: 1, now: { status: 'doubtful', heard: '' } }, 'the others are answered');
  const late = { ...D, time: '09:00:00' };
  assert.equal((await say([{ ...D, time: '06:00:03' }, D, late], 'confirmed', { page: 'review', played: ['b.mp3'] }))[1].count, 3);
  assert.deepEqual([(await told())[0].played, (await told(late))[0].played, (await told())[0].songs, (await told())[0].page], [true, false, 2, 'review'], 'a song is heard by any of its clips');
  assert.equal((await told({ ...D, time: '00:00:00' }, '&file=b.mp3')).length, 1, 'found by its clip');
  assert.deepEqual((await say([D], 'unreviewed'))[1].now, { status: 'doubtful', heard: '' });
  assert.equal((await say([D, late], 'unreviewed', { page: '../x' }))[1].now.status, ''); assert.equal((await told())[0].page, '');
  const rows = await (await fetch(B + '/validations?date=' + D.date)).json(); assert.deepEqual(rows.map(r => r.time), ['06:00:03']);
  assert.equal((await fetch(B + '/query', { method: 'POST', headers: H, body: JSON.stringify({ sql: 'SELECT COUNT(*) FROM vdb.answers' }) })).status, 200, 'open station');
});

test('a visitor who only reads never gets the name of the account', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('server/routes/detections.js'), /named = effectiveMode\(\) === 'off' \|\| !!req\.user;/);
  assert.match(read('server/routes/data.js'), /\\banswers\\b\/i\.test\(sql\) && effectiveMode\(\) !== 'off' && !req\.user/);
  // Every page takes back through judge(), and shows what stands then.
  for (const f of ['today.html', 'dashboard.html', 'overview.html', 'js/bird-species-check.js']) assert.match(read('public/' + f), /said\.now\.status/, f);
  for (const f of ['analyses.html', 'models.html', 'comparison.html', 'biodiversity.html']) assert.match(read('public/' + f), /const \{ now \} = await save\(s, x, 'unreviewed'\)/, f);
  for (const f of ['js/bird-spectro-modal.js', 'js/bird-review-sheet.js', 'js/bird-other.js', 'js/bird-vue-core.js']) assert.match(read('public/' + f), /clipPlayed\(/, f);
});
