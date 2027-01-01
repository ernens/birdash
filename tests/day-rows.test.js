'use strict';
// The figures of each day kept in memory (1.168.1): always those of a whole
// read, whoever wrote in the meantime, and only the days that changed read again.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const view = require('../server/lib/active-view');
const dayRows = require('../server/lib/day-rows');

const TODAY = '2026-03-20';
const WHAT = { kind: 'test', row: ([d, s, n]) => ({ d, s, n }), sql: 'SELECT Date, Sci_Name, COUNT(*) FROM active_detections WHERE Confidence >= ? AND Date BETWEEN ? AND ? GROUP BY Date, Sci_Name' };
const plain = x => JSON.parse(JSON.stringify(x));

/** As on the station: the server reads on one connection, the engine writes on another. */
function station(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-dayrows-')), file = path.join(dir, 'birds.db');
  const w = new Database(file);
  w.pragma('journal_mode = WAL');
  w.exec('CREATE TABLE detections (Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT, Confidence FLOAT, File_Name TEXT, Model TEXT); CREATE INDEX i1 ON detections(Date, Time); CREATE INDEX i2 ON detections(Date, Sci_Name)');
  const put = (d, s, time = '08:00:00', k = .8) => w.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)').run(d, time, s, s, k, 'a.mp3', 'BirdNET');
  for (let m = 1; m <= 3; m++) for (let d = 1; d <= 20; d++) if (d !== 13) for (let i = 0; i < 1 + d % 3; i++) put(`2026-0${m}-${String(d).padStart(2, '0')}`, i % 2 ? 'Pica pica' : 'Parus major', `0${i}:00:00`);
  const db = new Database(file);
  db.exec("ATTACH ':memory:' AS vdb; CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, PRIMARY KEY (date, time, sci_name))");
  view.create(db);
  t.after(() => { dayRows.forget(); db.close(); w.close(); fs.rmSync(dir, { recursive: true }); });
  const reads = [], prepare = db.prepare;
  db.prepare = sql => { const s = prepare.call(db, sql); if (sql !== WHAT.sql) return s; return { raw() { s.raw(); return this; }, iterate: (c, a, b) => { reads.push([a, b]); return s.iterate(c, a, b); }, all: (...x) => s.all(...x) }; };
  return { db, w, put, reads, kept: (today = TODAY) => dayRows.past(db, WHAT, .7, today),
    whole: (today = TODAY) => db.prepare(WHAT.sql).raw().all(.7, '0000', today).filter(r => r[0] < today).map(WHAT.row) };
}

test('the same rows as one read, then nothing read at all', t => {
  const s = station(t);
  assert.deepEqual(plain(s.kept()), plain(s.whole()));
  assert.equal(s.reads.length, 3, 'a month at a time'); s.reads.length = 0;
  s.kept(); assert.equal(s.reads.length, 0);
  assert.equal(s.kept('2026-03-21').length, s.whole('2026-03-21').length, 'the next day, yesterday joins');
  assert.deepEqual(s.reads, [['2026-03-20', '2026-03-20']]);
});

test('an answer: its day alone is read again', t => {
  const s = station(t);
  s.kept(); s.reads.length = 0;
  s.db.prepare("INSERT INTO vdb.validations VALUES ('2026-02-05', '00:00:00', 'Parus major', 'rejected')").run();
  view.refresh(s.db); dayRows.forget([{ date: '2026-02-05', sci_name: 'Parus major' }]);
  assert.deepEqual(plain(s.kept()), plain(s.whole()));
  assert.deepEqual(s.reads, [['2026-02-05', '2026-02-05']]);
});

test('another program writes or deletes: seen without being told', t => {
  const s = station(t);
  s.kept(); s.reads.length = 0;
  s.put(TODAY, 'Turdus merula'); s.kept();
  assert.equal(s.reads.length, 0, 'the detections of today change nothing of the days before');
  s.put('2026-01-13', 'Turdus merula'); s.put('2026-03-04', 'Turdus merula');
  assert.deepEqual(plain(s.kept()), plain(s.whole())); assert.equal(s.reads.length, 2);
  s.w.prepare("DELETE FROM detections WHERE Date = '2026-02-10'").run();
  assert.deepEqual(plain(s.kept()), plain(s.whole()));
  s.w.prepare("DELETE FROM detections WHERE Date = '2026-02-11'").run(); s.put('2026-02-12', 'Turdus merula');
  assert.deepEqual(plain(s.kept()), plain(s.whole()), 'both at once');
});

test('read ahead of need: nothing is left to read, and an answer on the way is not lost', async t => {
  const s = station(t), going = dayRows.warm(s.db, WHAT, .7, TODAY, 5);
  s.db.prepare("INSERT INTO vdb.validations VALUES ('2026-01-05', '00:00:00', 'Parus major', 'rejected')").run();
  view.refresh(s.db); dayRows.forget([{ date: '2026-01-05' }]);
  await going; s.reads.length = 0;
  assert.deepEqual(plain(s.kept()), plain(s.whole()));
  assert.deepEqual(s.reads, [['2026-01-05', '2026-01-05']]);
});

test('nobody waits for the forecast of the wind; one that fails leaves the last one', async () => {
  const M = require('../server/routes/migrations'), src = fs.readFileSync(path.join(__dirname, '..', 'server/routes/migrations.js'), 'utf8');
  assert.doesNotMatch(src, /await (askWind|windAhead)/);
  const daily = { time: ['2027-01-01', '2027-01-02'], wind_direction_10m_dominant: [220, 230], wind_speed_10m_max: [20, 25], precipitation_sum: [0, 1] };
  await M.askWind(50, 5, async () => ({ json: async () => ({ daily }) }));
  assert.deepEqual(M.windAhead('2027-01-02'), [{ date: '2027-01-02', dir: 230, wind: 25, rain: 1 }], 'a day that is over is no longer said');
  let asked = 0; await M.askWind(50, 5, async () => { asked++; throw new Error('no internet'); });
  assert.equal(asked, 0, 'not before three hours');
});

test('the pairs of yesterday are given at once while those of today are made', async t => {
  const { pairs } = require('../server/routes/compare'), s = station(t);
  const first = await pairs(s.db), now = Date.now;
  Date.now = () => now() + 25 * 3600 * 1000;
  t.after(() => { Date.now = now; });
  let done = false; const p = pairs(s.db).then(l => { done = true; return l; });
  await Promise.resolve(); await Promise.resolve();
  assert.ok(done, 'no reading to wait for'); assert.equal(await p, first);
  await new Promise(r => setTimeout(r, 200));
  assert.notEqual(await pairs(s.db), first, 'then the new ones');
});
