'use strict';
// The report of a period (server/lib/report.js, public/report.html): what may be
// affirmed, what is only reported, what is left out and why.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const R = require('../server/lib/report');
const { startStation } = require('./helpers/station');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PE = 'perch_v2_original';
function base() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT, Model TEXT, Audio_Purged_At INTEGER);
    CREATE TABLE quality_events (Date TEXT, Hour INTEGER, files_processed INTEGER);
    CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY); CREATE TEMP TABLE aside_rows (id INTEGER PRIMARY KEY);
    CREATE TEMP VIEW active_detections AS SELECT * FROM main.detections WHERE rowid NOT IN (SELECT id FROM temp.rejected_rows);
    ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, heard TEXT);
    CREATE TABLE vdb.answers (date TEXT, time TEXT, sci_name TEXT, status TEXT, played INTEGER);
    CREATE TABLE vdb.weather_hourly (date TEXT, hour INTEGER, wind_kmh REAL, precip_mm REAL);`);
  let n = 0;
  const heard = (d, t, s, c = 0.9, m = BN, f = `${s}-${d}-${t}.mp3`) => db.prepare('INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?, ?, NULL)').run(d, t, s, 'fr ' + s, c, f, m).lastInsertRowid;
  const said = (d, t, s, status, { at = `2026-06-01 10:00:${String(n++).padStart(2, '0')}`, played = null, other = null, notes = '' } = {}) => {
    db.prepare('INSERT INTO vdb.validations VALUES (?, ?, ?, ?, ?, ?, ?)').run(d, t, s, status, notes, at, other); db.prepare('INSERT INTO vdb.answers VALUES (?, ?, ?, ?, ?)').run(d, t, s, status, played);
    if (status === 'rejected') db.exec(`INSERT OR IGNORE INTO temp.rejected_rows SELECT rowid FROM main.detections WHERE Date = '${d}' AND Time = '${t}' AND Sci_Name = '${s}'`);
  };
  return { db, heard, said };
}
const span = { since: null, now: '2026-07-10 12', length: 45 }, day = n => `2026-05-${String(n).padStart(2, '0')}`;
const build = (db, o = {}) => R.build(db, { from: '2026-05-01', to: '2026-05-31', conf: 0.7, span, since: null, rules: {}, lat: 50, lon: 5, calendar: null, ...o });
const names = l => l.map(x => x.sci);

test('the columns: days, weeks, then calendar months, cut at both ends', () => {
  assert.deepEqual([R.columns('2026-05-01', '2026-05-31').by, R.columns('2026-05-01', '2026-05-31').list.length], ['day', 31]);
  const w = R.columns('2026-09-01', '2026-11-30'); assert.equal(w.by, 'week'); assert.equal(w.list.length, 13); assert.deepEqual(w.list[0], { from: '2026-09-01', to: '2026-09-07' });
  const m = R.columns('2026-01-15', '2026-12-10'); assert.equal(m.by, 'month'); assert.deepEqual([m.list[0], m.list[1], m.list[11]], [{ from: '2026-01-15', to: '2026-01-31' }, { from: '2026-02-01', to: '2026-02-28' }, { from: '2026-12-01', to: '2026-12-10' }]);
  assert.equal(R.lengthOf('2024-01-01', '2024-12-31'), 366);
});

test('three ranks: a yes about one song confirms, a batch does not, a bird named instead does', () => {
  const { db, heard, said } = base();
  for (let i = 1; i <= 10; i++) for (const s of ['Turdus merula', 'Pica pica', 'Parus major', 'Ardea cinerea']) heard(day(i), '08:00:00', s);
  heard(day(1), '09:00:00', 'Butorides virescens'); heard(day(2), '09:00:00', 'Butorides virescens');
  said(day(1), '08:00:00', 'Turdus merula', 'confirmed', { played: 1 }); said(day(2), '08:00:00', 'Turdus merula', 'confirmed');
  // One click about four days: nobody says each was listened to.
  for (let i = 1; i <= 4; i++) said(day(i), '08:00:00', 'Pica pica', 'confirmed', { at: '2026-06-02 08:00:00' });
  for (let i = 1; i <= 3; i++) said(day(i), '08:00:00', 'Ardea cinerea', 'rejected');
  said(day(5), '08:00:00', 'Parus major', 'rejected', { other: 'Periparus ater' });
  const r = build(db);
  assert.deepEqual(names(r.confirmed), ['Turdus merula', 'Periparus ater']); assert.deepEqual([r.confirmed[0].said, r.confirmed[0].days, r.confirmed[1].days, r.unheard], [2, 10, 0, 1]);
  assert.deepEqual(names(r.reported).sort(), ['Parus major', 'Pica pica']);
  assert.deepEqual(r.left.map(x => [x.sci, x.why]), [['Ardea cinerea', 'refused'], ['Butorides virescens', 'brief']]);
  assert.deepEqual(r.sums, { n: 38, confirmed: 10, aside: 0, rejected: 4 }); assert.equal(r.listens, null);
  assert.equal(build(db, { from: '2026-05-01', to: '2026-05-10' }).brief, 1, 'in ten days, two days are not a passage');
  const short = build(db, { from: '2026-05-01', to: '2026-05-02' }); assert.ok(names(short.reported).includes('Butorides virescens'), 'nor one day out of two');
});

test('to listen to first: clear clips of other days, never one already answered; two detectors first', () => {
  const { db, heard, said } = base();
  for (let i = 1; i <= 6; i++) { heard(day(i), '08:00:00', 'Pica pica', 0.8 + i / 100); heard(day(i), '08:10:00', 'Pica pica', 0.75); heard(day(i), '08:00:00', 'Parus major', 0.99); }
  heard(day(3), '08:20:00', 'Pica pica', 0.9, PE); heard(day(7), '08:00:00', 'Parus major', 1, BN, '');
  said(day(6), '08:00:00', 'Pica pica', 'doubtful');
  const r = build(db), p = r.hear.find(x => x.sci === 'Pica pica');
  assert.deepEqual(names(r.hear), ['Pica pica', 'Parus major'], 'agreed on by both, though heard on fewer days'); assert.equal(r.reported.find(x => x.sci === 'Pica pica').both, 1);
  assert.deepEqual(p.clips.map(c => c.date), [day(3), day(5), day(4)]); assert.ok(r.hear[1].clips.every(c => c.file));
});

test('out of season: marked when it is some days, left out when it is all of them', () => {
  const { db, heard } = base(), flat = v => Array(48).fill(v), summer = flat(0).map((_, w) => (w >= 16 && w < 32 ? 80 : 0));
  for (const m of ['01', '02', '05', '06']) for (let i = 1; i <= 5; i++) { if (m < '05') heard(`2026-${m}-0${i}`, '08:00:00', 'Ficedula hypoleuca'); heard(`2026-${m}-0${i}`, '08:00:00', 'Muscicapa striata'); heard(`2026-${m}-0${i}`, '08:00:00', 'Pica pica'); }
  const calendar = { model: true, species: { 'Ficedula hypoleuca': { seen: summer, model: summer }, 'Muscicapa striata': { seen: summer, model: summer } } };
  const r = build(db, { from: '2026-01-01', to: '2026-06-30', calendar });
  assert.deepEqual(r.left.map(x => [x.sci, x.why]), [['Ficedula hypoleuca', 'season']]); assert.equal(r.reported.find(x => x.sci === 'Muscicapa striata').odd, 10); assert.equal(r.reported.find(x => x.sci === 'Pica pica').odd, 0); assert.equal(r.season, true);
  assert.ok(!names(r.hear).includes('Ficedula hypoleuca')); assert.equal(build(db).season, false);
});

test('hours: counted, disturbed, unknown before the count; the days without a detection', () => {
  const { db, heard } = base();
  for (const i of [1, 2, 3, 8, 9]) heard(day(i), '08:00:00', 'Pica pica');
  for (let h = 0; h < 24; h++) db.prepare('INSERT INTO quality_events VALUES (?, ?, 80)').run(day(9), h);
  db.prepare("INSERT INTO vdb.weather_hourly VALUES (?, 5, 30, 0)").run(day(9));
  const r = build(db, { from: day(1), to: day(9), span: { ...span, since: `${day(9)} 00` } });
  assert.deepEqual(r.effort.list.map(x => [x.hours, x.listened, x.disturbed, x.unknown]).filter((_, i) => [0, 4, 8].includes(i)), [[24, 0, 0, 24], [24, 0, 0, 0], [24, 24, 1, 0]]);
  assert.deepEqual(r.gaps, [{ from: day(4), to: day(7), days: 4 }]); assert.equal(r.recorded, 5);
});

test('accuracy: only of the songs of the period drawn at random', () => {
  const { db, heard, said } = base();
  for (let i = 1; i <= 12; i++) { heard(day(i), '08:00:00', 'Pica pica'); heard(`2026-06-${String(i).padStart(2, '0')}`, '08:00:00', 'Pica pica'); }
  for (let i = 1; i <= 6; i++) said(day(i), '08:00:00', 'Pica pica', i > 1 ? 'confirmed' : 'rejected', { notes: 'calibration' });
  const r = build(db); assert.deepEqual([r.confirmed[0].heard.ok, r.confirmed[0].heard.n, r.listens.n], [5, 6, 6]);
  assert.equal(build(db, { from: '2026-06-01', to: '2026-06-30' }).listens, null);
});

test('the route: the year by default, a year at most, the place as the setting lets it leave', async t => {
  const port = 17498, station = await startStation(port, { before: s => { const c = path.join(s.home, 'birdnet.conf'); fs.writeFileSync(c, fs.readFileSync(c, 'utf8').replace(/^LATITUDE=.*$/m, 'LATITUDE=49.712345').replace(/^LONGITUDE=.*$/m, 'LONGITUDE=5.754321')); } });
  t.after(() => station.stop());
  const get = async q => { const r = await fetch(`http://127.0.0.1:${port}/api/report${q}`); return [r.status, await r.json()]; };
  assert.deepEqual((await get(''))[1].first, null, 'an empty station has nothing to report');
  const db = new Database(station.env.BIRDASH_DB, { timeout: 5000 }), today = require('../server/lib/local-date').localDateStr(); db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?, '00:00:01', 'Pica pica', 'Pie bavarde', 0.9, 'a.mp3', ?)").run(today, BN); db.close();
  const [code, d] = await get(''); assert.equal(code, 200);
  assert.deepEqual([d.from, d.to, d.asked.from, d.version], [today, today, today.slice(0, 4) + '-01-01', require('../package.json').version]); assert.match(d.station, /^[0-9a-f]{12}$/);
  assert.equal(d.place.accuracy, 1000); assert.doesNotMatch(JSON.stringify(d), /49\.712|5\.754/);
  for (const q of ['?from=2024-01-01&to=2025-12-31', '?from=2025-02-30&to=2025-03-01', '?from=2025-03-01&to=2025-02-01', '?from=x&to=y', '?from=2001-01-01&to=2001-02-01']) assert.equal((await get(q))[0], 400, q);
});

test('the page: a paper of its own colours, nothing kept by the station, one component for the answers', () => {
  const h = read('public', 'report.html'), en = JSON.parse(read('public', 'i18n', 'en.json'));
  assert.match(h, /class="rp-paper" data-theme="paper"/); assert.match(h, /@media print/); assert.match(h, /localStorage\.setItem\(keptAs/); assert.doesNotMatch(h, /method: 'POST'/);
  assert.match(h, /<hear-answers /); assert.match(h, /settings/); assert.equal((h.match(/rp_sum_rest/g) || []).length, 1);
  const used = new Set([...h.matchAll(/'(rp_[a-z_0-9]+)'/g)].map(m => m[1])), dynamic = ['rp_year', 'rp_season', 'rp_month', 'rp_dates', 'rp_l_on', 'rp_l_bad', 'rp_l_unknown', 'rp_l_total', 'rp_left_brief', 'rp_left_season', 'rp_left_refused'];
  assert.deepEqual(Object.keys(en).filter(k => k.startsWith('rp_') && !used.has(k) && !dynamic.includes(k)), [], 'no text left unused');
});
