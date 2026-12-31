'use strict';
// Who, what, how: the name of a detection (identity.js), how the station
// listens (method.js), what was deleted for good (deletions.js). And a test
// never opens the databases of the account it runs under (db-path.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Database = require('better-sqlite3');
const I = require('../server/lib/identity');
const M = require('../server/lib/method');
const D = require('../server/lib/deletions');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-trace-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('a detection has one name, readable, the same for good', t => {
  const file = path.join(tmp(t), 'station.json'), db = new Database(':memory:'), id = I.station(db, file);
  assert.match(id, /^[0-9a-f]{12}$/); assert.equal(I.station(db, file), id);
  assert.equal(I.detectionId(id, { Date: '2026-12-31', Time: '12:35:35', Model: 'perch_v2_original', Sci_Name: 'Passer domesticus' }), id + '/2026-12-31T12:35:35/perch_v2_original/Passer_domesticus');
  assert.equal(I.detectionId(id, { Date: '2026-12-31', Time: '12:35:35', Model: 'a/b, "c"', Sci_Name: 'X y' }).split('/').length, 4);
  assert.equal(I.station(new Database(':memory:'), file), id, 'the database lost: the file remembers');
  const old = new Database(':memory:'); old.exec("CREATE TABLE station (id TEXT PRIMARY KEY, at TEXT NOT NULL); INSERT INTO station VALUES ('0123456789ab', '2026')");
  assert.equal(I.station(old, file), '0123456789ab', 'a copy put back brings its own'); assert.equal(JSON.parse(fs.readFileSync(file)).id, '0123456789ab');
});

test('nothing rewrites what the name is made of', () => {
  const files = [...fs.readdirSync(path.join(__dirname, '..', 'server', 'lib')).map(f => 'server/lib/' + f), ...fs.readdirSync(path.join(__dirname, '..', 'server', 'routes')).map(f => 'server/routes/' + f), ...fs.readdirSync(path.join(__dirname, '..', 'engine')).map(f => 'engine/' + f)].filter(f => /\.(js|py)$/.test(f) && !/\/test_/.test(f));
  for (const f of files) for (const [u] of read(f).matchAll(/UPDATE detections SET[^]*?(WHERE|["'`]\))/g))
    if (!/SET Model = 'BirdNET' WHERE/.test(u + ' ')) assert.doesNotMatch(u, /\b(Date|Time|Sci_Name|Model)\s*=/, f);
  assert.match(read('engine/db.py'), /WHERE Date=\? AND Time=\? AND Sci_Name=\? AND Model=\? LIMIT 1/, 'no second row of the same name');
});

test('the method: what changed, and only that; a value nobody could read is no change', () => {
  const a = { version: '1.161.0', volume: 10, highpass: 100, models: { m1: { sha: 'aaa', seen: '1:1' } }, place: '49.7,5.7' };
  assert.deepEqual(M.compare(a, { ...a, models: { m1: { sha: 'aaa', seen: '1:2' } } }).changed, []);
  assert.deepEqual(M.compare(a, { version: '1.162.0', models: { m1: { sha: 'bbb', seen: '2:1' } } }), { state: { ...a, version: '1.162.0', models: { m1: { sha: 'bbb', seen: '2:1' } } }, changed: ['version', 'model:m1'] });
  assert.deepEqual(M.compare(a, { ...a, models: { m2: { sha: 'ccc', seen: '1:1' } } }).changed, [], 'another model at work: the engine says it');
  assert.deepEqual(M.compare(a, { ...a, lowpass: 8000 }), { state: { ...a, lowpass: 8000 }, changed: [] }, 'read for the first time');
});

test('the volume: read once as it is, then only when it really moved', () => {
  assert.deepEqual([[-0.32, null], [-0.32, undefined], [-0.1, -0.3], [12.26, -0.3]].map(x => M.settled(...x)), [-0.3, -0.3, -0.3, 12.3]);
});

test('the method is noted once, then at each change; the page gets both journals and never the position', async t => {
  const db = new Database(':memory:'); db.exec(M.SCHEMA); t.after(() => db.close());
  const conf = { MODEL: 'none', RECORDING_LENGTH: '45', PRIVACY_FILTER_ENABLED: '1', PRIVACY_FILTER_THRESHOLD: '0.3', LATITUDE: '49.7', LONGITUDE: '5.7' };
  assert.equal(await M.note(db, conf, new Date('2026-12-31T10:00:00Z')), null); assert.deepEqual(await M.note(db, conf), []);
  assert.equal(db.prepare('SELECT COUNT(*) FROM method_log').pluck().get(), 1);
  assert.deepEqual(await M.note(db, { ...conf, RECORDING_LENGTH: '60', LATITUDE: '50', PRIVACY_FILTER_ENABLED: '0' }, new Date('2026-12-31T12:00:00Z')), ['recording', 'voices', 'place']);
  const h = M.history(db, [{ at: '2026-12-19 22:48:00', changes: [{ key: 'pause', from: 0, to: 300 }] }]);
  assert.deepEqual(h.list.map(x => x.changes), [[{ key: 'recording', from: 45, to: 60 }, { key: 'voices', from: 0.3, to: 0 }, { key: 'place' }], [], [{ key: 'pause', from: 0, to: 300 }]]);
  assert.equal(h.list[1].begins, true); assert.equal(h.now.recording, 60);
  assert.doesNotMatch(JSON.stringify(h), /49\.7|"place":/);
});

test('deleted for good: how many, of what, when, by whom', () => {
  const db = new Database(':memory:'); db.exec(D.SCHEMA);
  D.note(db, { n: 0 }, 'hand'); assert.deepEqual(D.list(db), []);
  D.note(db, { n: 3, files: 4, first: '2026-01-01', last: '2026-02-01', species: new Map([['Pica pica', { com: 'Pie', n: 1 }], ['Turdus merula', { com: 'Merle', n: 2 }]]) }, 'hand', 'ann');
  const [r] = D.list(db); assert.deepEqual([r.n, r.files, r.who, r.why, r.speciesCount, r.species[0]], [3, 4, 'ann', 'hand', 2, { sci: 'Turdus merula', com: 'Merle', n: 2 }]);
  assert.deepEqual(D.list(null), []);
  assert.match(read('server/lib/purge.js'), /destroy\(ctx, ids, \{ why: 'retention' \}\)/); assert.match(read('server/routes/purge.js'), /mayName\(req\) \? d :/);
});

test('a test never opens the databases of the account it runs under', () => {
  const home = os.userInfo().homedir, say = env => spawnSync(process.execPath, ['-p', "JSON.stringify(require('./server/lib/db-path'))"], { cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).stdout;
  assert.doesNotMatch(say({ HOME: home, NODE_TEST_CONTEXT: 'child-v8', BIRDASH_DB: path.join(home, 'x.db') }), new RegExp(`"${home}/`));
  assert.match(say({ HOME: home }), new RegExp(`"${home}/birdash/birdash\\.db"`), 'the station itself does');
  assert.match(say({ HOME: '/tmp/apart', NODE_TEST_CONTEXT: 'child-v8' }), /"\/tmp\/apart\/birdash\/birdash\.db"/, 'and one a test starts keeps its own');
  assert.doesNotMatch(require('../server/lib/db-path').BIRDASH_DB_PATH, new RegExp(`^${home}/birdash/`));
});
