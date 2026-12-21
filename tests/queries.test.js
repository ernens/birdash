'use strict';
/**
 * Faster queries must give the same answers: checked here on a database
 * built for the purpose (groups of several rows, ties on the same second,
 * a species stored under two spellings, rejected rows), then on a copy of
 * the real one before release.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');

function queries() {
  const ctx = { window: {}, BIRD_CONFIG: { defaultConfidence: 0.7 } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'js', 'bird-queries.js'), 'utf8'), ctx);
  return ctx.window.BIRDASH_QUERIES;
}

function station() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
           CREATE INDEX idx_date_time ON detections(Date, Time DESC);
           CREATE INDEX idx_com_sci ON detections(Com_Name, Sci_Name);
           CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
           CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const add = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  const sp = [['Parus major', 'Mésange charbonnière'], ['Erithacus rubecula', 'Rougegorge familier'],
              ['Oriolus oriolus', "Loriot d'Europe"], ['Oriolus oriolus', 'Loriot dEurope'], ['Larus marinus', 'Goéland marin']];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  db.transaction(() => {
    for (let day = 1; day <= 40; day++) {
      const date = `2026-11-${String(day % 30 + 1).padStart(2, '0')}`.replace('2026-11-01', day > 30 ? '2026-12-01' : '2026-11-01');
      const d = day > 30 ? `2026-12-${String(day - 30).padStart(2, '0')}` : date;
      for (let k = 0; k < 25; k++) {
        const time = `${String(5 + Math.floor(rnd() * 15)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}:00`;
        const [sci, com] = sp[k % 7 === 0 ? 4 : Math.floor(rnd() * 4)];
        const n = 1 + Math.floor(rnd() * 3);   // several rows in one group, same second
        for (let i = 0; i < n; i++) add.run(d, time, sci, com, 0.5 + rnd() * 0.5, 'BirdNET', `${d}-${time}-${i}.mp3`);
      }
    }
  })();
  db.exec('INSERT INTO temp.rejected_rows SELECT rowid FROM detections WHERE rowid % 37 = 0');
  return db;
}

test('the latest detections: the same groups, for 1 to 500 of them', () => {
  const Q = queries(); const db = station();
  const old = (n, c) => db.prepare('SELECT Date, Time, Sci_Name, Com_Name, MAX(Confidence) as Confidence, Model, File_Name FROM active_detections WHERE Confidence>=? GROUP BY Date, Time, Com_Name ORDER BY Date DESC, Time DESC LIMIT ?').all(c, n);
  const key = r => [r.Date, r.Time, r.Com_Name, r.Confidence, r.File_Name].join('|');
  for (const c of [0.5, 0.7, 0.95]) for (const n of [1, 2, 3, 10, 57, 500, 5000]) {
    const [sql, params] = Q.latestDetections(n, c);
    const a = old(n, c).map(key), b = db.prepare(sql).all(...params).map(key);
    assert.deepEqual(new Set(b), new Set(a), `n=${n} c=${c}`);
    assert.equal(b.length, a.length);
  }
  // Nothing above the threshold: nothing, as before.
  const [sql, params] = Q.latestDetections(5, 1.01);
  assert.deepEqual(db.prepare(sql).all(...params), []);
});

test('species_stats gets the 0.7 columns, filled once, equal to a full count', () => {
  const db = station();
  // An existing station: the table as it was before 1.75.0.
  db.exec(`CREATE TABLE species_stats (sci_name TEXT PRIMARY KEY, com_name TEXT NOT NULL, total_count INTEGER DEFAULT 0,
           count_07 INTEGER DEFAULT 0, first_date TEXT, last_date TEXT, avg_conf REAL DEFAULT 0, day_count INTEGER DEFAULT 0)`);
  const agg = require('../server/lib/aggregates');
  agg.createTables(db);
  assert.equal(agg.fillSpeciesIfNeeded(db), true);
  assert.equal(agg.fillSpeciesIfNeeded(db), false);
  const want = db.prepare(`SELECT Sci_Name, COUNT(*) n, MIN(Date) f, MAX(Date) l, COUNT(DISTINCT Date) d, ROUND(MAX(Confidence),4) m
    FROM active_detections WHERE Confidence >= 0.7 GROUP BY Sci_Name`).all();
  const got = new Map(db.prepare('SELECT * FROM species_stats').all().map(r => [r.sci_name, r]));
  assert.equal(want.length, 4);   // Oriolus once, whatever its spelling
  for (const w of want) {
    const g = got.get(w.Sci_Name);
    assert.deepEqual([g.count_07, g.first_07, g.last_07, g.days_07], [w.n, w.f, w.l, w.d], w.Sci_Name);
    assert.ok(g.max_conf >= w.m);
  }
  // The daily refresh keeps them.
  db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)').run('2026-12-11', '06:00:00', 'Larus marinus', 'Goéland marin', 0.99, 'BirdNET', 'x.mp3');
  agg.refreshToday(db, '2026-12-11');
  const g = db.prepare("SELECT last_07, max_conf FROM species_stats WHERE sci_name='Larus marinus'").get();
  assert.equal(g.last_07, '2026-12-11');
  assert.ok(g.max_conf >= 0.99);
});

test('the species list reads the new index alone', () => {
  const db = station();
  db.exec('ANALYZE');
  const plan = db.prepare('EXPLAIN QUERY PLAN SELECT DISTINCT Com_Name, Sci_Name FROM active_detections ORDER BY Com_Name').all().map(r => r.detail).join(' ');
  assert.match(plan, /COVERING INDEX idx_com_sci/);
  const src = fs.readFileSync(path.join(ROOT, 'server', 'lib', 'db.js'), 'utf8');
  assert.match(src, /CREATE INDEX IF NOT EXISTS idx_com_sci ON detections\(Com_Name, Sci_Name\)/);
});

test('the server keeps idle connections longer than Caddy (2 min)', async t => {
  const { startStation } = require('./helpers/station');
  const station = await startStation(17499);
  t.after(() => station.stop());
  const http = require('http');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const get = () => new Promise((ok, ko) => http.get({ host: '127.0.0.1', port: 17499, path: '/api/health?light=1', agent }, r => {
    r.resume(); r.on('end', () => ok(r.headers)); }).on('error', ko));
  const h = await get();
  assert.match(h['keep-alive'] || '', /timeout=125/);
  // The same connection still serves after Node's old 5 s limit.
  await new Promise(r => setTimeout(r, 6000));
  const sock = Object.values(agent.freeSockets)[0]?.[0];
  assert.ok(sock && !sock.destroyed, 'idle connection closed by the server before 6 s');
  await get();
  assert.ok(!sock.destroyed);
  agent.destroy();
});
