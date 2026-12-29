'use strict';
/** Settings > Services: what may be deleted, and above all what may not. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Database = require('better-sqlite3');
const cleanup = require('../server/lib/cleanup');
const { localDateOffset } = require('../server/lib/local-date');
const { startStation } = require('./helpers/station');

const ROOT = path.join(__dirname, '..');
const day = n => localDateOffset(-n);
const STATE = path.join(ROOT, 'config', 'auto-purge.json'), LOG = path.join(ROOT, 'config', 'auto-purge.log');

/** A station in a temporary folder: one 1000-byte sound and one 3000-byte image per detection. */
function make(t, list, conf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-')), songs = path.join(dir, 'By_Date');
  fs.mkdirSync(songs);
  // The state and the log sit next to the code: put them back afterwards.
  const before = [STATE, LOG].map(f => fs.existsSync(f) ? fs.readFileSync(f) : null);
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); [STATE, LOG].forEach((f, i) => before[i] === null ? fs.rmSync(f, { force: true }) : fs.writeFileSync(f, before[i])); });
  const db = new Database(':memory:'), birdashDb = new Database(':memory:');
  db.exec('CREATE TABLE detections (Date, Time, Com_Name, Sci_Name, File_Name, Audio_Purged_At); CREATE TABLE favorites (com_name, sci_name)');
  birdashDb.exec("CREATE TABLE validations (date, time, sci_name, status, notes DEFAULT '', heard)");
  const files = {};
  list.forEach(([id, age, name = 'Merle noir', sci = 'Turdus merula'], i) => {
    const date = day(age), time = `06:00:${String(i).padStart(2, '0')}`, dirName = name.replace(/ /g, '_');
    const file = `${dirName}-90-${date}-birdnet-${time}.mp3`;
    fs.mkdirSync(path.join(songs, date, dirName), { recursive: true });
    files[id] = path.join(songs, date, dirName, file);
    fs.writeFileSync(files[id], Buffer.alloc(1000)); fs.writeFileSync(files[id] + '.png', Buffer.alloc(3000));
    db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,NULL)').run(date, time, name, sci, file);
  });
  const ctx = { db, dbWrite: db, birdashDb, SONGS_DIR: songs, conf, parseBirdnetConf: async () => ctx.conf };
  return { ctx, db, birdashDb, files, left: () => Object.keys(files).filter(k => fs.existsSync(files[k])).sort().join('') };
}
/** Pretends the disk has `total` bytes, `used` of them taken. */
function fakeDisk(t, used, total) {
  const real = fs.promises.statfs;
  fs.promises.statfs = async () => ({ blocks: total, bfree: total - used, bavail: total - used, bsize: 1 });
  t.after(() => { fs.promises.statfs = real; });
}

test('keeps everything unless it is told otherwise', async t => {
  for (const conf of [{}, null, { AUDIO_CLEANUP: 'keep' }, { AUDIO_CLEANUP: 'yes' }, { AUDIO_CLEANUP: '', FULL_DISK: 'purge', PURGE_THRESHOLD: '50', AUDIO_RETENTION_DAYS: '7' }]) {
    assert.equal(cleanup.policy(conf).mode, 'keep');
    const s = make(t, [['a', 900], ['b', 1]], conf);
    assert.deepEqual(await cleanup.clean(s.ctx), { skipped: 'keep' });
    assert.equal(s.left(), 'ab');
  }
  // A setting out of range falls back to the one that deletes least.
  assert.deepEqual(cleanup.policy({ AUDIO_CLEANUP: 'age', AUDIO_RETENTION_DAYS: '0', PURGE_THRESHOLD: 'x' }), { mode: 'age', days: 365, threshold: 99 });
});

test('settings that cannot be read delete nothing', async t => {
  const s = make(t, [['a', 900]], {});
  s.ctx.parseBirdnetConf = async () => { throw new Error('unreadable'); };
  await assert.rejects(cleanup.clean(s.ctx));
  s.ctx.parseBirdnetConf = async () => ({ AUDIO_CLEANUP: 'age', AUDIO_RETENTION_DAYS: '30', PURGE_THRESHOLD: '99' });
  await assert.rejects(cleanup.clean({ ...s.ctx, birdashDb: null }), /validations/);
  await assert.rejects(cleanup.clean({ ...s.ctx, SONGS_DIR: s.ctx.SONGS_DIR + '/none' }), /recordings/);
  assert.equal(s.left(), 'a');
  assert.equal(s.db.prepare('SELECT COUNT(Audio_Purged_At) n FROM detections').get().n, 0);
});

test('age: old ones go, with everything that must stay kept', async t => {
  fakeDisk(t, 10, 100);
  const s = make(t, [['a', 100], ['b', 100, 'Bouvreuil pivoine', 'Pyrrhula pyrrhula'], ['c', 100, 'Gimpel', 'Pyrrhula pyrrhula'], ['d', 100], ['e', 100], ['f', 100], ['g', 100], ['h', 20]], { AUDIO_CLEANUP: 'age', AUDIO_RETENTION_DAYS: '30', PURGE_THRESHOLD: '95' });
  s.db.prepare("INSERT INTO favorites VALUES ('Bouvreuil pivoine', '')").run();   // c: the same species in another language
  const review = (n, status, notes) => s.birdashDb.prepare('INSERT INTO validations VALUES (?,?,?,?,?,NULL)').run(day(100), `06:00:0${n}`, 'Turdus merula', status, notes);
  review(3, 'confirmed', ''); review(4, 'doubtful', ''); review(5, 'rejected', 'wind'); review(6, 'rejected', '');
  const p = await cleanup.preview(s.ctx, cleanup.policy(s.ctx.conf));
  assert.deepEqual([p.count, p.bytes, p.species, p.estimated, s.left()], [2, 8000, 1, false, 'abcdefgh']);
  const r = await cleanup.clean(s.ctx);
  assert.deepEqual([r.count, s.left()], [2, 'bcdefh']);
  assert.equal(fs.existsSync(s.files.a + '.png'), false);
  assert.deepEqual(s.db.prepare('SELECT COUNT(*) n, COUNT(Audio_Purged_At) gone FROM detections').get(), { n: 8, gone: 2 }, 'the detections stay');
  assert.equal((await cleanup.clean(s.ctx)).count, 0);
});

test('two detections sharing a file: one to keep is enough', async t => {
  fakeDisk(t, 10, 100);
  const s = make(t, [['a', 100]], { AUDIO_CLEANUP: 'age', AUDIO_RETENTION_DAYS: '30' });
  const d = s.db.prepare('SELECT * FROM detections').get();
  s.db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,NULL)').run(d.Date, '06:30:00', d.Com_Name, d.Sci_Name, d.File_Name);
  s.birdashDb.prepare("INSERT INTO validations VALUES (?, '06:30:00', ?, 'confirmed', '', NULL)").run(d.Date, d.Sci_Name);
  await cleanup.clean(s.ctx);
  assert.equal(s.left(), 'a');
});

test('full: just enough, oldest first, never the last 7 days', async t => {
  const list = [['a', 50], ['b', 40], ['c', 30], ['d', 20], ['e', 3]], conf = { AUDIO_CLEANUP: 'full', PURGE_THRESHOLD: '90' };
  await t.test('under the limit: nothing', async t2 => {
    fakeDisk(t2, 89000, 100000);
    const s = make(t2, list, conf);
    assert.equal((await cleanup.clean(s.ctx)).count, 0); assert.equal(s.left(), 'abcde');
  });
  await t.test('above: down to one point below', async t2 => {
    fakeDisk(t2, 95000, 100000);                       // 6000 bytes too many: two recordings
    const s = make(t2, list, conf);
    assert.equal((await cleanup.preview(s.ctx, cleanup.policy(conf))).count, 2);
    assert.equal((await cleanup.clean(s.ctx)).count, 2); assert.equal(s.left(), 'cde');
  });
  await t.test('the recent ones stay, and it says it is not enough', async t2 => {
    fakeDisk(t2, 100000, 100000);
    const s = make(t2, list, { ...conf, PURGE_THRESHOLD: '50' });
    const r = await cleanup.clean(s.ctx);
    assert.deepEqual([r.count, r.short, s.left()], [4, true, 'e']);
  });
});

test('set back to "keep everything" while deleting: it stops', async t => {
  fakeDisk(t, 10, 100);
  const s = make(t, Array.from({ length: 60 }, (_, i) => [String.fromCharCode(0x4e00 + i), 100]), { AUDIO_CLEANUP: 'age', AUDIO_RETENTION_DAYS: '30' });
  let reads = 0;
  s.ctx.parseBirdnetConf = async () => (++reads === 1 ? { AUDIO_CLEANUP: 'age', AUDIO_RETENTION_DAYS: '30' } : { AUDIO_CLEANUP: 'keep' });
  assert.equal((await cleanup.clean(s.ctx)).count, 0);
  assert.equal(s.left().length, 60);
});

test('the routes: a look deletes nothing, deleting takes a confirmation', async t => {
  const port = 17493, station = await startStation(port);
  t.after(() => station.stop());
  const songs = station.env.BIRDASH_SONGS_DIR;
  fs.mkdirSync(songs, { recursive: true });
  const call = (p, body) => fetch(`http://127.0.0.1:${port}${p}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'birdash' }, body: JSON.stringify(body) }).then(async r => [r.status, await r.json()]);
  const [code, s] = await call('/api/storage');
  assert.equal(code, 200); assert.ok(s.disk.percent >= 0); assert.equal(s.backedUp, false); assert.equal(s.last, null);
  const [c2, p] = await call('/api/storage/preview', { AUDIO_CLEANUP: 'age', AUDIO_RETENTION_DAYS: '7', PURGE_THRESHOLD: '99' });
  assert.deepEqual([c2, p.count, p.mode], [200, 0, 'age'], JSON.stringify(p));
  assert.equal((await call('/api/storage/clean', {}))[0], 400);
  assert.equal((await call('/api/storage/clean', { confirm: true }))[0], 409, 'the saved settings keep everything');
  assert.equal((await call('/api/settings/auto-purge'))[0], 404);
});

function migrate(t, conf, state, cron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm021-')), bin = path.join(dir, 'bin');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'config')); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'sudo'), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'crontab'), `#!/bin/sh\nif [ "$1" = "-l" ]; then cat "${dir}/cron"; else cat > "${dir}/cron.new" && mv "${dir}/cron.new" "${dir}/cron"; fi\n`, { mode: 0o755 });
  const file = path.join(dir, 'birdnet.conf');
  fs.writeFileSync(file, conf); fs.writeFileSync(path.join(dir, 'cron'), cron || '');
  if (state) fs.writeFileSync(path.join(dir, 'config', 'auto-purge.json'), state);
  fs.writeFileSync(path.join(dir, 'config', 'auto-purge.log'), '[a] disabled — skipping\n[b] done purged=3\n');
  const run = () => { const r = spawnSync('bash', [path.join(ROOT, 'scripts/migrations/021-storage.sh')], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, REPO_DIR: dir, BIRDNET_CONF: file } }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  assert.doesNotMatch(run(), /already applied/); assert.match(run(), /already applied/);
  return { conf: fs.readFileSync(file, 'utf8'), cron: fs.readFileSync(path.join(dir, 'cron'), 'utf8'), log: fs.readFileSync(path.join(dir, 'config', 'auto-purge.log'), 'utf8') };
}

test('migration 021: only a station that deleted already goes on deleting', t => {
  const old = 'SITE_NAME="A"\nFULL_DISK=purge\nMAX_FILES_SPECIES=0\nPRIVACY_THRESHOLD=1\nPRIVACY_FILTER_ENABLED=1\nPURGE_THRESHOLD=95';
  const off = migrate(t, old, '{\n  "enabled": false\n}', '0 3 * * * /x/engine/purge_audio.sh >> /tmp/p.log 2>&1\n5 4 * * * other\n');
  assert.equal(off.conf, 'SITE_NAME="A"\nPRIVACY_FILTER_ENABLED=1\nPURGE_THRESHOLD=95\nAUDIO_CLEANUP=keep\n');
  assert.equal(off.cron, '5 4 * * * other\n'); assert.equal(off.log, '[b] done purged=3\n');
  assert.match(migrate(t, old, null).conf, /AUDIO_CLEANUP=keep/);
  assert.match(migrate(t, old, '{"enabled": true}').conf, /AUDIO_CLEANUP=age/);
});
