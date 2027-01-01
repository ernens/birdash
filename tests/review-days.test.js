'use strict';
// The songs to check kept day by day (1.168.0): the same list as one read of the
// whole period, and after an answer only its days are read again.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const view = require('../server/lib/active-view');
const flagging = require('../server/lib/flagging');
const queue = require('../server/lib/review-queue');
const { FREE } = require('../server/lib/listens');

const B = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', P = 'perch_v2_original';
const RULES = { auto_flag: true, rules: { nocturnal_day: { enabled: true, species: ['Strix aluco'] }, diurnal_night: { enabled: true, species: ['Pica pica', 'Corvus corone'] },
  mimic: { enabled: true, mimics: ['Acrocephalus palustris'], minutes: 5 }, isolated_low_confidence: { enabled: true, max_daily_count: 1, max_confidence: 0.75 } } };
const AT = { lat: 50.8, lon: 4.4, calendar: null };

function station() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT, File_Name VARCHAR(100) NOT NULL, Model VARCHAR(50), Audio_Purged_At INTEGER);
    CREATE INDEX i1 ON detections(Date, Time); CREATE INDEX i2 ON detections(Date, Sci_Name); CREATE INDEX i3 ON detections(Sci_Name);
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT DEFAULT '', updated_at TEXT, heard TEXT, PRIMARY KEY (date, time, sci_name))`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)'), sp = ['Strix aluco', 'Pica pica', 'Corvus corone', 'Acrocephalus palustris', 'Parus major'];
  let x = 7;                                    // always the same draw
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }, two = n => String(n).padStart(2, '0');
  db.transaction(() => {
    for (let d = new Date(2026, 2, 1, 12); d < new Date(2026, 4, 20); d.setDate(d.getDate() + 1)) {
      const date = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
      if (date.endsWith('-13')) continue;       // a day without the station
      for (let i = 0; i < 30; i++) {
        const s = sp[Math.floor(rnd() * sp.length)], time = [rnd() * 24, rnd() * 60, rnd() * 60].map(v => two(Math.floor(v))).join(':');
        ins.run(date, time, s, s, Math.round((0.5 + rnd() / 2) * 100) / 100, `${date}-${i}.mp3`, rnd() < 0.5 ? B : P);
      }
    }
  })();
  view.create(db);
  return db;
}
const whole = (db, from, to, conf = 0.7) => queue.songs(db, flagging.flagDetections(db, RULES, { dateFrom: from, dateTo: to, ...AT }), { conf, quiet: {} });
const plain = o => JSON.parse(JSON.stringify(o));

test('day by day or all at once: the same songs, in the same order', async () => {
  const days = require('../server/lib/review-days'), db = station();
  const read = (from, to, conf = 0.7) => days.read(db, { dateFrom: from, dateTo: to, rules: RULES, ...AT, conf, quiet: {}, rulesKey: 'r', songsKey: ':' + conf });
  days.forget();
  for (const [a, b] of [['2026-04-29', '2026-05-02'], ['1900-01-01', '2026-12-31'], ['2026-03-10', '2026-04-20'], ['2026-04-13', '2026-04-13']])
    for (const conf of [0.7, 0.9]) { const w = await whole(db, a, b, conf); assert.deepEqual(plain(await read(a, b, conf)), plain(w), `${a} ${b} ${conf}`); }
  const w = await whole(db, '1900-01-01', '2026-12-31');
  assert.ok(w.open.length > 100 && w.below.length > 20);

  // Two answers on two days: those days alone are read again, and the list follows.
  const songs = [w.open[0], w.open[w.open.length - 1]], put = db.prepare("INSERT INTO vdb.validations (date, time, sci_name, status) VALUES (?, ?, ?, ?)");
  songs.forEach((d, i) => d.times.forEach(time => put.run(d.date, time, d.sci_name, i ? 'confirmed' : 'rejected')));
  view.refresh(db); days.forget(songs);
  const seen = [], prepare = db.prepare;
  db.prepare = function (sql) { const s = prepare.call(db, sql); if (!/INSERT OR IGNORE|SELECT DISTINCT Date FROM detections WHERE Date BETWEEN \? AND \? ORDER/.test(sql) && /ORDER BY \+Time/.test(sql)) return { all: (date, sci) => { seen.push(date); return s.all(date, sci); } }; return s; };
  const after = plain(await read('1900-01-01', '2026-12-31'));
  db.prepare = prepare;
  assert.deepEqual([...new Set(seen)].sort(), songs.map(d => d.date).sort(), 'no other day is read');
  assert.deepEqual(after, plain(await whole(db, '1900-01-01', '2026-12-31')));
  assert.equal(after.open.length, w.open.length - 2);
});

test('an answer that comes during a read is not lost', async () => {
  const days = require('../server/lib/review-days'), db = station();
  const read = () => days.read(db, { dateFrom: '1900-01-01', dateTo: '2026-12-31', rules: RULES, ...AT, conf: 0.7, quiet: {}, rulesKey: 'r', songsKey: '' });
  days.forget();
  const first = read(), d = (await whole(db, '2026-05-01', '2026-05-10')).open[0];
  d.times.forEach(time => db.prepare("INSERT INTO vdb.validations (date, time, sci_name, status) VALUES (?, ?, ?, 'confirmed')").run(d.date, time, d.sci_name));
  view.refresh(db); days.forget([d]);
  await first;
  assert.deepEqual(plain(await read()), plain(await whole(db, '1900-01-01', '2026-12-31')));
});

test('songs nobody judged: counted once, then the species of the answer alone', async () => {
  const days = require('../server/lib/review-days'), db = station(), q = { dateFrom: '1900-01-01', dateTo: '2026-12-31', conf: 0.7, status: 'open' };
  days.forget();
  const before = await days.unjudgedCounts(db, q);
  assert.deepEqual(before, await queue.unjudged(db, q));
  const r = db.prepare("SELECT Date AS date, Time AS time, Sci_Name AS sci_name FROM detections WHERE Sci_Name = 'Parus major' AND Confidence > 0.8 LIMIT 1").get();
  db.prepare("INSERT INTO vdb.validations (date, time, sci_name, status) VALUES (?, ?, ?, 'confirmed')").run(r.date, r.time, r.sci_name);
  days.forget([r]);
  assert.deepEqual(await days.unjudgedCounts(db, q), await queue.unjudged(db, q));
});

test('a few days alone, a month in one read', () => {
  const { spans } = require('../server/lib/review-days');
  assert.deepEqual(spans(['2026-03-01', '2026-03-09']), [['2026-03-01', '2026-03-01'], ['2026-03-09', '2026-03-09']]);
  assert.deepEqual(spans(['2026-03-31', '2026-04-01', '2026-04-02', '2026-04-03', '2026-04-04', '2026-04-20']), [['2026-03-31', '2026-03-31'], ['2026-04-01', '2026-04-20']]);
});

test('the clips that can still be drawn: an answer is found by its key, not by reading them all', () => {
  const db = station(), plan = db.prepare(`EXPLAIN QUERY PLAN SELECT COUNT(*) ${FREE} AND d.Sci_Name = ?`).all('2026-01-01', 0.7, 'Pica pica').map(x => x.detail);
  assert.ok(plan.some(x => /^SEARCH v /.test(x)) && !plan.some(x => /^SCAN v/.test(x)), plan.join('; '));
  // The columns of the detections are declared DATE and TIME: not compared as they are.
  const fs = require('fs'), path = require('path'), S = path.join(__dirname, '..', 'server');
  for (const dir of ['lib', 'routes']) for (const f of fs.readdirSync(path.join(S, dir)).filter(x => x.endsWith('.js')))
    for (const m of fs.readFileSync(path.join(S, dir, f), 'utf8').matchAll(/(?:EXISTS \(SELECT 1 FROM|LEFT JOIN) (?:vdb\.)?validations v (?:WHERE|ON) v\.date = ([^ ]+)/g)) assert.doesNotMatch(m[1], /^\w+\.Date/, `${dir}/${f}: ${m[0]}`);
});
