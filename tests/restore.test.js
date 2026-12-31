'use strict';
/**
 * A real backup, then a real return to it: server, a second program that writes
 * in the database, stand-ins only for sudo and systemctl.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Database = require('better-sqlite3');

// A backup never goes under /tmp: this station lives in a folder of the user's.
const base = fs.mkdtempSync(path.join(os.homedir(), '.birdash-restore-test-'));
process.env.TMPDIR = base;
const { createStation } = require('./helpers/station');

const PORT = 7974, URL = `http://127.0.0.1:${PORT}`;
const st = createStation();
const P = { db: path.join(st.home, 'birds.db'), own: path.join(st.repo, 'birdash.db'), nas: path.join(st.home, 'nas'), pids: path.join(st.home, 'pids'), conf: path.join(st.home, 'birdnet.conf') };
const env = { ...st.env, BIRDASH_PORT: String(PORT), BIRDASH_RESTORE_WAIT_S: '12', BIRDENGINE_STATUS: path.join(st.home, 'none.json') };
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.mkdirSync(P.pids);
fs.writeFileSync(path.join(st.home, 'engine.js'), `
  const db = new (require(${JSON.stringify(require.resolve('better-sqlite3'))}))(process.argv[2]); db.pragma('journal_mode = WAL');
  setInterval(() => { try { db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (date('now'), time('now'), 'Pica pica', 'Pie', .9, '', 'live')").run(); } catch (e) { console.error(e.message); } }, 100);`);
fs.writeFileSync(path.join(st.home, 'bin', 'sudo'), '#!/bin/sh\n[ "$1" = -n ] && shift\nexec "$@"\n', { mode: 0o755 });
fs.writeFileSync(path.join(st.home, 'bin', 'systemctl'), `#!/bin/sh
P=${P.pids}/$2
up() { [ -f $P ] && kill -0 $(cat $P) 2>/dev/null; }
case "$1" in
  is-active) if up; then echo active; else echo inactive; exit 3; fi ;;
  stop) echo "stop $2" >> ${P.pids}/log; if up; then kill $(cat $P); while kill -0 $(cat $P) 2>/dev/null; do sleep 0.05; done; fi; rm -f $P ;;
  start) up && exit 0; echo "start $2" >> ${P.pids}/log
    case $2 in
      birdash) nohup ${process.execPath} ${st.repo}/server/server.js > ${st.home}/server.log 2>&1 & ;;
      *) nohup ${process.execPath} ${st.home}/engine.js ${P.db} > ${st.home}/$2.log 2>&1 & ;;
    esac; echo $! > $P ;;
esac
`, { mode: 0o755 });
const ctl = (...a) => spawnSync(path.join(st.home, 'bin', 'systemctl'), a, { env, encoding: 'utf8' });
const script = (name, ...a) => spawnSync(process.execPath, [path.join(st.repo, 'scripts', name), ...a], { cwd: st.repo, env, encoding: 'utf8', timeout: 90000 });
const api = async (p, body) => {
  const r = await fetch(URL + '/api' + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  return { status: r.status, body: await r.json() };
};
const up = async () => { for (let i = 0; i < 100; i++) { try { if ((await fetch(URL + '/api/health')).ok) return; } catch { /* not yet */ } await sleep(100); } throw new Error('server: ' + fs.readFileSync(path.join(st.home, 'server.log'), 'utf8').slice(-800)); };
const settled = async () => { for (let i = 0; i < 200; i++) { try { const r = (await api('/backup-health')).body.restore; if (!['checking', 'restoring'].includes(r.state)) return r; } catch { /* stopped meanwhile */ } await sleep(200); } throw new Error('never ended'); };
const count = (where = '1=1', f = P.db) => { const db = new Database(f, { readonly: true }); try { return db.prepare(`SELECT COUNT(*) FROM detections WHERE ${where}`).pluck().get(); } finally { db.close(); } };
const kept = () => fs.readdirSync(st.home).filter(f => f.startsWith('before-restore-'));
const history = () => JSON.parse(fs.readFileSync(path.join(st.repo, 'config', 'backup-history.json'), 'utf8'));

test.after(() => {
  for (const s of ['birdengine-stability', 'birdengine', 'birdash']) ctl('stop', s);
  fs.rmSync(base, { recursive: true, force: true });
});

let name;
test('a backup reads itself back once a month', { timeout: 60000 }, async () => {
  const db = new Database(P.db);
  db.exec('CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL, Model VARCHAR(50), Source TEXT)');
  const put = db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?, ?, 'Turdus merula', 'Merle noir', .9, ?, 'BirdNET')");
  db.transaction(() => { for (let i = 0; i < 2000; i++) put.run(`2026-0${1 + i % 9}-1${i % 10}`, `0${i % 10}:${String(i % 60).padStart(2, '0')}:00`, `Merle_noir-90-x-${i}.mp3`); })();
  db.close();
  ctl('start', 'birdash'); await up();
  assert.equal((await api('/validations', { date: '2026-01-10', time: '00:00:00', sciName: 'Turdus merula', status: 'confirmed' })).status, 200);
  fs.writeFileSync(path.join(st.repo, 'config', 'backup.json'), JSON.stringify({ version: 2, destination: 'local', content: ['db', 'config'], schedule: 'manual', keep: 1, monthly: false, local: { path: P.nas } }));
  assert.equal(script('backup-run.js').status, 0);
  const h = history().pop();
  assert.deepEqual([h.status, h.steps.map(s => [s.id, s.ok])], ['success', [['db', true], ['test', true], ['config', true]]], JSON.stringify(h));
  const { body } = await api('/backup-health');
  assert.equal(body.test.ok, true); assert.equal(body.test.detections, 2000); assert.equal(body.fewer, null);
  script('backup-run.js');
  assert.deepEqual(history().pop().steps.map(s => s.id), ['db', 'config'], 'not every time');
  const copies = (await api('/backup-copies')).body;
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
  ctl('start', 'birdash'); await sleep(1500);
  await assert.rejects(fetch(URL + '/api/health'));
  const list = script('restore.js', 'list');
  assert.match(list.stdout, new RegExp(name));
  const c = script('restore.js', 'check', name);
  assert.match(c.stdout, /Copy +: 2000 detections[^]*Station : unreadable/);
  assert.equal(script('restore.js', 'run', name).status, 0);
  ctl('start', 'birdash'); await up();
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

test('settings: only the station\'s own go back', () => {
  process.env.BIRDNET_CONF = P.conf;
  const { settingPlace } = require('../server/lib/backup/restore'), root = path.join(__dirname, '..');
  assert.equal(settingPlace('/home/x/birdash/config/apprise.txt'), path.join(root, 'config', 'apprise.txt'));
  assert.equal(settingPlace('/home/x/birdash/config/local/detection-profiles.json'), path.join(root, 'config', 'local', 'detection-profiles.json'));
  assert.equal(path.basename(settingPlace('/etc/birdnet/birdnet.conf')), 'birdnet.conf');
  for (const f of ['/etc/fstab', '/etc/caddy/Caddyfile', '/etc/systemd/system/birdash.service', '/etc/cron.d/birds-backup', '/home/x/birdash/config/backup.json', '/home/x/birdash/config/backup-count.json', '/home/x/birdash/config/taxonomy-synonyms.json', '/home/x/birdengine/config.toml'])
    assert.equal(settingPlace(f), null, f);
});
