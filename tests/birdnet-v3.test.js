'use strict';
// BirdNET V3 (1.127.0): one rule for the three detectors, its installation,
// the profiles, and the model on trial.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { EventEmitter } = require('events');
const Database = require('better-sqlite3');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const { family } = require('../server/lib/detectors');
const T = require('../server/lib/trial');

const V3 = 'BirdNET_V3.0_Global_12K_FP16_pruned';
const NAMES = { [V3]: 'birdnet3', 'BirdNET+_V3.0_Global_12K_FP16': 'birdnet3', BirdNET_GLOBAL_6K_V2_4_Model_FP16: 'birdnet', 'BirdNET_GLOBAL_6K_V2.4_Model_FP16': 'birdnet', BirdNET_6K_GLOBAL_MODEL: 'birdnet', BirdNET: 'birdnet', perch_v2_fp16: 'perch', Perch_v2: 'perch', '': 'birdnet' };

test('one rule tells the detectors apart: server, pages, engine', () => {
  const src = read('public', 'js', 'bird-shared.js'), body = src.slice(src.indexOf('  function family(m)'), src.indexOf('  function shortModel(m)'));
  const page = vm.runInNewContext(body + '; family');
  for (const [m, f] of Object.entries(NAMES)) { assert.equal(family(m), f, m); assert.equal(page(m), f, m); }
  const py = read('engine', 'models.py'), fn = py.slice(py.indexOf('def family(name):'), py.indexOf('\n\n\n', py.indexOf('def family(name):')));
  assert.deepEqual(JSON.parse(execFileSync('python3', ['-c', `import json,re\n${fn}\nprint(json.dumps({n: family(n) for n in json.loads(${JSON.stringify(JSON.stringify(Object.keys(NAMES)))})}))`])), NAMES);
});

test('the stored names: a V3 bird keeps the name its history is under', () => {
  const names = JSON.parse(read('config', 'birdnet-v3-names.json')).names, ebird = new Set(read('config', 'ebird-taxonomy.csv').split('\n').map(l => l.split(',')[0]));
  assert.ok(ebird.size > 9000);
  assert.equal(names['Nannus troglodytes'], 'Troglodytes troglodytes'); assert.equal(names['Coloeus monedula'], 'Corvus monedula'); assert.equal(names['Astur gentilis'], 'Accipiter gentilis');
  assert.equal(new Set(Object.values(names)).size, Object.keys(names).length);
});

const file = (d, t) => ({ Date: d, Time: t, Seconds: 45 }), heard = (d, t, sci, c = .8, v = '') => ({ Date: d, Time: t, Sci_Name: sci, Com_Name: sci, Confidence: c, File_Name: 'x.mp3', Verdict: v });
const row = (d, t, sci) => ({ d, t, sci, com: sci });

test('trial: only the recordings it had, songs rather than rows', () => {
  const files = [file('2026-12-26', '08:00:00'), file('2026-12-26', '08:00:45'), file('2026-12-26', '23:59:30')];
  assert.equal(T.covered(files).length, 2, 'two that follow make one');
  const r = T.compare({ files,
    station: [row('2026-12-26', '08:00:10', 'A'), row('2026-12-26', '08:00:12', 'A'), row('2026-12-26', '08:01:00', 'B'), row('2026-12-26', '09:00:00', 'A'), row('2026-12-27', '00:00:05', 'C')],
    heard: [heard('2026-12-26', '08:00:20', 'A'), heard('2026-12-26', '08:00:50', 'A', .9, 'wrong'), heard('2026-12-26', '08:00:30', 'D', .7, 'right')] });
  assert.deepEqual(r.songs, { both: 1, trial: 2, station: 2 }, 'B, and C past midnight, were missed; nine o\'clock was not heard');
  assert.deepEqual(Object.fromEntries(r.species.map(s => [s.sci, s.kind])), { A: 'both', B: 'station', C: 'station', D: 'trial' });
  assert.deepEqual([r.right, r.wrong], [1, 1]); assert.ok(Math.abs(r.hours - 135 / 3600) < 1e-9);
});

test('trial: a song the station kept silent about, by its pause, is not a find', () => {
  const x = { files: [file('2026-12-26', '08:00:00'), file('2026-12-26', '08:00:45')], station: [row('2026-12-26', '08:00:01', 'A')], heard: [heard('2026-12-26', '08:00:50', 'A')] };
  assert.equal(T.compare(x).songs.trial, 1); assert.equal(T.compare({ ...x, pause: 300 }).songs.trial, 0);
  assert.equal(T.alone(x).length, 1); assert.equal(T.alone({ ...x, pause: 300 }).length, 0);
});

const call = (route, method, url, ctx, body) => new Promise((resolve, reject) => {
  const req = new EventEmitter(); req.method = method; req.url = url; req.headers = {};
  let code; const res = { writeHead: c => { code = c; }, end: b => resolve({ code, body: JSON.parse(b) }) };
  if (!route.handle(req, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
  if (method === 'POST') { req.emit('data', JSON.stringify(body)); req.emit('end'); }
});

test('GET /api/trial, its songs, and an answer that validates nothing', async () => {
  const route = require('../server/routes/trial'), db = new Database(':memory:');
  const ctx = { db, dbWrite: db, requireAuth: () => true, parseBirdnetConf: async () => ({ TRIAL_MODEL: V3, BIRDNET3_CONFIDENCE: '0.65' }) };
  db.exec('CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model, Audio_Purged_At); CREATE VIEW active_detections AS SELECT * FROM detections');
  assert.equal((await call(route, 'GET', '/api/trial', ctx)).body.result, undefined, 'an engine that never tried a model');
  db.exec(`CREATE TABLE trial_heard (Date, Time, Sci_Name, Com_Name, Confidence, Model, Source, File_Name, Verdict DEFAULT ''); CREATE TABLE trial_files (Date, Time, Seconds, Model, Source)`);
  const day = require('../server/lib/local-date').localDateStr();
  db.prepare('INSERT INTO trial_files VALUES (?, ?, 45, ?, ?)').run(day, '00:00:00', V3, '');
  for (const [t, s, c] of [['00:00:05', 'Pica pica', .9], ['00:00:06', 'Turdus merula', .55]]) db.prepare('INSERT INTO trial_heard (Date, Time, Sci_Name, Com_Name, Confidence, Model, Source, File_Name) VALUES (?,?,?,?,?,?,?,?)').run(day, t, s, s, c, V3, '', 'a.mp3');
  let r = (await call(route, 'GET', '/api/trial', ctx)).body;
  assert.deepEqual([r.on, r.conf, r.result.recordings, r.result.songs.trial], [true, .65, 1, 1]);
  assert.equal((await call(route, 'GET', '/api/trial?conf=0.5', ctx)).body.result.songs.trial, 2);
  const s = (await call(route, 'GET', '/api/trial/songs?sci=Pica%20pica', ctx)).body.songs[0];
  assert.deepEqual([s.file, s.verdict], ['a.mp3', '']);
  assert.equal((await call(route, 'POST', '/api/trial/judge', ctx, { ...s, verdict: 'right' })).code, 200);
  assert.equal((await call(route, 'POST', '/api/trial/judge', ctx, { ...s, verdict: 'maybe' })).code, 400);
  assert.equal((await call(route, 'POST', '/api/trial/judge', ctx, { ...s, time: '01:00:00', verdict: 'right' })).code, 404);
  r = (await call(route, 'GET', '/api/trial', ctx)).body;
  assert.equal(r.result.right, 1, 'the answer shows at once');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM detections').get().n, 0);
});

test('installation: asked once, told as a task, the reason of a failure kept', () => {
  const lib = require('../server/lib/birdnet-v3'), tasks = require('../server/lib/tasks'), started = [];
  const start = () => { const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter(); started.push(p); return p; };
  lib.install({ python: 'py', start }); lib.install({ python: 'py', start });
  assert.equal(started.length, 1);
  started[0].stdout.emit('data', '{"done": 50, "to'); started[0].stdout.emit('data', 'tal": 100}\n');
  assert.equal(lib.state().percent, 50); assert.equal(tasks.list().running.find(x => x.kind === 'models').percent, 50);
  started[0].stdout.emit('data', '{"error": "checksum", "file": "x"}\n'); started[0].emit('close', 1);
  assert.deepEqual([lib.state().percent, lib.state().error], [null, 'checksum']);
  lib.install({ python: 'py', start }); assert.equal(lib.state().error, null, 'a new try starts clean');
  started[1].stdout.emit('data', '{"ok": true}\n'); started[1].emit('close', 0);
  assert.equal(lib.state().error, null); assert.equal(tasks.list().ended.pop().outcome, 'ok');
  const bytes = [...read('engine', 'get_birdnet_v3.py').matchAll(/, (\d{6,}),$/gm)].reduce((n, m) => n + +m[1], 0);
  assert.equal(lib.state().bytes, bytes, 'the size announced is the size asked for');
  assert.ok(read('engine', 'models.py').includes(`"${lib.MODEL}"`));
});

test('settings: six choices, and a profile for each', () => {
  const page = read('public', 'settings.html'), modes = page.match(/const MODES = \{(.*?)\};/)[1];
  const ids = [...modes.matchAll(/(\w+): \[/g)].map(m => m[1]);
  assert.deepEqual(ids, ['both', 'v3_perch', 'v3_birdnet', 'birdnet', 'v3', 'perch']);
  // The pairs offered are those the engine can check, in its order.
  const checks = [...read('engine', 'engine.py').matchAll(/^ {4}\("(\w+)", "(\w+)"\): \(\(/gm)].map(m => `['${m[1]}', '${m[2]}']`).sort();
  assert.deepEqual([...modes.matchAll(/\['\w+', '\w+'\]/g)].map(m => m[0]).sort(), checks);
  const { SETTINGS_VALIDATORS: V } = require('../server/lib/config'), { profiles } = JSON.parse(read('config', 'detection-profiles.json'));
  for (const p of Object.values(profiles)) for (const s of ['v3', 'v3_perch', 'v3_birdnet']) for (const [k, v] of Object.entries(p.values[s])) assert.ok(V[k](v), `${p.label} ${s} ${k}`);
  assert.ok(V.TRIAL_MODEL('') && V.TRIAL_MODEL(V3) && !V.TRIAL_MODEL('../x'));
  const fr = JSON.parse(read('public', 'i18n', 'fr.json'));
  for (const id of ids) assert.ok(fr['det_mode_' + id] && fr[`det_mode_${id}_d`], id);
});

test('its geographic model is not offered as a detector', () => {
  assert.match(read('server', 'routes', 'system.js'), /NON_DETECTION = .*Geomodel/);
});
