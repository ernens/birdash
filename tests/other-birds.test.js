'use strict';
/** « Another bird »: what the models propose, and where the species heard counts. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const O = require('../server/lib/other-birds'), S = require('../server/lib/share'), N = require('../server/lib/bird-names');
const { startStation, addDetections } = require('./helpers/station');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('several detectors first, then the surest; four at most', () => {
  const B = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', P = 'perch_v2_original', V = 'BirdNET_V3.0_Global_12K_FP16_pruned';
  const l = O.merge([{ name: B, heard: [['A a', .3], ['B b', .95]] }, { name: P, heard: [['A a', .92], ['C c', .4], ['D d', .3]] }, { name: V, heard: [['A a', .7], ['C c', .2], ['E e', .15]] }]);
  assert.deepEqual(l.map(x => x.sci), ['A a', 'C c', 'B b', 'D d']);
  assert.deepEqual(l[0].by.map(x => [x.model, x.conf]), [[P, .92], [V, .7], [B, .3]]);
  assert.deepEqual(O.merge([{ name: B, heard: [] }]), []);
});

function base() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence REAL, File_Name, Model, Audio_Purged_At);
    CREATE TABLE vdb.validations (date, time, sci_name, status, notes, updated_at, heard, PRIMARY KEY (date, time, sci_name));
    CREATE TABLE vdb.shared (date, sci_name, time, at, PRIMARY KEY (date, sci_name));
    CREATE TEMP VIEW active_detections AS SELECT * FROM detections d WHERE NOT EXISTS (SELECT 1 FROM vdb.validations v WHERE v.status = 'rejected' AND v.date = d.Date AND v.time = d.Time AND v.sci_name = d.Sci_Name);`);
  const row = (date, time, sci, conf, model) => db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)').run(date, time, sci, 'fr ' + sci, conf, `${sci}-${time}-${model}.mp3`, model);
  const say = (date, time, sci, status, at, heard = null) => db.prepare("INSERT OR REPLACE INTO vdb.validations VALUES (?,?,?,?,'',?,?)").run(date, time, sci, status, at, heard);
  return { db, row, say };
}

test('songs recognised by ear: one a song, with its best sound; an answer that changed is gone', () => {
  const { db, row, say } = base();
  row('2026-12-10', '10:00:00', 'Passer montanus', .64, 'perch'); row('2026-12-10', '10:00:03', 'Passer montanus', .8, 'birdnet');
  say('2026-12-10', '10:00:00', 'Passer montanus', 'rejected', 'a', 'Passer domesticus'); say('2026-12-10', '10:00:03', 'Passer montanus', 'rejected', 'a', 'Passer domesticus');
  row('2026-12-11', '10:00:00', 'Passer montanus', .7, 'perch'); say('2026-12-11', '10:00:00', 'Passer montanus', 'rejected', 'b', '?');
  row('2026-12-12', '10:00:00', 'Passer montanus', .7, 'perch'); say('2026-12-12', '10:00:00', 'Passer montanus', 'rejected', 'c');
  const l = O.songs(db);
  assert.deepEqual(l.map(s => [s.sci, s.date, s.time, s.said, s.conf]), [['Passer domesticus', '2026-12-10', '10:00:03', 'Passer montanus', .8]]);
  assert.deepEqual([O.songs(db, 'Passer domesticus').length, O.songs(db, 'Pica pica').length], [1, 0]);
  assert.deepEqual(O.instead(db, 'Passer montanus'), [{ sci: '?', n: 1 }, { sci: 'Passer domesticus', n: 1 }]);
  say('2026-12-10', '10:00:00', 'Passer montanus', 'confirmed', 'd'); say('2026-12-10', '10:00:03', 'Passer montanus', 'confirmed', 'd');
  assert.deepEqual(O.songs(db), []);
});

test('Share: an observation of the species heard, behind one its detector named', () => {
  const { db, row, say } = base();
  const opts = { from: '2026-12-01', to: '2026-12-31', conf: .7, rules: { rules: { nocturnal_day: { enabled: true, species: ['Strix aluco'] } } }, lat: 50.85, lon: 4.35, calendar: null };
  row('2026-12-10', '10:00:00', 'Passer montanus', .64, 'perch'); say('2026-12-10', '10:00:00', 'Passer montanus', 'rejected', 'a', 'Passer domesticus');
  row('2026-12-10', '11:00:00', 'Pica pica', .64, 'perch'); say('2026-12-10', '11:00:00', 'Pica pica', 'rejected', 'b', 'Strix aluco');
  row('2026-12-10', '12:00:00', 'Pica pica', .64, 'perch'); say('2026-12-10', '12:00:00', 'Pica pica', 'rejected', 'c', '?');
  let o = S.observations(db, opts);
  assert.deepEqual(o.ready.map(x => [x.sci, x.said, x.time]), [['Passer domesticus', 'Passer montanus', '10:00:00']]);
  assert.deepEqual(o.aside.map(x => [x.sci, x.why]), [['Strix aluco', 'day']], 'judged as the species heard');
  const csv = S.csv(o.ready, { lat: 50, lon: 4, note: x => x.said, lang: 'fr' });
  assert.match(csv, /,Passer domesticus,.*Passer montanus/);
  row('2026-12-10', '14:00:00', 'Passer domesticus', .5, 'perch'); say('2026-12-10', '14:00:00', 'Passer domesticus', 'confirmed', 'd');
  o = S.observations(db, opts); assert.deepEqual([o.ready.length, o.ready[0].time, o.ready[0].said], [1, '14:00:00', undefined]);
});

test('finding a bird by its name: no accent needed, birds only, those of the station first', () => {
  const db = new Database(':memory:'), tax = new Database(':memory:');
  db.exec("CREATE TABLE species_stats (sci_name, com_name, total_count); INSERT INTO species_stats VALUES ('Poecile palustris', 'Mésange nonnette', 5), ('Parus major', 'Mésange charbonnière', 90), ('Dog', 'Mésange chien', 3)");
  tax.exec("CREATE TABLE species_taxonomy (sci_name); INSERT INTO species_taxonomy VALUES ('Poecile palustris'), ('Parus major'), ('Passer domesticus'), ('Muscicapa striata')");
  db.exec("INSERT INTO species_stats VALUES ('Muscicapa striata', 'Grauwe Vliegenvanger', 7), ('Passer domesticus', 'Huismus', 3)");
  assert.deepEqual(N.search(db, tax, 'mesange', 'xx').map(x => [x.sci, x.here]), [['Parus major', 90], ['Poecile palustris', 5]]);
  assert.deepEqual(N.search(db, tax, 'MAJOR', 'xx').map(x => x.sci), ['Parus major']);
  assert.deepEqual(N.search(db, tax, 'mus', 'xx').map(x => x.sci), ['Passer domesticus', 'Muscicapa striata'], 'the name shown before the scientific one');
  assert.deepEqual([N.search(db, tax, 'm', 'xx'), N.search(db, tax, 'zzz', 'xx')], [[], []]);
  assert.deepEqual([N.isBird(tax, 'Parus major'), N.isBird(tax, 'Dog'), N.isBird(null, 'Dog')], [true, false, true]);
});

test('the routes: saved with a rejection of one song only, gone with the next answer', async t => {
  const port = 17467, station = await startStation(port);
  t.after(() => station.stop());
  const B = `http://127.0.0.1:${port}/api`, post = async (p, b) => { const r = await fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  const heard = async () => (await (await fetch(B + '/detections/heard?sci=Passer%20domesticus')).json()).songs, d = [{ date: '2026-01-02', time: '10:00:00', sci_name: 'Passer montanus' }, { date: '2026-01-02', time: '10:00:03', sci_name: 'Passer montanus' }];
  addDetections(station, d);
  const say = (status, h, l = d) => post('/bulk-validate', { detections: l, status, heard: h });
  for (const [st, h, l] of [['confirmed', 'Passer domesticus'], ['rejected', 'Passer montanus'], ['rejected', 'passer'], ['rejected', "Passer domesticus'--"], ['rejected', 7], ['rejected', 'Passer domesticus', [d[0], { ...d[1], date: '2026-01-03' }]], ['rejected', 'Passer domesticus', []]])
    assert.equal((await say(st, h, l))[0], 400, `${st} ${h}`);
  assert.equal((await say('rejected', 'Passer domesticus'))[0], 200);
  assert.deepEqual((await heard()).map(s => [s.date, s.said]), [['2026-01-02', 'Passer montanus']]);
  const v = await (await fetch(B + '/validations?date=2026-01-02')).json(); assert.deepEqual(v.map(x => [x.status, x.heard]), [['rejected', 'Passer domesticus'], ['rejected', 'Passer domesticus']]);
  assert.equal((await say('rejected', '?'))[0], 200); assert.deepEqual(await heard(), []);
  await say('rejected', 'Passer domesticus'); assert.equal((await heard()).length, 1);
  await say('rejected', undefined); assert.deepEqual(await heard(), [], 'rejected again without a name');
  await say('rejected', 'Passer domesticus'); await say('unreviewed', undefined); assert.deepEqual(await heard(), [], 'undone');
  assert.deepEqual(await post('/detections/others', { file: 'none.mp3' }), [200, { error: 'not found' }]);
  assert.equal((await post('/detections/others', {}))[0], 400);
  assert.equal((await fetch(B + '/bird-search?q=me&lang=../x')).status, 400);
});

test('every page that rejects with a name loads the window; its keys and texts are there', () => {
  const pages = fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html'));
  for (const f of pages) { const s = read('public', f); if (/askOtherBird|<review-sheet|<species-check/.test(s)) assert.match(s, /js\/bird-reference\.js"><\/script>\n\s*<script src="js\/bird-other\.js"/, f); }
  assert.match(read('public', 'js', 'bird-vue-core.js'), /<other-bird><\/other-bird>/);
  const fr = JSON.parse(read('public', 'i18n', 'fr.json')), js = read('public', 'js', 'bird-other.js');
  for (const [, k] of js.matchAll(/'(ob_\w+)'/g)) assert.ok(fr[k], k);
  // The day and the live list are read again while the window is open: an answer is never lost for that.
  for (const f of ['today.html', 'dashboard.html', 'overview.html']) assert.doesNotMatch(read('public', f), /if \(bird && \w+\.value === \w+/, f);
  assert.match(read('server', 'lib', 'cleanup.js'), /heard IS NOT NULL/); assert.match(read('server', 'lib', 'purge.js'), /v\.heard IS NOT NULL/);
});
