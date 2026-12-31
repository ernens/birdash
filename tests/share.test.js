'use strict';
/**
 * Observations to hand over (1.142.0): one per species and day, confirmed one by
 * one; the surprising ones set aside; a file that does not give the address away.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const Database = require('better-sqlite3');
const S = require('../server/lib/share');
const { zip } = require('../server/lib/zip');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const RULES = { rules: { diurnal_night: { enabled: true, species: ['Pica pica'] }, nocturnal_day: { enabled: true, species: ['Strix aluco'] }, out_of_season: { enabled: true } } };
const opts = { from: '2026-12-01', to: '2026-12-31', conf: 0.7, rules: RULES, lat: 50.85, lon: 4.35, calendar: { model: true, species: {} } };

function base() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT, Model TEXT, Audio_Purged_At TEXT);
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, heard TEXT, PRIMARY KEY (date, time, sci_name));
    CREATE TABLE vdb.shared (date TEXT, sci_name TEXT, time TEXT, at TEXT, PRIMARY KEY (date, sci_name));
    CREATE TEMP VIEW active_detections AS SELECT * FROM detections d WHERE NOT EXISTS (SELECT 1 FROM vdb.validations v WHERE v.status = 'rejected' AND v.date = d.Date AND v.time = d.Time AND v.sci_name = d.Sci_Name);`);
  const heard = (date, time, sci, conf, model = 'BirdNET_V2.4', gone = null) => db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,?)').run(date, time, sci, 'fr ' + sci, conf, `X-${Math.round(conf * 100)}-${date}-birdnet-${time}.mp3`, model, gone);
  const said = (date, time, sci, status, at, heard = null) => db.prepare("INSERT OR REPLACE INTO vdb.validations VALUES (?,?,?,?,'',?,?)").run(date, time, sci, status, at, heard);
  return { db, heard, said };
}
const names = l => l.map(o => o.sci);

test('ready: one a day, one by one; aside: at night, or in a batch', () => {
  const { db, heard, said } = base();
  heard('2026-12-10', '10:00:00', 'Pica pica', .9); heard('2026-12-10', '11:00:00', 'Pica pica', .95); heard('2026-12-10', '23:00:00', 'Pica pica', .99);
  said('2026-12-10', '10:00:00', 'Pica pica', 'confirmed', 'a'); said('2026-12-10', '11:00:00', 'Pica pica', 'confirmed', 'b'); said('2026-12-10', '23:00:00', 'Pica pica', 'confirmed', 'c');
  heard('2026-12-11', '23:00:00', 'Pica pica', .9); said('2026-12-11', '23:00:00', 'Pica pica', 'confirmed', 'd');
  heard('2026-12-12', '10:00:00', 'Pica pica', .9); heard('2026-12-13', '10:00:00', 'Pica pica', .9);
  said('2026-12-12', '10:00:00', 'Pica pica', 'confirmed', 'lot'); said('2026-12-13', '10:00:00', 'Pica pica', 'confirmed', 'lot');
  heard('2026-12-14', '09:59:58', 'Turdus merula', .8); heard('2026-12-14', '10:00:04', 'Turdus merula', .8, 'perch_v2');
  said('2026-12-14', '09:59:58', 'Turdus merula', 'confirmed', 'e'); said('2026-12-14', '10:00:04', 'Turdus merula', 'confirmed', 'e');
  const o = S.observations(db, opts);
  assert.deepEqual(o.ready.map(x => [x.date, x.time, x.sci, x.n]), [['2026-12-14', '09:59:58', 'Turdus merula', 2], ['2026-12-10', '11:00:00', 'Pica pica', 3]], 'the clearest by day; one song in two rows is no batch');
  assert.deepEqual(o.aside.map(x => [x.date, x.why]), [['2026-12-13', 'batch'], ['2026-12-12', 'batch'], ['2026-12-11', 'night']]);
});

test('to listen to: clear, heard by both detectors, not answered yet, the rarest first', () => {
  const { db, heard, said } = base();
  for (const d of ['01', '02', '03']) { heard('2026-12-' + d, '10:00:00', 'Turdus merula', .95); heard('2026-12-' + d, '10:00:00', 'Turdus merula', .9, 'perch_v2'); }
  heard('2026-12-05', '10:00:00', 'Grus grus', .97); heard('2026-12-05', '10:00:00', 'Grus grus', .8, 'perch_v2'); heard('2026-12-05', '12:00:00', 'Grus grus', .92);
  heard('2026-12-05', '10:00:00', 'Parus major', .97);                                                   // one detector only
  heard('2026-12-05', '10:00:00', 'Strix aluco', .97); heard('2026-12-05', '10:00:00', 'Strix aluco', .97, 'perch_v2');   // a night bird by day
  let o = S.observations(db, opts);
  assert.deepEqual(o.listen.map(x => [x.sci, x.days]), [['Grus grus', 1], ['Turdus merula', 3]]);
  said('2026-12-05', '10:00:00', 'Grus grus', 'doubtful', 'a');
  o = S.observations(db, opts); assert.equal(o.listen[0].time, '12:00:00', 'no opinion: the next clip');
  said('2026-12-05', '12:00:00', 'Grus grus', 'confirmed', 'b');
  o = S.observations(db, opts); assert.deepEqual([names(o.listen), names(o.ready)], [['Turdus merula'], ['Grus grus']]);
  db.exec("DELETE FROM detections WHERE Model = 'perch_v2'");
  assert.ok(names(S.observations(db, opts).listen).includes('Parus major'), 'a station with one detector');
});

test('three answers without a yes: the species is no longer proposed', () => {
  const { db, heard, said } = base();
  for (let h = 8; h < 14; h++) heard('2026-12-05', `${String(h).padStart(2, '0')}:00:00`, 'Grus grus', .95);
  for (const h of ['08', '09', '10']) said('2026-12-05', h + ':00:00', 'Grus grus', 'rejected', h);
  assert.deepEqual(S.observations(db, opts).listen, []);
});

test('sent: remembered, and told when the answer has changed since', () => {
  const { db, heard, said } = base();
  heard('2026-12-05', '10:00:00', 'Grus grus', .95); said('2026-12-05', '10:00:00', 'Grus grus', 'confirmed', 'a');
  db.exec("INSERT INTO vdb.shared VALUES ('2026-12-05', 'Grus grus', '10:00:00', '2026-12-06T08:00:00Z')");
  let o = S.observations(db, opts); assert.deepEqual([o.ready.length, o.sent.length, o.sent[0].changed], [0, 1, undefined]);
  said('2026-12-05', '10:00:00', 'Grus grus', 'rejected', 'b');
  o = S.observations(db, opts); assert.deepEqual([o.sent.length, o.sent[0].changed], [1, true]);
});

test('the file: nineteen columns, no address unless asked, names of the site', () => {
  const list = [{ date: '2026-12-05', time: '10:01:02', sci: 'Corvus monedula', conf: .9 }], note = () => 'a, "b"';
  const [head, line] = S.csv(list, { lat: 50.123456, lon: 4.987654, note }).split('\r\n');
  assert.equal(head.split(',').length, 19);
  assert.equal(line, '2026-12-05,10:01,Coloeus monedula,50.12,4.99,1000,1,"a, ""b"" (Corvus monedula)",U,True,False,present,unknown,sound trapped,unknown,,birdash-20261205-1001-corvus-monedula,0,');
  assert.equal(head, 'date,time,scientific name,lat,lng,accuracy,number,notes,sex,is certain,is escape,activity,life stage,method,counting method,associated species,external reference,obscurity,embargo date', 'the example of the site');
  assert.deepEqual(Object.values(S.WORDS), ['present', 'unknown', 'sound trapped', 'unknown'], 'the list of the import, in English whatever the page');
  assert.match(S.csv(list, { lat: 50.123456, lon: 4.987654, exact: true, note }), /,50\.1235,4\.9877,100,/);
  assert.match(S.csv(list, { lat: 50.5, lon: 4.9, exact: true, note }), /,50\.5000,4\.9000,100,/, 'always four decimals');
  // Half a hundredth of a degree each way stays under the kilometre announced.
  assert.ok(Math.hypot(0.005 * 111320, 0.005 * 111320) < 1000);
});

const call = (ctx, method, url, body) => new Promise(ok => {
  const req = Object.assign(new (require('events'))(), { method, url }), res = { writeHead(c, h) { this.c = c; this.h = h; }, end(b) { ok({ code: this.c, headers: this.h, body: Buffer.isBuffer(b) ? b : JSON.parse(b) }); } };
  assert.ok(require('../server/routes/share').handle(req, res, url.split('?')[0], ctx));
  if (method === 'POST') { req.emit('data', JSON.stringify(body)); req.emit('end'); }
});

test('the routes: only what is confirmed one by one leaves in the folder', async () => {
  const { db, heard, said } = base(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'share-'));
  heard('2026-12-05', '10:00:00', 'Grus grus', .95); said('2026-12-05', '10:00:00', 'Grus grus', 'confirmed', 'a');
  for (const d of ['06', '07']) { heard(`2026-12-${d}`, '10:00:00', 'Turdus merula', .95); said(`2026-12-${d}`, '10:00:00', 'Turdus merula', 'confirmed', 'lot'); }
  fs.mkdirSync(path.join(dir, '2026-12-05', 'X'), { recursive: true }); fs.writeFileSync(path.join(dir, '2026-12-05', 'X', 'X-95-2026-12-05-birdnet-10:00:00.mp3'), 'sound');
  const side = new Database(':memory:'); side.exec('CREATE TABLE shared (date TEXT, sci_name TEXT, time TEXT, at TEXT, PRIMARY KEY (date, sci_name))');
  const ctx = { db, birdashDb: side, SONGS_DIR: dir, requireAuth: () => true, readJsonFile: () => RULES, parseBirdnetConf: async () => ({ LATITUDE: '50.123456', LONGITUDE: '4.987654', BIRDWEATHER_ID: 'secret-token', BIRDWEATHER_MIN_CONFIDENCE: '0.75' }) };
  const got = (await call(ctx, 'GET', '/api/share?month=2026-12')).body;
  assert.deepEqual([got.month, got.ready.length, got.aside.length, got.birdweather], ['2026-12', 1, 2, { from: .75 }]);
  assert.doesNotMatch(JSON.stringify(got), /secret-token|50\.12|4\.98/, 'neither the token nor the place');
  const items = [{ date: '2026-12-05', sci: 'Grus grus' }, { date: '2026-12-06', sci: 'Turdus merula' }], r = await call(ctx, 'POST', '/api/share/file', { items, note: '{m} {p} %\nx' });
  assert.deepEqual([r.headers['X-Observations'], r.headers['X-Sounds']], ['1', '1']);
  const f = path.join(dir, 'a.zip'); fs.writeFileSync(f, r.body);
  const out = execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("|".join(z.namelist())); print(z.read("observations.csv").decode())', f], { encoding: 'utf8' });
  assert.match(out, /^observations\.csv\|sounds\/birdash-20261205-1000-grus-grus\.mp3\n/); assert.match(out, /BirdNET 95 % x/); assert.doesNotMatch(out, /merula|50\.123/);
  assert.equal((await call(ctx, 'POST', '/api/share/file', { items: items.slice(1) })).code, 409);
  assert.equal((await call(ctx, 'POST', '/api/share/file', { items: [{ date: 'x', sci: '../..' }] })).code, 400);
  await call(ctx, 'POST', '/api/share/sent', { items: [{ ...items[0], time: '10:00:00' }], sent: true }); assert.equal(side.prepare('SELECT COUNT(*) FROM shared').pluck().get(), 1);
  await call(ctx, 'POST', '/api/share/sent', { items: [items[0]], sent: false }); assert.equal(side.prepare('SELECT COUNT(*) FROM shared').pluck().get(), 0);
  assert.equal(require('../server/routes/share').handle({ method: 'POST', url: '/api/share/file' }, {}, '/api/share/file', { requireAuth: () => false }), true, 'nothing without the right to change');
  fs.rmSync(dir, { recursive: true });
});

test('an archive with several files, accents in the names', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), f = path.join(dir, 'a.zip'); fs.writeFileSync(f, zip([{ name: 'é.txt', data: Buffer.from('1') }, { name: 'b', data: Buffer.alloc(0) }]));
  assert.equal(execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(ascii(z.namelist()))', f], { encoding: 'utf8' }).trim(), "['\\xe9.txt', 'b']"); fs.rmSync(dir, { recursive: true });
});

test('the page: an answer only after listening, nothing old ticked by itself', () => {
  const html = read('public/share.html');
  assert.equal((html.match(/<hear-answers [^>]*:heard="heard\.has\(keyOf\(o\)\)"/g) || []).length, 2); assert.match(read('public/js/bird-hear.js'), /:disabled="busy \|\| disabled \|\| !heard"/); assert.match(html, /!o\.why && !old\(o\)/); assert.match(html, /data\.exact \? 'sh_place_exact' : 'sh_place_km'/);
  assert.match(read('server/lib/answers.js'), /function give[^]*?const at = now\(\)/, 'one click, one time');
});
