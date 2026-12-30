'use strict';
/**
 * Curiosities and the songs set aside (1.149.0): a night song one detector alone
 * names goes only once another has listened, comes back with a yes, and counts nowhere meanwhile.
 */
process.env.TZ = 'Europe/Brussels'; // the sunrise is told in the time of the station
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const A = require('../server/lib/set-aside');
const C = require('../server/lib/curiosities');
const view = require('../server/lib/active-view');
const { flagDetections, timeRules, sunMinutes } = require('../server/lib/flagging');
const { startStation } = require('./helpers/station');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const LAT = 50.85, LON = 4.35, P = 'perch_v2_original', B = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', RAVEN = 'Corvus corax';
const windows = timeRules({}, LAT, LON), night = (d, t) => windows(d).isNight(t.slice(0, 2) * 60 + +t.slice(3, 5));
const DETECTIONS = 'CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100), Com_Name VARCHAR(100), Confidence FLOAT, File_Name VARCHAR(100), Model VARCHAR(50), Audio_Purged_At INTEGER)';

function base() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb; ${DETECTIONS};
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, heard TEXT, PRIMARY KEY (date, time, sci_name));
    ${A.SCHEMA.replace('set_aside', 'vdb.set_aside')}`);
  const heard = (date, time, sci, conf = 0.9, model = P, gone = null) => db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,?)').run(date, time, sci, 'fr ' + sci, conf, `${sci}-${date}-birdnet-${time}.mp3`, model, gone);
  const checked = (date, time, score, sci = RAVEN) => db.prepare("INSERT INTO vdb.set_aside VALUES (?,?,?,?,?,?,'')").run(date, time, sci, P, score, B);
  const said = (date, time, status, sci = RAVEN) => db.prepare("INSERT OR REPLACE INTO vdb.validations VALUES (?,?,?,?,'','','')").run(date, time, sci, status);
  return { db, heard, checked, said };
}
const times = db => db.prepare('SELECT Time FROM active_detections ORDER BY Time').pluck().all();

test('set aside: checked, heard by nobody else, not confirmed; otherwise nothing moves', () => {
  const { db, heard, checked, said } = base();
  for (const t of ['01:00:00', '01:10:00', '01:20:00', '01:30:00', '12:00:00']) heard('2026-12-10', t, RAVEN);
  heard('2026-12-10', '01:00:00', RAVEN, .8, B);
  checked('2026-12-10', '01:00:00', .1); checked('2026-12-10', '01:10:00', .5); checked('2026-12-10', '01:20:00', .02);
  said('2026-12-10', '01:20:00', 'confirmed');
  view.create(db);
  assert.deepEqual(times(db), ['01:00:00', '01:10:00', '01:20:00', '01:30:00', '12:00:00'], 'one row of 01:00 is gone, the one of the other detector stays');
  assert.equal(db.prepare('SELECT COUNT(*) FROM temp.aside_rows').pluck().get(), 1);
  said('2026-12-10', '01:20:00', 'doubtful'); view.refresh(db);
  assert.equal(db.prepare('SELECT COUNT(*) FROM temp.aside_rows').pluck().get(), 2, 'a doubt is not a yes');
  A.fill(db, []);
  assert.equal(db.prepare('SELECT COUNT(*) FROM temp.aside_rows').pluck().get(), 0, 'rule off: everything is back');
  assert.deepEqual(A.songs(db, RAVEN, { kept: true }).map(s => s.time), ['01:10:00']);
  assert.equal(db.prepare('SELECT COUNT(*) FROM detections').pluck().get(), 6);
});

test('a station without the table, or without the rule: the view still works', () => {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb; ${DETECTIONS}; CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT)`);
  view.create(db);
  assert.deepEqual(times(db), []);
});

test('what is left: Perch, at night, with its sound; the other detector at the same moment is an answer', () => {
  const { db, heard, checked } = base();
  heard('2026-12-10', '01:00:00', RAVEN); heard('2026-12-10', '01:10:00', RAVEN); heard('2026-12-10', '01:10:09', RAVEN, .62, B);
  heard('2026-12-10', '02:00:00', RAVEN, .9, P, 1); heard('2026-12-10', '03:00:00', RAVEN); heard('2026-12-10', '12:00:00', RAVEN); heard('2026-12-10', '04:00:00', RAVEN, .9, B);
  heard('2026-12-10', '05:00:00', RAVEN, .55);
  checked('2026-12-10', '03:00:00', .1);
  assert.deepEqual(A.left(db, [RAVEN], night, .7).map(r => [r.time, r.other && r.other.conf]), [['01:10:00', .62], ['01:00:00', null]]);
});

test('the others are asked together, and a silence is not an answer', async () => {
  const { EventEmitter } = require('events'), { PassThrough } = require('stream');
  let args = null;
  const fake = lines => (cmd, a) => { args = a; const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.kill = () => {}; setImmediate(() => { p.stdout.write(lines); setImmediate(() => p.emit('close', 0)); }); return p; };
  const got = await A.ask('py', [{ clip: 'a', sci: RAVEN }, { clip: 'b', sci: RAVEN }], ['BirdNET', 'V3'], 1.2, { start: fake('{"id":0,"heard":0.2,"by":"V3"}\n{"id":1,"error":"ValueError"}\nnoise\n') });
  assert.deepEqual(got, [{ i: 0, heard: 0.2, by: 'V3' }]);
  assert.deepEqual(args.slice(-3), ['1.2', 'BirdNET', 'V3']);
  assert.deepEqual(await A.ask('py', [{ clip: 'a', sci: RAVEN }], ['BirdNET'], 1, { start: fake('') }), []);
});

test('a pass: what nobody can read is asked once, what is left is told', async () => {
  const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-aside-')), { db, heard } = base();
  const put = (date, time, file = true) => { heard(date, time, RAVEN); const f = `Grand_Corbeau-90-${date}-birdnet-${time}.mp3`; db.prepare('UPDATE detections SET File_Name = ? WHERE Date = ? AND Time = ?').run(f, date, time); if (file) { fs.mkdirSync(path.join(dir, date, 'Grand_Corbeau'), { recursive: true }); fs.writeFileSync(path.join(dir, date, 'Grand_Corbeau', f), 'x'); } };
  put('2026-12-10', '01:00:00'); put('2026-12-10', '02:00:00'); put('2026-12-10', '03:00:00', false); put('2026-12-10', '04:00:00');
  view.create(db);
  const asked = [], days = [], calls = require('../server/lib/call-location'), den = require('../server/routes/audio/denoise'), had = [calls.obstacle, den.enginePython];
  calls.obstacle = async () => null; den.enginePython = () => 'python3';
  try {
    const vdb = { prepare: q => db.prepare(q.replace('INTO set_aside', 'INTO vdb.set_aside')), transaction: f => db.transaction(f) };
    const ctx = { db, dbWrite: null, birdashDb: vdb, SONGS_DIR: dir, parseBirdnetConf: async () => ({ LATITUDE: String(LAT), LONGITUDE: String(LON) }), refreshRejected: () => { days.push(1); view.refresh(db); } };
    const run = async (py, list) => { asked.push(list.length); return list.flatMap((x, i) => (/02:00:00/.test(x.clip) ? [] : [{ i, heard: .1, by: 'V3' }])); };
    assert.equal((await A.pass(ctx, { most: 2, run })).checked, 1);          // 04:00 answered, 02:00 unreadable, 03:00 has no file
    assert.equal(A.waiting(), 1);
    assert.equal((await A.pass(ctx, { most: 2, run })).checked, 1);
    assert.equal(A.waiting(), 0);
    assert.equal((await A.pass(ctx, { run })).checked, 0);
    assert.deepEqual(asked, [2, 1]);
    assert.deepEqual(times(db), ['02:00:00', '03:00:00']);
  } finally { [calls.obstacle, den.enginePython] = had; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('mimic: what is heard at night within minutes of it, night birds apart', () => {
  const { db, heard } = base();
  heard('2026-06-06', '01:00:00', 'Acrocephalus palustris'); heard('2026-06-06', '01:04:00', 'Turdus merula'); heard('2026-06-06', '01:03:00', 'Strix aluco'); heard('2026-06-06', '01:06:00', 'Parus major');
  heard('2026-06-06', '12:00:00', 'Acrocephalus palustris'); heard('2026-06-06', '12:01:00', 'Parus major');
  view.create(db);
  const rules = { rules: { nocturnal_day: { enabled: true, species: ['Strix aluco'] }, mimic: { enabled: true, minutes: 5, mimics: ['Acrocephalus palustris'] } } };
  const at = r => flagDetections(db, r, { dateFrom: '2026-06-01', dateTo: '2026-06-30', lat: LAT, lon: LON }).map(d => [d.time, d.reason_codes.join()]);
  assert.deepEqual(at(rules), [['01:04:00', 'mimic']]);
  rules.rules.mimic.enabled = false;
  assert.deepEqual(at(rules), []);
});

const build = db => C.build(db, { conf: .7, windows, sun: d => sunMinutes(d, LAT, LON), nightBirds: ['Strix aluco'] });

test('curiosities: the nights of a mimic, dated by their evening, songs and not rows', async () => {
  const { db, heard } = base();
  heard('2026-06-05', '23:50:00', 'Acrocephalus palustris');
  for (let i = 0; i < 5; i++) heard('2026-06-06', `01:0${i}:00`, 'Acrocephalus palustris', .9 + i / 100);
  heard('2026-06-06', '01:02:30', 'Parus major', .8); heard('2026-06-06', '01:02:35', 'Parus major', .95, B); heard('2026-06-06', '01:02:00', 'Strix aluco'); heard('2026-06-06', '02:30:00', 'Sitta europaea');
  view.create(db);
  const { night: [m], pairs } = await build(db);
  assert.equal(m.nights.length, 1);
  const n = m.nights[0];
  assert.deepEqual([n.date, n.day, n.songs, n.first, n.last, n.species], ['2026-06-05', '2026-06-06', 6, '23:50:00', '01:04:00', 1]);
  assert.deepEqual(n.others.map(o => [o.sci, o.n, o.clip.time]), [['Parus major', 1, '01:02:35']]);
  assert.equal(n.clip.time, '01:04:00');
  assert.deepEqual(pairs, []);
});

test('curiosities: a pair only when it is together much more than at random', async () => {
  const make = shift => {
    const { db, heard } = base();
    for (let d = 10; d < 22; d++) { heard(`2026-05-${d}`, '10:00:00', 'Garrulus glandarius'); heard(`2026-05-${d}`, `10:${String(shift(d)).padStart(2, '0')}:20`, 'Buteo buteo'); }
    view.create(db); return db;
  };
  const [p] = (await build(make(() => 0))).pairs;
  assert.deepEqual([p.sci, p.of, p.together, p.chance, p.total, p.clips.length], ['Garrulus glandarius', 'Buteo buteo', 12, 0, 12, 3]);
  assert.deepEqual((await build(make(() => 20))).pairs, []);
});

test('curiosities: travellers in their months, singers with the time before sunrise', async () => {
  const { db, heard } = base();
  for (const d of ['2026-10-10', '2026-10-11', '2026-10-12']) { heard(d, '02:00:00', 'Turdus philomelos'); heard(d, '12:00:00', 'Turdus philomelos'); heard(d, '03:00:00', 'Turdus iliacus'); }
  for (let d = 10; d < 16; d++) heard(`2026-04-${d}`, '04:00:00', 'Turdus philomelos');
  view.create(db);
  const c = await build(db);
  assert.deepEqual(c.flight.map(f => [f.sci, f.songs, f.nights, f.months[9]]), [['Turdus iliacus', 3, 3, 3], ['Turdus philomelos', 3, 3, 3]]);
  assert.deepEqual([c.best.length, c.best[0].species.length, c.best[0].date], [3, 2, c.best[0].date]);
  assert.deepEqual(c.singers.map(s => [s.sci, s.nights]), [['Turdus philomelos', 6]]);
  assert.ok(Math.abs(c.singers[0].before - (sunMinutes('2026-04-12', LAT, LON).rise - 240)) < 5, 'minutes before the sunrise of those days');
});

test('the station: set aside in every figure, brought back by a yes, the rule turned off', async () => {
  const D = '2026-12-10';
  const station = await startStation(17549, { before: s => {
    const db = new Database(path.join(s.home, 'birds.db'));
    db.exec(DETECTIONS);
    const put = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,?)');
    for (const t of ['01:00:00', '02:00:00', '12:00:00']) put.run(D, t, RAVEN, 'Grand Corbeau', .9, `Grand_Corbeau-90-${D}-birdnet-${t}.mp3`, P, null);
    db.close();
  } });
  try {
    const get = async p => { const r = await fetch('http://127.0.0.1:17549' + p); return { status: r.status, body: await r.json() }; };
    const post = async (p, b) => { const r = await fetch('http://127.0.0.1:17549' + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
    const today = async () => { const { body } = await get(`/api/today?date=${D}`); return [body.moments, body.aside]; };
    assert.deepEqual(await today(), [3, []]);
    const bd = new Database(path.join(station.repo, 'birdash.db'));
    for (const [t, h] of [['01:00:00', .1], ['02:00:00', .8]]) bd.prepare("INSERT INTO set_aside VALUES (?,?,?,?,?,?,'')").run(D, t, RAVEN, P, h, B);
    // Any answer refreshes the view: here, one about the song of noon.
    assert.equal((await post('/api/validations', { date: D, time: '12:00:00', sciName: RAVEN, status: 'doubtful' })).status, 200);
    assert.deepEqual(await today(), [2, [{ sci: RAVEN, com: 'Grand Corbeau', n: 1 }]]);
    const page = (await get('/api/curiosities')).body;
    assert.deepEqual(page.aside, [{ sci: RAVEN, com: 'Grand Corbeau', on: true, checked: 2, kept: 1, first: D, last: D, n: 1, days: 1 }]);
    assert.deepEqual((await get('/api/set-aside?sci=Corvus%20corax')).body.songs.map(s => [s.time, s.heard]), [['01:00:00', .1]]);
    assert.equal((await get('/api/set-aside?sci=x')).status, 400);
    const review = (await get(`/api/flagged-detections?dateFrom=${D}&dateTo=${D}`)).body;
    assert.deepEqual(review.aside, [{ sci: RAVEN, com: 'Grand Corbeau', n: 1 }]);
    assert.deepEqual(review.flagged.map(f => [f.time, f.reason_codes.join()]), [['02:00:00', 'diurnal_night']]);
    assert.equal((await post('/api/set-aside', { sci: 'Pica pica', on: false })).status, 404);
    assert.equal((await post('/api/set-aside', { sci: RAVEN })).status, 400);
    assert.equal((await post('/api/set-aside', { sci: RAVEN, on: false })).status, 200);
    assert.deepEqual(await today(), [3, []]);
    assert.equal((await get('/api/curiosities')).body.aside[0].on, false);
    assert.equal((await post('/api/set-aside', { sci: RAVEN, on: true })).status, 200);
    assert.deepEqual((await today())[0], 2);
    assert.equal((await post('/api/validations', { date: D, time: '01:00:00', sciName: RAVEN, status: 'confirmed' })).status, 200);
    assert.deepEqual(await today(), [3, []]);
    bd.close();
  } finally { await station.stop(); }
});

test('the page: every text in every language, every rule named, no SQL', () => {
  const html = read('public/curiosities.html'), langs = ['fr', 'en', 'de', 'nl', 'es', 'it'];
  const keys = new Set([...html.matchAll(/\bt\('([a-z0-9_]+)'/g)].map(m => m[1]).concat([...html.matchAll(/'(cu_[a-z0-9_]+)'/g)].map(m => m[1]), ['rv_reason_mimic', 'rv_tip_mimic', 'task_second_ear', 'cu_today_aside', 'cu_review_aside']));
  for (const l of langs) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of keys) assert.ok(d[k], `${l}: ${k}`);
    for (const k of Object.keys(d).filter(x => x.startsWith('cu_'))) assert.ok(!/—/.test(d[k]), `${l}: ${k}`);
  }
  assert.doesNotMatch(html, /SELECT|toISOString/);
  const rules = JSON.parse(read('config/detection_rules.json')).rules;
  assert.deepEqual(rules.night_alone.species, [RAVEN]);
  assert.ok(rules.diurnal_night.species.includes(RAVEN));
});
