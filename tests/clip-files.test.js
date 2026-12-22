'use strict';
// Shared clip files (1.92.0): deleting or trashing one detection keeps the
// sound of another detection that uses the same file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const Database = require('better-sqlite3');
const { clipInUse } = require('../server/lib/clip-files');

const SHARED = 'Grive_litorne-98-2026-12-21-birdnet-11:31:45.mp3';
const ALONE = 'Merle_noir-90-2026-12-21-birdnet-08:00:00.mp3';

function station() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT, Confidence FLOAT,
             Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name TEXT, Model TEXT,
             Source TEXT, Audio_Purged_At INTEGER);
           CREATE VIEW active_detections AS SELECT * FROM detections;
           CREATE TABLE detections_trashed (id INTEGER PRIMARY KEY, Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT,
             Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name TEXT,
             Model TEXT, Source TEXT, Audio_Purged_At INTEGER, trashed_at INTEGER, original_path TEXT);`);
  const ins = db.prepare(`INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model)
                          VALUES (?,?,?,?,?,?,?)`);
  ins.run('2026-12-21', '11:32:16', 'Turdus pilaris', 'Grive litorne', 0.9843, SHARED, 'perch_v2_original');
  ins.run('2026-12-21', '11:32:16', 'Turdus pilaris', 'Grive litorne', 0.9753, SHARED, 'BirdNET_GLOBAL_6K_V2.4_Model_FP16');
  ins.run('2026-12-21', '08:00:12', 'Turdus merula', 'Merle noir', 0.90, ALONE, 'perch_v2_original');
  return db;
}

function songs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-'));
  const live = path.join(dir, 'Extracted', 'By_Date');
  for (const [sp, name] of [['Grive_litorne', SHARED], ['Merle_noir', ALONE]]) {
    fs.mkdirSync(path.join(live, '2026-12-21', sp), { recursive: true });
    for (const ext of ['', '.png']) fs.writeFileSync(path.join(live, '2026-12-21', sp, name + ext), 'son');
  }
  return { dir, live, clip: (sp, name) => path.join(live, '2026-12-21', sp, name) };
}

function call(handle, method, pathname, body, ctx) {
  return new Promise(done => {
    const res = { writeHead: (c) => { res.code = c; }, end: (b) => done({ code: res.code, body: JSON.parse(b) }) };
    const req = Object.assign(new EventEmitter(), { method, headers: {} });
    handle(req, res, pathname, ctx);
    req.emit('data', JSON.stringify(body));
    req.emit('end');
  });
}

test('clipInUse: another row, the row itself excluded, the next day, unknown names', () => {
  const db = station();
  const ids = db.prepare('SELECT rowid AS id FROM detections WHERE File_Name = ?').all(SHARED).map(r => r.id);
  assert.equal(clipInUse(db, SHARED), true);
  assert.equal(clipInUse(db, SHARED, [ids[0]]), true, 'the other model still uses it');
  assert.equal(clipInUse(db, SHARED, ids), false);
  assert.equal(clipInUse(db, ALONE, [3]), false);
  db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, File_Name) VALUES ('2026-12-22', '00:00:20', 'Strix aluco', 'Chouette hulotte', 'Chouette_hulotte-80-2026-12-21-birdnet-23:59:50.mp3')").run();
  assert.equal(clipInUse(db, 'Chouette_hulotte-80-2026-12-21-birdnet-23:59:50.mp3'), true, 'a recording that ends after midnight');
  assert.equal(clipInUse(db, ''), false);
  assert.equal(clipInUse(db, 'test.mp3'), false);
});

test('DELETE /api/detections: with the model one row only, a shared clip stays, a clip of its own goes', async () => {
  const { handle } = require('../server/routes/detections');
  const db = station();
  const s = songs();
  const ctx = { requireAuth: () => true, db, dbWrite: db, SONGS_DIR: s.live };

  let r = await call(handle, 'DELETE', '/api/detections',
    { date: '2026-12-21', time: '11:32:16', comName: 'Grive litorne', model: 'perch_v2_original' }, ctx);
  assert.equal(r.code, 200);
  assert.deepEqual([r.body.deleted, r.body.filesKept], [1, 1]);
  assert.equal(db.prepare("SELECT Model FROM detections WHERE Com_Name = 'Grive litorne'").get().Model, 'BirdNET_GLOBAL_6K_V2.4_Model_FP16');
  assert.ok(fs.existsSync(s.clip('Grive_litorne', SHARED)), 'BirdNET row keeps its sound');

  r = await call(handle, 'DELETE', '/api/detections', { date: '2026-12-21', time: '11:32:16', comName: 'Grive litorne' }, ctx);
  assert.deepEqual([r.body.deleted, r.body.filesKept], [1, 0]);
  assert.ok(!fs.existsSync(s.clip('Grive_litorne', SHARED)));
  assert.ok(!fs.existsSync(s.clip('Grive_litorne', SHARED) + '.png'));

  r = await call(handle, 'DELETE', '/api/detections', { date: '2026-12-21', time: '08:00:12', comName: 'Merle noir', model: 'BirdNET' }, ctx);
  assert.equal(r.code, 404, 'another model: nothing deleted');
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test('DELETE /api/detections without the model still deletes every row of that second (older pages)', async () => {
  const { handle } = require('../server/routes/detections');
  const db = station();
  const s = songs();
  const r = await call(handle, 'DELETE', '/api/detections', { date: '2026-12-21', time: '11:32:16', comName: 'Grive litorne' },
    { requireAuth: () => true, db, dbWrite: db, SONGS_DIR: s.live });
  assert.deepEqual([r.body.deleted, r.body.filesKept], [2, 0]);
  assert.ok(!fs.existsSync(s.clip('Grive_litorne', SHARED)));
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test('trash: a clip another detection uses is copied, not moved; the last one moves it', async () => {
  const { handle } = require('../server/routes/purge');
  const db = station();
  const s = songs();
  const ctx = { requireAuth: () => true, db, dbWrite: db, SONGS_DIR: s.live };
  const trashed = path.join(s.dir, 'Trashed', 'By_Date', '2026-12-21', 'Grive_litorne', SHARED);
  const [perch, birdnet] = db.prepare('SELECT rowid AS id FROM detections WHERE File_Name = ? ORDER BY rowid').all(SHARED).map(r => r.id);

  let r = await call(handle, 'POST', '/api/purge/trash', { rowids: [perch] }, ctx);
  assert.equal(r.body.trashed, 1);
  assert.ok(fs.existsSync(s.clip('Grive_litorne', SHARED)), 'BirdNET row keeps its sound');
  assert.ok(fs.existsSync(trashed) && fs.existsSync(trashed + '.png'), 'the trashed row has its copy');

  r = await call(handle, 'POST', '/api/purge/trash', { rowids: [birdnet] }, ctx);
  assert.equal(r.body.trashed, 1);
  assert.ok(!fs.existsSync(s.clip('Grive_litorne', SHARED)), 'nobody left: moved');
  assert.ok(fs.existsSync(trashed));
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test('quality: a renamed clip still counts in its recording for model agreement', () => {
  const { agreementKey } = require('../server/routes/quality');
  const row = (File_Name) => ({ Sci_Name: 'Turdus pilaris', Date: '2026-12-21', Time: '11:32:16', File_Name });
  assert.equal(agreementKey(row(SHARED)), 'Turdus pilaris|rec|2026-12-21|11:31:45');
  assert.equal(agreementKey(row(SHARED.replace('.mp3', '_2.mp3'))), 'Turdus pilaris|rec|2026-12-21|11:31:45');
});
