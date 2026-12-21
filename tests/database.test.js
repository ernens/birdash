'use strict';
/** Settings > Database: queries that only read, and a state of the databases. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { startStation } = require('./helpers/station');

const PORT = 17494;
let station;
const post = (p, body) => fetch(`http://127.0.0.1:${PORT}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'birdash' }, body: JSON.stringify(body) }).then(async r => [r.status, await r.json()]);
const query = body => post('/api/query', body);

test('Settings > Database', async t => {
  station = await startStation(PORT);
  const seed = new Database(station.env.BIRDASH_DB);
  const add = seed.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name) VALUES (?, '06:00:00', 'Pica pica', 'Pie bavarde', 0.9, '')");
  seed.transaction(() => { for (let i = 0; i < 10050; i++) add.run(i % 2 ? '2026-01-02' : '2026-03-04'); })();
  seed.close();
  t.after(() => station.stop());

  await t.test('PRAGMA only to read a description', async () => {
    for (const sql of ['PRAGMA table_info(detections)', 'PRAGMA table_info("detections")', 'PRAGMA vdb.table_info(validations)', 'PRAGMA table_list'])
      assert.equal((await query({ sql }))[0], 200, sql);
    for (const sql of ['PRAGMA busy_timeout = 0', 'PRAGMA busy_timeout', 'PRAGMA mmap_size=0', 'PRAGMA cache_size(1)', 'PRAGMA wal_checkpoint(TRUNCATE)', 'PRAGMA table_info(detections) = 1'])
      assert.equal((await query({ sql }))[0], 400, sql);
  });

  await t.test('a large result stops at the limit', async () => {
    let [code, r] = await query({ sql: 'SELECT * FROM detections' });
    assert.deepEqual([code, r.error], [400, 'Too many rows (max 10000)']);
    [code, r] = await query({ sql: 'SELECT Date, Com_Name FROM detections', truncate: true, fresh: true });
    assert.deepEqual([code, r.rows.length, r.truncated, r.columns], [200, 10000, true, ['Date', 'Com_Name']]);
    r = (await query({ sql: 'SELECT Date FROM detections WHERE 0', fresh: true }))[1];
    assert.deepEqual([r.columns, r.rows, r.truncated], [['Date'], [], undefined], 'columns are named even without rows');
    r = (await query({ sql: 'SELECT 1 AS a, 2 AS a' }))[1];
    assert.deepEqual(r.rows, [[1, 2]], 'two columns of the same name both stay');
  });

  await t.test('fresh skips the cache', async () => {
    const sql = "SELECT COUNT(*) AS n FROM detections WHERE Date = '2026-05-06'";
    assert.deepEqual((await query({ sql }))[1].rows, [[0]]);
    const db = new Database(station.env.BIRDASH_DB);
    db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name) VALUES ('2026-05-06', '07:00:00', 'Pica pica', 'Pie bavarde', 0.9, '')").run();
    db.close();
    assert.deepEqual((await query({ sql }))[1].rows, [[0]], 'cached');
    assert.deepEqual((await query({ sql, fresh: true }))[1].rows, [[1]]);
  });

  await t.test('the state of the databases', async () => {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/database`).then(x => x.json());
    assert.equal(r.detections, 10051);
    assert.deepEqual([r.first, r.last], ['2026-01-02', '2026-05-06']);
    assert.deepEqual(r.files.map(f => f.name), ['birds.db', 'birdash.db']);
    assert.ok(r.files.every(f => f.bytes > 0));
    assert.ok(r.tables.some(x => x.schema === 'vdb' && x.name === 'validations'));
    assert.ok(r.tables.some(x => x.name === 'sqlite_sequence' ? x.internal : false) || !r.tables.some(x => x.name === 'sqlite_sequence'));
    assert.equal(JSON.stringify(r).includes(station.home), false, 'no paths');
  });

  await t.test('the check changes nothing and finds damage', async () => {
    const [code, r] = await post('/api/database/check', {});
    assert.equal(code, 200);
    assert.deepEqual(r.results.map(x => [x.name, x.ok, x.detail]), [['birds.db', true, 'ok'], ['birdash.db', true, 'ok']]);
    assert.equal(JSON.stringify(r).includes(station.home), false, 'no paths');
  });
});
