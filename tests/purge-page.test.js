'use strict';
/**
 * Purge (1.110.0): what a filter selects, what is protected, the moves to the
 * trash and back, the final deletion, and the page.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const Database = require('better-sqlite3');
const lib = require('../server/lib/purge');
const route = require('../server/routes/purge');
const { pendingDays } = require('../server/routes/detections');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original', D = '2026-12-01';
const clip = (sp, t) => `${sp}-90-${D}-birdnet-${t}.mp3`;

function station() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-')), songs = path.join(dir, 'Extracted', 'By_Date');
  const db = new Database(':memory:');
  const cols = `Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT,
    Overlap FLOAT, File_Name TEXT, Model TEXT, Source TEXT, Audio_Purged_At INTEGER, Audio_Missing TEXT`;
  db.exec(`ATTACH ':memory:' AS vdb; CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, heard TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (${cols}); CREATE INDEX dt ON detections(Date, Time); CREATE TABLE detections_trashed (id INTEGER PRIMARY KEY, ${cols}, trashed_at INTEGER, original_path TEXT);`);
  const ins = db.prepare('INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?,?,?,?,?,?,?)');
  const say = db.prepare("INSERT INTO vdb.validations VALUES (?,?,?,?,?,'',NULL)");
  const add = (t, sci, com, conf, model, file, status, notes = '') => {
    ins.run(D, t, sci, com, conf, file, model); if (status) say.run(D, t, sci, status, notes);
    if (file) { const d = path.join(songs, D, com); fs.mkdirSync(d, { recursive: true }); for (const e of ['', '.png']) fs.writeFileSync(path.join(d, file + e), 'son'); }
  };
  add('08:00:00', 'Turdus merula', 'Merle', 0.9, BN, clip('Merle', '08:00:00'), 'rejected');            // 1
  add('08:01:00', 'Turdus merula', 'Merle', 0.5, PERCH, clip('Merle', '08:01:00'), 'confirmed');        // 2
  add('08:02:00', 'Turdus merula', 'Merle', 0.8, PERCH, clip('Merle', '08:02:00'), 'rejected', 'calibration'); // 3
  add('08:03:00', 'Strix aluco', 'Chouette', 0.7, BN, null, null);                                     // 4: no sound
  add('08:04:00', 'Strix aluco', 'Chouette', 0.6, BN, clip('Chouette', '08:04:00'), null);             // 5, shared with 6
  add('08:04:03', 'Strix aluco', 'Chouette', 0.95, PERCH, clip('Chouette', '08:04:00'), 'doubtful');   // 6
  const ctx = { requireAuth: () => true, db, dbWrite: db, SONGS_DIR: songs, refreshRejected() { this.reread = (this.reread || 0) + 1; } };
  return { dir, songs, db, ctx, live: (sp, t) => path.join(songs, D, sp, clip(sp, t)), bin: (sp, t) => path.join(dir, 'Trashed', 'By_Date', D, sp, clip(sp, t)), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
function call(ctx, method, url, body, headers = {}) {
  require('../server/lib/result-cache').clearAll();
  return new Promise(ok => {
    let out = '';
    const res = { writeHead(s) { this.status = s; this.headersSent = true; }, write(b) { out += b; }, end(b) { this.writableEnded = true; ok({ status: this.status, text: out, body: b ? JSON.parse(b) : null }); } };
    const req = Object.assign(new EventEmitter(), { method, url, headers });
    assert.ok(route.handle(req, res, url.split('?')[0], ctx), url);
    if (method === 'POST') { req.emit('data', JSON.stringify(body)); req.emit('end'); }
  });
}
const ids = r => r.body.rows.map(x => x.id).sort();
const item = r => ({ id: r.id, key: r.key });
const exists = f => fs.existsSync(f) && fs.existsSync(f + '.png');

test('what a filter selects', async () => {
  const s = station(), list = async q => ids(await call(s.ctx, 'GET', '/api/purge/list?' + q));
  assert.deepEqual(await list('status=rejected'), [1, 3]); assert.deepEqual(await list('status=none'), [4, 5]);
  assert.deepEqual(await list('max=0.7'), [2, 5], 'the threshold itself is not under it'); assert.deepEqual(await list('min=0.9'), [1, 6]);
  assert.deepEqual(await list('det=perch'), [2, 3, 6]); assert.deepEqual(await list('sci=Strix%20aluco&det=birdnet'), [4, 5]);
  assert.deepEqual(await list('from=2026-12-02'), []);
  assert.deepEqual(await list('nosound=1'), [4]);
  fs.unlinkSync(s.live('Merle', '08:00:00'));
  assert.deepEqual(await list('nosound=1'), [1, 4], 'a file gone from the disk');
  const { body: st } = await call(s.ctx, 'GET', '/api/purge/stats');
  assert.deepEqual([st.total, st.rejected, st.nosound, st.held, st.trash], [6, 2, 1, 2, 0]);
  assert.equal((await call(s.ctx, 'GET', '/api/purge/summary')).status, 400, 'never everything by mistake');
  s.done();
});

test('the listens are found by their index, whatever the filter', () => {
  const s = station();
  for (const f of [{}, { status: 'none' }, { status: 'rejected' }, { max: '0.7' }, { view: 'trash' }]) {
    const q = lib.sqlOf(lib.readFilter(f)), plan = s.db.prepare(`EXPLAIN QUERY PLAN SELECT d.*, v.status FROM ${q.from} ${q.where}`).all(...q.params).map(x => x.detail).join(' | ');
    assert.doesNotMatch(plan, /AUTOMATIC|SCAN v LEFT/, JSON.stringify(f));
  }
  s.done();
});

test('a filter: the summary, the protected ones, the exact number or nothing', async () => {
  const s = station(), { body: sum } = await call(s.ctx, 'GET', '/api/purge/summary?sci=Turdus%20merula');
  assert.deepEqual([sum.total, sum.n, sum.held, sum.bytes], [3, 1, { confirmed: 1, random: 1 }, 6]);
  const send = b => call(s.ctx, 'POST', '/api/purge/trash', { filter: { sci: 'Turdus merula' }, ...b });
  const no = await send({ expect: 2 }); assert.deepEqual([no.status, no.body.error, no.body.n], [409, 'changed', 1]);
  assert.equal(s.db.prepare('SELECT COUNT(*) FROM detections').pluck().get(), 6);
  const yes = await send({ expect: 1 }); assert.deepEqual([yes.body.done, yes.body.days], [1, 0], 'a rejected one counted nowhere');
  assert.ok(exists(s.bin('Merle', '08:00:00')) && !fs.existsSync(s.live('Merle', '08:00:00')));
  assert.equal((await send({ expect: 2, force: true })).body.done, 2);
  assert.ok(s.ctx.reread >= 2, 'the numbers of the rejected rows are read again');
  for (const b of [{}, { filter: {} }, { filter: { view: 'trash' } }, { items: [{ id: 5 }] }, { rowids: [5] }]) assert.equal((await call(s.ctx, 'POST', '/api/purge/trash', b)).status, 400, JSON.stringify(b));
  s.done();
});

test('chosen lines: the row shown, the protected ones, no sound, a shared clip', async () => {
  const s = station(), rows = (await call(s.ctx, 'GET', '/api/purge/list?limit=50')).body.rows, by = Object.fromEntries(rows.map(r => [r.id, r]));
  let r = await call(s.ctx, 'POST', '/api/purge/trash', { items: [{ id: 5, key: by[4].key }, item(by[2]), item(by[4]), { id: 99, key: 'x' }] });
  assert.deepEqual([r.body.done, r.body.held, r.body.failed, r.body.why.map(w => w.why)], [1, 1, 2, ['changed', 'changed']]);
  assert.ok(s.db.prepare('SELECT 1 FROM detections WHERE rowid = 5').get(), 'another row under that number: left alone');
  r = await call(s.ctx, 'POST', '/api/purge/trash', { items: [item(by[5])] });
  assert.ok(exists(s.live('Chouette', '08:04:00')) && exists(s.bin('Chouette', '08:04:00')), 'still played by the other detector');
  assert.ok(pendingDays() >= 0);
  const gone = await call(s.ctx, 'POST', '/api/purge/restore', { batch: r.body.batch });
  assert.deepEqual([gone.body.done, exists(s.live('Chouette', '08:04:00')), fs.existsSync(s.bin('Chouette', '08:04:00'))], [1, true, false]);
  s.done();
});

test('undo puts back the batch only; a rejected one stays rejected; never twice', async () => {
  const s = station(), before = s.db.prepare('SELECT * FROM detections ORDER BY Time').all();
  const a = (await call(s.ctx, 'POST', '/api/purge/trash', { filter: { status: 'rejected' }, expect: 1 })).body;
  const b = (await call(s.ctx, 'POST', '/api/purge/trash', { filter: { sci: 'Strix aluco' }, expect: 3 })).body;
  assert.notEqual(a.batch, b.batch, 'two in the same second stay apart');
  const st = (await call(s.ctx, 'GET', '/api/purge/stats')).body; assert.deepEqual(st.batches.map(x => [x.at, x.n, x.species]), [[b.batch, 3, 1], [a.batch, 1, 1]]);
  const back = await call(s.ctx, 'POST', '/api/purge/restore', { batch: b.batch }); assert.deepEqual([back.body.done, back.body.failed], [3, 0]);
  assert.equal(s.db.prepare('SELECT COUNT(*) FROM detections_trashed').pluck().get(), 1);
  // The engine wrote the same detection again meanwhile.
  s.db.prepare("INSERT INTO detections SELECT Date, Time, Sci_Name, Com_Name, Confidence, Lat, Lon, Cutoff, Week, Sens, Overlap, File_Name, Model, Source, Audio_Purged_At, Audio_Missing FROM detections_trashed").run();
  assert.deepEqual((await call(s.ctx, 'POST', '/api/purge/restore', { batch: a.batch })).body.why[0].why, 'exists');
  s.db.prepare("DELETE FROM detections WHERE Time = '08:00:00'").run();
  assert.equal((await call(s.ctx, 'POST', '/api/purge/restore', { batch: a.batch })).body.done, 1);
  assert.deepEqual(s.db.prepare('SELECT * FROM detections ORDER BY Time').all(), before);
  assert.deepEqual(ids(await call(s.ctx, 'GET', '/api/purge/list?status=rejected')).length, 2);
  assert.ok(!fs.existsSync(path.join(s.dir, 'Trashed', 'By_Date', D)), 'empty folders go');
  s.done();
});

test('for good: the word, shared clips, folders that hold something', async () => {
  const s = station();
  await call(s.ctx, 'POST', '/api/purge/trash', { filter: { sci: 'Strix aluco', det: 'birdnet' }, expect: 2 });
  await call(s.ctx, 'POST', '/api/purge/trash', { filter: { sci: 'Strix aluco' }, expect: 1 });
  const rows = (await call(s.ctx, 'GET', '/api/purge/list?view=trash')).body.rows, bn = rows.find(r => r.file && r.model === BN);
  assert.equal((await call(s.ctx, 'POST', '/api/purge/delete', { ids: [bn.id] })).status, 400);
  assert.equal((await call(s.ctx, 'POST', '/api/purge/delete', { confirm: 'DELETE' })).status, 404, 'nothing named: nothing deleted');
  assert.equal((await call(s.ctx, 'POST', '/api/purge/delete', { confirm: 'DELETE', ids: [bn.id] })).body.done, 1);
  assert.ok(exists(s.bin('Chouette', '08:04:00')), 'the other trashed row still has it');
  const other = path.join(s.dir, 'Trashed', 'By_Date', D, 'Autre'); fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'x.mp3'), 'son');
  const all = (await call(s.ctx, 'POST', '/api/purge/delete', { confirm: 'DELETE', all: true })).body;
  assert.deepEqual([all.done, all.files], [2, 2]);
  assert.ok(!fs.existsSync(path.dirname(s.bin('Chouette', '08:04:00'))) && fs.existsSync(path.join(other, 'x.mp3')));
  assert.equal(s.db.prepare('SELECT COUNT(*) FROM vdb.validations').pluck().get(), 4, 'the verdicts stay');
  s.done();
});

test('retention: only what is older than the 90 days', async () => {
  const s = station(), now = Math.floor(Date.now() / 1000);
  await call(s.ctx, 'POST', '/api/purge/trash', { filter: { sci: 'Strix aluco' }, expect: 3 });
  s.db.prepare("UPDATE detections_trashed SET trashed_at = ? WHERE Model = ?").run(now - 91 * 86400, BN);
  assert.deepEqual(await route.runRetention(s.ctx), { purged: 2, removed: 0 });
  assert.ok(exists(s.bin('Chouette', '08:04:00')));
  s.done();
});

test('progress is streamed, one job at a time, a name that leaves the folder is refused', async () => {
  const s = station(), sse = { accept: 'text/event-stream' };
  const [a, b] = await Promise.all([call(s.ctx, 'POST', '/api/purge/trash', { filter: { sci: 'Strix aluco' }, expect: 3 }, sse), call(s.ctx, 'POST', '/api/purge/trash', { filter: { status: 'rejected' }, expect: 1 })]);
  const ev = a.text.split('\n\n').filter(Boolean).map(l => JSON.parse(l.slice(6)));
  assert.deepEqual(ev[0], { progress: 0, total: 3 }); assert.deepEqual([ev[ev.length - 1].done, ev[ev.length - 1].ok], [3, true]);
  assert.ok(ev.slice(0, -1).every(e => e.done === undefined)); assert.deepEqual([b.status, b.body.error], [409, 'busy']);
  assert.equal(lib.pathsOf('../../x-90-2026-12-01-birdnet-08:00:00.mp3', '/songs'), null); assert.equal(lib.pathsOf('', '/songs'), null);
  s.done();
});

test('no other way out for a detection', () => {
  const src = fs.readdirSync(path.join(ROOT, 'server'), { recursive: true }).filter(f => f.endsWith('.js')).filter(f => /DELETE FROM detections\b/.test(read('server/' + f)));
  assert.deepEqual(src.map(f => f.replace(/\\/g, '/')), ['lib/purge.js']);
});

test('the page: every function and text given, nothing loaded for nothing', () => {
  const html = read('public/purge.html');
  assert.doesNotMatch(html, /birdQuery|SELECT |v-html|toISOString|\.png|window\.confirm|\bprompt\(/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => !new RegExp('\\b' + f + '\\b').test(ret)), []);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const [, k] of html.matchAll(/'((?:pg|ph|gp|ll|rr|validation|nav)_[a-z0-9A-Z_]*[a-z0-9A-Z]|close|cancel|error)'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const k of ['rejected', 'below', 'nosound']) assert.ok(d['pg_c_' + k] && d['pg_h_' + k]);
    for (const k of ['rejected', 'doubtful', 'none', 'confirmed']) assert.ok(d['pg_s_' + k]);
    for (const k of ['pg_trashed', 'pg_restored', 'pg_deleted']) assert.ok(d[k] && d[k + '_one']);
    assert.equal(d.pg_word, d.pg_word.toUpperCase());
  }
});
