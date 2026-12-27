'use strict';
/** Listening without knowing who heard (Models page, 1.131.0). */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events');
const Database = require('better-sqlite3');
const T = require('../server/lib/trial'), B = require('../server/lib/trial-blind');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const V3 = 'BirdNET_V3.0_Global_12K_FP16_pruned', DAY = require('../server/lib/local-date').localDateStr();
const clock = s => [s / 3600, s / 60 % 60, s % 60].map(x => String(Math.floor(x)).padStart(2, '0')).join(':');
const file = s => ({ Date: DAY, Time: clock(s), Seconds: 45 });
const heard = (s, sci, c) => ({ Date: DAY, Time: clock(s), Sci_Name: sci, Com_Name: sci, Confidence: c, File_Name: `${s}.mp3`, Verdict: '' });
const row = (s, sci) => ({ d: DAY, t: clock(s), sci, com: sci, file: `${sci}-90-${DAY}-birdnet-${clock(s)}.mp3` });

test('one bird in one recording is one song, whatever window each model kept', () => {
  const files = [file(0), file(45), file(90)];
  const r = T.compare({ files, station: [row(5, 'A'), row(95, 'B')], heard: [heard(40, 'A', .9), heard(50, 'B', .9)], conf: .65 });
  assert.deepEqual(r.songs, { both: 1, trial: 1, station: 1 }, 'A: 35 s apart in one recording. B: 45 s apart in two');
});

test('a side does not depend on the score but by it: the slices are nested', () => {
  const x = { files: [0, 45, 90, 135].map(file), station: [row(1, 'A'), row(50, 'A'), row(100, 'A')], heard: [heard(2, 'A', .55), heard(51, 'A', .7), heard(140, 'D', .6)] };
  const at = c => B.disagreements(x, c).map(s => [s.side, s.t.slice(3), s.score]);
  assert.deepEqual(at(.5), [['station', '01:40', 0], ['trial', '02:20', .6]]);
  assert.deepEqual(at(.65), [['station', '00:01', .55], ['station', '01:40', 0]]);
  assert.deepEqual(at(.8), [['station', '00:01', .55], ['station', '00:50', .7], ['station', '01:40', 0]]);
  assert.deepEqual([0, .5, .64, .65, .8].map(B.cellOf), [0, 1, 1, 2, 3]);
});

const songs = (side, n, score) => Array.from({ length: n }, (_, i) => ({ side, sci: 'S' + i, com: 'S' + i, d: DAY, t: clock(i * 60), score }));
test('the draw: half and half, mixed, never the same song twice, only with a sound', () => {
  const all = [...songs('trial', 50, .7), ...songs('station', 50, 0)], a = B.draw(all, [], s => s.sci + '.mp3');
  assert.equal(a.length, 20); assert.equal(a.filter(s => s.side === 'trial').length, 10);
  assert.ok(Array.from({ length: 20 }, () => B.draw(all, [], () => 'x').map(s => s.side[0]).join('')).some(o => !/^(t+s+|s+t+)$/.test(o)), 'mixed');
  const b = B.draw(all, a, () => 'x'), key = s => s.side + s.sci;
  assert.equal(b.filter(s => a.some(x => key(x) === key(s))).length, 0);
  assert.equal(B.draw(all, [], s => (s.side === 'trial' ? null : 'x')).length, 20, 'one side without sounds: the other fills in');
  assert.equal(B.draw(songs('trial', 3, .7), [], () => 'x').length, 3);
});

test('the reading: each slice weighs what it holds; no figure under a few answers', () => {
  const all = [...songs('trial', 90, .55), ...songs('trial', 10, .9), ...songs('station', 20, 0)];
  const say = (n, score, verdict, side = 'trial') => Array.from({ length: n }, () => ({ side, score, verdict }));
  const r = B.read(all, [...say(6, .55, 'wrong'), ...say(6, .9, 'right'), ...say(2, .9, 'unsure'), ...say(3, 0, 'right', 'station')], .5);
  assert.ok(r.trial.p === 10, 'half of the answers are right, a tenth of the songs'); assert.ok(r.trial.lo < 10 && r.trial.hi > 10 && r.trial.few);
  assert.deepEqual([r.trial.n, r.trial.unsure, r.trial.songs], [12, 2, 100]);
  assert.equal(r.station.p, undefined); assert.equal(r.station.n, 3);
  const up = B.read(all.filter(s => s.side === 'station' || s.score >= .8), [...say(6, .55, 'wrong'), ...say(9, .9, 'right')], .8);
  assert.equal(up.trial.p, 100, 'at another score, only the answers that count there');
  const low = B.read(all, say(12, .9, 'right'), .5);
  assert.deepEqual([low.trial.p, low.trial.other], [undefined, true], 'listened to at 80 %, silent on the nine tenths under it');
});

const call = (route, method, url, ctx, body) => new Promise((resolve, reject) => {
  const req = new EventEmitter(); req.method = method; req.url = url; req.headers = {};
  let code; const res = { writeHead: c => { code = c; }, end: b => { const raw = Buffer.isBuffer(b); resolve({ code, body: raw ? String(b) : JSON.parse(b) }); } };
  if (!route.handle(req, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
  if (method === 'POST') { req.emit('data', JSON.stringify(body)); req.emit('end'); }
});

test('a round: the side is told at the end only, nothing is validated, no figure moves meanwhile', async () => {
  const route = require('../server/routes/trial'), db = new Database(':memory:'), birdashDb = new Database(':memory:'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blind-')), SONGS_DIR = path.join(dir, 'By_Date');
  let allowed = true;
  const ctx = { db, dbWrite: db, birdashDb, SONGS_DIR, requireAuth: (_q, res) => allowed || (res.writeHead(401), res.end('{}'), false), parseBirdnetConf: async () => ({ TRIAL_MODEL: V3, BIRDNET3_CONFIDENCE: '0.65' }) };
  db.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model, Audio_Purged_At); CREATE VIEW active_detections AS SELECT * FROM detections;
    CREATE TABLE trial_heard (Date, Time, Sci_Name, Com_Name, Confidence, Model, Source, File_Name, Verdict DEFAULT ''); CREATE TABLE trial_files (Date, Time, Seconds, Model, Source)`);
  fs.mkdirSync(path.join(dir, 'Trial', DAY), { recursive: true });
  for (let i = 0; i < 24; i++) {
    db.prepare('INSERT INTO trial_files VALUES (?, ?, 45, ?, ?)').run(DAY, clock(i * 45), V3, '');
    const v = heard(i * 45 + 3, 'T' + i, .9), s = row(i * 45 + 9, 'S' + i);
    db.prepare('INSERT INTO trial_heard (Date, Time, Sci_Name, Com_Name, Confidence, Model, Source, File_Name) VALUES (?,?,?,?,?,?,?,?)').run(v.Date, v.Time, v.Sci_Name, v.Com_Name, v.Confidence, V3, '', v.File_Name);
    db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)').run(s.d, s.t, s.sci, s.com, .9, s.file, 'perch');
    fs.writeFileSync(path.join(dir, 'Trial', DAY, v.File_Name), 'trial' + i);
    fs.mkdirSync(path.join(SONGS_DIR, DAY, s.sci), { recursive: true }); fs.writeFileSync(path.join(SONGS_DIR, DAY, s.sci, s.file), 'station' + i);
  }
  let r = (await call(route, 'GET', '/api/trial/blind', ctx)).body;
  assert.deepEqual([r.round, r.last, r.result.trial.songs, r.result.station.songs], [null, null, 24, 24]);
  assert.equal(birdashDb.prepare('SELECT COUNT(*) n FROM sqlite_master').get().n, 0, 'reading creates nothing');
  allowed = false; assert.equal((await call(route, 'POST', '/api/trial/blind/draw', ctx, { conf: .65 })).code, 401); allowed = true;
  r = (await call(route, 'POST', '/api/trial/blind/draw', ctx, { conf: .65 })).body;
  assert.equal(r.round.length, 20);
  assert.deepEqual(Object.keys(r.round[0]).sort(), ['com', 'date', 'id', 'sci', 'time', 'verdict'], 'neither the side, the score nor the file');
  assert.deepEqual((await call(route, 'POST', '/api/trial/blind/draw', ctx, { conf: .65 })).body.round.map(x => x.id), r.round.map(x => x.id), 'an open round goes on');
  for (const x of r.round) assert.match(String((await call(route, 'GET', '/api/trial/blind/sound?id=' + x.id, ctx)).body), x.sci[0] === 'T' ? /^trial/ : /^station/);
  assert.equal((await call(route, 'GET', '/api/trial/blind/sound?id=../x', ctx)).code, 404);
  assert.equal((await call(route, 'POST', '/api/trial/blind/answer', ctx, { id: r.round[0].id, verdict: 'maybe' })).code, 400);
  for (const x of r.round.slice(1)) assert.equal((await call(route, 'POST', '/api/trial/blind/answer', ctx, { id: x.id, verdict: x.sci[0] === 'T' ? 'right' : 'wrong' })).code, 200);
  let s = (await call(route, 'GET', '/api/trial/blind', ctx)).body;
  assert.deepEqual([s.last, s.result.trial.n, s.result.station.n], [null, 0, 0], 'a count that moves would tell the side');
  await call(route, 'POST', '/api/trial/blind/answer', ctx, { id: r.round[0].id, verdict: r.round[0].sci[0] === 'T' ? 'right' : 'wrong' });
  s = (await call(route, 'GET', '/api/trial/blind', ctx)).body;
  assert.equal(s.round, null); assert.ok(s.last.every(x => x.side === (x.sci[0] === 'T' ? 'trial' : 'station')));
  assert.deepEqual([s.result.trial.p, s.result.station.p, s.result.trial.n], [100, 0, 10]);
  assert.equal(birdashDb.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'validations'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM trial_heard WHERE Verdict != ''").get().n, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a song written by the station under its threshold is heard with the station\'s clip', () => {
  const { stationClip, soundPath } = require('../server/routes/trial-blind'), db = new Database(':memory:');
  db.exec('CREATE TABLE detections (Date, Time, Sci_Name, File_Name, Audio_Purged_At)');
  const put = (s, f, gone = null) => db.prepare('INSERT INTO detections VALUES (?,?,?,?,?)').run(DAY, clock(s), 'A', f, gone);
  put(30, 'far.mp3'); put(12, 'near.mp3'); put(10, 'gone.mp3', 1);
  assert.equal(stationClip(db, heard(8, 'A', .9)), 'near.mp3'); assert.equal(stationClip(db, heard(300, 'A', .9)), null);
  for (const bad of ['Trial/../../etc/x.mp3', 'Trial/2026-12-27/../x.mp3', '../x.mp3', '']) assert.equal(soundPath('/tmp', bad), null, bad);
});

test('page: the picture and the sound of both sides are the same length, and the clip has a mute address', () => {
  const js = read('public', 'js', 'bird-blind.js'), html = read('public', 'models.html');
  assert.match(js, /LENGTH = 6/); assert.doesNotMatch(js, /song\.(side|score|conf)/); assert.match(js, /\/sound\?id=/);
  assert.match(html, /js\/bird-blind\.js/); assert.match(html, /app\.component\('blind-listen'/);
});
