'use strict';
/**
 * A real backup, then a real return to it: server, a second program that writes
 * in the database, stand-ins only for sudo and systemctl.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { liveStation } = require('./helpers/live-station');

const L = liveStation(7974), { st, P, sleep, ctl, api, script, up, settled, count, kept, history } = L;
test.after(() => L.end());

let name;
test('a backup reads itself back once a month', { timeout: 60000 }, async () => {
  L.fill();
  ctl('start', 'birdash'); await up();
  assert.equal((await api('/validations', { date: '2026-01-10', time: '00:00:00', sciName: 'Turdus merula', status: 'confirmed' })).status, 200);
  L.saveTo();
  assert.equal(script('backup-run.js').status, 0);
  const h = history().pop();
  assert.deepEqual([h.status, h.steps.map(s => [s.id, s.ok])], ['success', [['db', true], ['test', true], ['config', true]]], JSON.stringify(h));
  const { body } = await api('/backup-health');
  assert.equal(body.test.ok, true); assert.equal(body.test.detections, 2000); assert.equal(body.fewer, null);
  script('backup-run.js');
  assert.deepEqual(history().pop().steps.map(s => s.id), ['db', 'config'], 'not every time');
  const { copies } = (await api('/backup-copies')).body;
  assert.equal(copies.length, 1); assert.equal(copies[0].settings, true);
  name = copies[0].name;
});

test('going back needs a check first, and refuses anything but a copy', async () => {
  assert.equal((await api('/backup-restore', { action: 'run', name })).body.code, 'not_checked');
  assert.equal((await api('/backup-restore', { action: 'check', name: '../../etc/passwd' })).status, 400);
  assert.equal((await api('/backup-restore', { action: 'undo' })).body.code, 'nothing_to_undo');
});

test('check, go back, then undo: nothing is lost on either side', { timeout: 120000 }, async () => {
  ctl('start', 'birdengine'); ctl('start', 'birdengine-stability');
  await sleep(700);
  await api('/validations', { date: '2026-02-11', time: '01:01:00', sciName: 'Turdus merula', status: 'rejected' });
  fs.appendFileSync(P.conf, '\nSITE_NAME=Since\n');

  assert.equal((await api('/backup-restore', { action: 'check', name })).status, 200);
  const s = await settled();
  assert.equal(s.state, 'ready', JSON.stringify(s));
  assert.equal(s.info.detections, 2000); assert.equal(s.info.validations, 1);
  assert.ok(s.now.detections > 2000); assert.equal(s.now.validations, 2); assert.equal(s.other, null);

  assert.equal((await api('/backup-restore', { action: 'run', name, settings: true })).status, 200);
  const d = await settled();
  assert.equal(d.state, 'done', JSON.stringify(d));
  assert.equal(count("Model != 'live'"), 2000);
  const live = count("Model = 'live'"); await sleep(600);
  assert.ok(count("Model = 'live'") > live, 'the engine writes in the database put in place');
  assert.equal((await api('/validation-stats')).body.rejected, 0);
  assert.doesNotMatch(fs.readFileSync(P.conf, 'utf8'), /Since/);
  assert.equal(kept().length, 1);
  assert.ok(d.undo.bytes > 0);

  const before = count("Model = 'live'", path.join(st.home, kept()[0], 'birds.db'));
  assert.equal((await api('/backup-restore', { action: 'undo' })).status, 200);
  assert.equal((await settled()).state, 'done');
  assert.ok(count("Model = 'live'") >= before, 'what came after the copy is back');
  assert.equal((await api('/validation-stats')).body.rejected, 1);
  assert.match(fs.readFileSync(P.conf, 'utf8'), /Since/);
  assert.equal(kept().length, 1, 'one way back at a time');

  assert.equal((await api('/backup-restore', { action: 'forget' })).status, 200);
  assert.equal(kept().length, 0);
  assert.equal((await api('/backup-health')).body.restore.undo, null);
});

test('a copy the site cannot start with: the former state returns', { timeout: 120000 }, async () => {
  const had = count(), answers = (await api('/validation-stats')).body;
  assert.equal(script('restore.js', 'check', name).status, 0);
  // Sound for SQLite, but the site refuses it.
  const f = path.join(st.home, '.cache', 'birdash-restore', 'db', 'birds.db'), db = new Database(f);
  db.exec('DROP TABLE detections; CREATE TABLE detections (useless TEXT)'); db.close();
  const r = script('restore.js', 'run', name);
  assert.equal(r.status, 1); assert.match(r.stderr, /site_silent/);
  await up();
  assert.ok(count() >= had); assert.deepEqual((await api('/validation-stats')).body, answers);
  assert.equal(kept().length, 0);
  assert.deepEqual(fs.readdirSync(st.home).filter(x => /restoring|refused/.test(x)), []);
  assert.equal((await api('/backup-health')).body.restore.state, 'failed');
});

test('with the site down and the database destroyed, the command alone is enough', { timeout: 120000 }, async () => {
  for (const s of ['birdengine-stability', 'birdengine', 'birdash']) ctl('stop', s);
  for (const x of ['-wal', '-shm']) fs.rmSync(P.db + x, { force: true });
  fs.writeFileSync(P.db, Buffer.alloc(50000, 7));
  ctl('start', 'birdash'); await up(r => r.status === 503);
  const list = script('restore.js', 'list');
  assert.match(list.stdout, new RegExp(name));
  const c = script('restore.js', 'check', name);
  assert.match(c.stdout, /Copy +: 2000 detections[^]*Station : unreadable/);
  assert.equal(script('restore.js', 'run', name).status, 0);
  await up();
  assert.equal(count(), 2000);
});

test('a damaged archive is refused and nothing moves', { timeout: 60000 }, async () => {
  const f = path.join(P.nas, 'db', name), good = fs.readFileSync(f);
  const bad = Buffer.from(good); bad.fill(0x55, Math.floor(bad.length / 2), Math.floor(bad.length / 2) + 4000);
  fs.writeFileSync(f, bad);
  const r = script('restore.js', 'check', name);
  fs.writeFileSync(f, good);
  assert.equal(r.status, 1); assert.match(r.stderr, /copy_(unreadable|damaged)/);
  assert.equal(count(), 2000);
});

test('a copy with far fewer detections pushes no good copy out, until someone agrees', { timeout: 60000 }, async () => {
  const db = new Database(P.db, { timeout: 5000 }); db.exec("DELETE FROM detections WHERE Date > '2026-03'"); db.close();
  await sleep(1100); script('backup-run.js');
  let h = history().pop();
  assert.equal(h.status, 'success'); assert.equal(h.steps[0].fewer.before, 2000);
  assert.equal(fs.readdirSync(path.join(P.nas, 'db')).length, 2, 'keep = 1, yet both are there');
  assert.equal((await api('/backup-health')).body.fewer.before, 2000);
  await sleep(1100); script('backup-run.js');
  assert.ok(history().pop().steps[0].fewer, 'it does not become normal by itself');
  assert.equal((await api('/backup-accept-count', {})).status, 200);
  assert.equal((await api('/backup-health')).body.fewer, null);
  await sleep(1100); script('backup-run.js');
  h = history().pop();
  assert.equal(h.steps[0].fewer, undefined);
  assert.equal(fs.readdirSync(path.join(P.nas, 'db')).length, 1);
});

test('a backup cut by a power failure is said, and a scheduled one starts again', { timeout: 60000 }, async () => {
  ctl('stop', 'birdash');
  const at = new Date(Date.now() - 600000).toISOString(), n = history().length;
  fs.writeFileSync(path.join(st.repo, 'config', 'backup-status.json'), JSON.stringify({ state: 'running', step: 'db', scheduled: true, startedAt: at, updatedAt: at, pid: 999999 }));
  fs.writeFileSync(path.join(st.repo, 'config', 'apprise.txt'), 'json://127.0.0.1:9\n');
  ctl('start', 'birdash'); await up();
  for (let i = 0; i < 100 && history().length < n + 2; i++) await sleep(200);
  const [cut, again] = history().slice(n);
  assert.deepEqual([cut.status, cut.code, cut.scheduled], ['failed', 'lost', true]);
  assert.deepEqual([again.status, again.scheduled], ['success', true]);
  const log = path.join(st.repo, 'config', 'alerts.log'), said = () => { try { return fs.readFileSync(log, 'utf8'); } catch { return ''; } };
  for (let i = 0; i < 50 && !said(); i++) await sleep(200);
  assert.match(said(), /backup/, 'an alert left');
});

test('the copy an update makes on the station is offered too, even with the backup place away', { timeout: 60000 }, async () => {
  assert.equal(script('snapshot.js', '1.160.0').status, 0);
  const now = count();
  fs.renameSync(P.nas, P.nas + '.away'); L.saveTo(['db'], { destination: 'nfs', nfs: { host: '127.0.0.1', exportPath: '/none' } });
  const { body } = await api('/backup-copies');
  assert.ok(body.error.code); assert.equal(body.copies.length, 1); assert.equal(body.copies[0].version, '1.160.0');
  const db = new Database(P.db, { timeout: 5000 }); db.exec("DELETE FROM detections WHERE Date > '2026-02'"); db.close();
  assert.equal(script('restore.js', 'check', body.copies[0].name).status, 0);
  assert.equal(script('restore.js', 'run', body.copies[0].name).status, 0);
  assert.equal(count(), now);
  assert.equal(script('restore.js', 'check', body.copies[0].name).status, 0, 'copied, not moved: it serves again');
  fs.renameSync(P.nas + '.away', P.nas); L.saveTo();
});

test('settings: only the station\'s own go back', () => {
  process.env.BIRDNET_CONF = P.conf;
  const { settingPlace } = require('../server/lib/backup/restore'), root = path.join(__dirname, '..');
  assert.equal(settingPlace('/home/x/birdash/config/apprise.txt'), path.join(root, 'config', 'apprise.txt'));
  assert.equal(settingPlace('/home/x/birdash/config/local/detection-profiles.json'), path.join(root, 'config', 'local', 'detection-profiles.json'));
  assert.equal(path.basename(settingPlace('/etc/birdnet/birdnet.conf')), 'birdnet.conf');
  for (const f of ['/etc/fstab', '/etc/caddy/Caddyfile', '/etc/systemd/system/birdash.service', '/etc/cron.d/birds-backup', '/home/x/birdash/config/backup.json', '/home/x/birdash/config/backup-count.json', '/home/x/birdash/config/taxonomy-synonyms.json', '/home/x/birdengine/config.toml'])
    assert.equal(settingPlace(f), null, f);
});
