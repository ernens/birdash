'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-backup-test-'));
process.env.BIRDASH_STATE_DIR = path.join(tmp, 'state');
process.env.BIRDASH_BACKUP_CONFIG = path.join(tmp, 'backup.json');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const cfg = require('../server/lib/backup/config');
const sch = require('../server/lib/backup/schedule');
const { classify, testTarget, makeTarget } = require('../server/lib/backup/targets');

const smb = { host: 'nas', share: 'B', user: 'u', pass: 'pa,ss"w$rd é', remotePath: 'x' };
const stored = () => cfg.applyForm({ destination: 'smb', smb }, cfg.defaults());
const code = c => e => e.code === c;

test('a password is stored encrypted and never sent to the browser', () => {
  const s = stored();
  assert.match(s.smb.pass, /^enc:v1:/);
  assert.ok(!JSON.stringify(s).includes('pa,ss'));
  const b = cfg.forBrowser(s);
  assert.equal(b.smb.pass, ''); assert.equal(b.smb.hasSecret, true);
  assert.equal(cfg.openDest(s).pass, smb.pass);
  assert.equal(fs.statSync(path.join(cfg.STATE_DIR, 'backup.key')).mode & 0o777, 0o600);
});

test('an encrypted value cannot be altered or moved to another field', () => {
  const e = cfg.encrypt('secret', 'smb.pass');
  assert.throws(() => cfg.decrypt(e, 'sftp.pass'), code('secret_unreadable'));
  assert.throws(() => cfg.decrypt(e.slice(0, -6) + 'AAAAAA', 'smb.pass'), code('secret_unreadable'));
});

test('saving the form as received keeps every stored password', () => {
  let s = cfg.applyForm({ destination: 'webdav', webdav: { url: 'https://c.x', user: 'w', pass: 'dav' } }, stored());
  for (let i = 0; i < 3; i++) s = cfg.applyForm(cfg.forBrowser(s), s);
  assert.equal(cfg.openDest(s).pass, 'dav');
  assert.equal(cfg.openDest({ ...s, destination: 'smb' }).pass, smb.pass);
});

test('a stored password is not sent to another server', () => {
  const s = stored();
  assert.throws(() => cfg.resolveDest('smb', { ...cfg.forBrowser(s).smb, host: 'other' }, s), code('retype_secret'));
  assert.throws(() => cfg.applyForm({ smb: { ...smb, pass: '', user: 'x' } }, s), code('retype_secret'));
  assert.equal(cfg.resolveDest('smb', { ...smb, pass: '', share: 'C' }, s).pass, smb.pass);
});

test('settings of older versions are read, and their passwords encrypted', () => {
  const old = { destination: 'sftp', content: ['all'], schedule: 'daily', scheduleTime: '19:00', retention: 12, windowEnd: '05:00',
    sftp: { host: 'h', port: '2222', user: 'u', pass: 'clear', remotePath: '/b' }, s3: { secretKey: 'k' }, nfs: { host: 'n', remotePath: '' }, lastRun: 'x' };
  const c = cfg.normalize(old);
  assert.deepEqual([c.content, c.keep, c.audioUntil, c.sftp.port], [['db', 'config', 'audio', 'images'], 12, '05:00', 2222]);
  assert.equal(c.nfs.remotePath, 'birdash-backup');
  assert.equal('lastRun' in c, false);
  assert.equal(cfg.normalize({ retention: 30 }).keep, 7, 'the former default, which did nothing');
  assert.equal(cfg.normalize({ version: 2, keep: 30 }).keep, 30, 'a choice made since');
  assert.deepEqual(cfg.normalize({ content: ['audio'] }).content, ['audio', 'images']);
  const enc = cfg.encryptLegacy(old);
  assert.ok(!JSON.stringify(enc).includes('clear'));
  assert.equal(cfg.openDest(cfg.normalize(enc)).pass, 'clear');
  assert.equal(cfg.encryptLegacy(enc), null);
});

test('wrong or dangerous values are refused', () => {
  const no = (type, d, c) => assert.throws(() => cfg.checkDest(type, { ...cfg.defaults()[type], ...d }), code(c), JSON.stringify(d));
  no('smb', { ...smb, host: '-oProxy' }, 'invalid_field');
  no('smb', { ...smb, host: 'a\nb' }, 'invalid_field');
  no('smb', { ...smb, share: '' }, 'missing_field');
  no('smb', { ...smb, remotePath: '../x' }, 'invalid_field');
  no('nfs', { host: 'h', exportPath: '/a,suid' }, 'invalid_field');
  no('webdav', { url: 'file:///etc', user: 'u', pass: 'p' }, 'invalid_field');
  for (const p of ['/', '/etc/x', '/tmp/b', path.join(os.homedir(), 'BirdSongs', 'b'), os.homedir(), path.join(cfg.PROJECT_ROOT, 'b')]) {
    assert.throws(() => cfg.checkDest('local', { path: p }), e => ['forbidden_path', 'invalid_field'].includes(e.code), p);
  }
  no('local', { path: 'x/y' }, 'invalid_field');
  no('local', { path: '/media/a/../../etc' }, 'invalid_field');
  for (const f of [{ scheduleTime: 'abc' }, { keep: 0 }, { monthly: 'x' }, { content: [] }, { content: ['evil'] }, { destination: '__proto__' }]) {
    assert.throws(() => cfg.applyForm(f, cfg.defaults()), code('invalid_field'), JSON.stringify(f));
  }
});

test('schedule: next run, catch-up, audio limit', () => {
  const at = s => new Date(s);
  const daily = { schedule: 'daily', scheduleTime: '21:30', audioUntil: '06:00' };
  const weekly = { ...daily, schedule: 'weekly', weekday: 0 };
  assert.equal(+sch.nextSlot(daily, at('2026-12-20T21:30:00')), +at('2026-12-21T21:30:00'));
  assert.equal(+sch.nextSlot(weekly, at('2026-12-21T08:00:00')), +at('2026-12-27T21:30:00'));
  assert.equal(sch.nextSlot({ ...daily, schedule: 'manual' }), null);
  const yesterday = +at('2026-12-19T21:30:00');
  assert.equal(+sch.dueSlot(daily, yesterday, at('2026-12-20T21:30:10')), +at('2026-12-20T21:30:00'));
  assert.equal(+sch.dueSlot(daily, yesterday, at('2026-12-21T07:00:00')), +at('2026-12-20T21:30:00'), 'station off at night');
  assert.equal(sch.dueSlot(daily, yesterday, at('2026-12-21T10:00:00')), null, 'too late to catch up');
  assert.equal(sch.dueSlot(daily, +at('2026-12-20T21:30:00'), at('2026-12-20T21:31:00')), null, 'once per slot');
  assert.equal(+sch.audioDeadline(daily, at('2026-12-20T21:30:00')), +at('2026-12-21T06:00:00'));
});

test('retention keeps recent copies and one per month, and only touches its own files', () => {
  const name = (d, h = 'bird') => `${h}-db-${d}-213000.tar.gz`;
  const days = []; for (let i = 0; i < 500; i++) days.push(new Date(Date.UTC(2026, 11, 20 - i)).toISOString().slice(0, 10).replace(/-/g, ''));
  const others = [name('20250101', 'other'), 'bird-db-20250101-213000.tar.gz.part', 'holiday.jpg', 'bird-db-note.txt'];
  const gone = sch.toPrune([...days.map(d => name(d)), ...others], 'bird-db', 30);
  const left = days.filter(d => !gone.includes(name(d)));
  assert.equal(left.length, 40);                       // 30 recent, then the 10 months before them
  assert.deepEqual(left.slice(0, 30), days.slice(0, 30));
  assert.ok(others.every(o => !gone.includes(o)));
  assert.equal(days.length - sch.toPrune(days.map(d => name(d)), 'bird-db', 7, false).length, 7);
});

test('messages of the tools become readable errors', () => {
  const is = (c, s) => assert.equal(classify(s), c, s);
  is('auth', 'couldn\'t connect SMB: response error: The attempted logon is invalid.');
  is('share_not_found', '{Network Name Not Found} The specified share name cannot be found');
  is('no_space', 'rsync: write failed on "x": No space left on device (28)');
  is('host_unreachable', 'mount.nfs: No route to host for 192.168.2.148:/export');
  is('host_key_changed', 'ssh: handshake failed: knownhosts: key mismatch');
  is('no_permission', 'mount.nfs: access denied by server while mounting');
});

test('folder: the test writes, reads and cleans up; an absent disk is refused', async () => {
  const dest = path.join(tmp, 'disk');
  const r = await testTarget('local', { path: dest });
  assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.deepEqual(r.steps.map(s => s.id), ['open', 'write', 'read', 'remove']);
  assert.deepEqual(fs.readdirSync(dest), []);
  const ko = await testTarget('local', { path: '/media/birdash-no-such-disk' });
  assert.equal(ko.steps[0].code, 'not_mounted');
  assert.ok(!fs.existsSync('/media/birdash-no-such-disk'));
});

test('folder: copying recordings adds files and deletes none', { skip: spawnSync('rsync', ['--version']).error && 'no rsync' }, async () => {
  const src = path.join(tmp, 'songs'), dest = path.join(tmp, 'copy');
  fs.mkdirSync(path.join(src, 'StreamData'), { recursive: true });
  for (const f of ['a.mp3', 'a.mp3.png', 'StreamData/live.wav']) fs.writeFileSync(path.join(src, f), f);
  fs.mkdirSync(path.join(dest, 'Someone else'), { recursive: true });
  const t = makeTarget('local', { path: dest }); await t.open();
  const opt = { exclude: ['StreamData/**', '*.png'] };
  assert.equal(await t.copyTree(src, 'd', opt), 'done');
  fs.unlinkSync(path.join(src, 'a.mp3'));
  await t.copyTree(src, 'd', opt);
  assert.deepEqual(fs.readdirSync(path.join(dest, 'd')), ['a.mp3']);
  assert.ok(fs.existsSync(path.join(dest, 'Someone else')));
});

test('sizes: recordings and images counted apart, working files left out', async () => {
  const { scan } = require('../server/lib/backup/sizes');
  const d = path.join(tmp, 'sized');
  fs.mkdirSync(path.join(d, 'By Date', 'StreamData'), { recursive: true });
  const put = (f, n, days = 0) => { const p = path.join(d, f); fs.writeFileSync(p, 'x'.repeat(n)); const t = Date.now() / 1000 - days * 86400; fs.utimesSync(p, t, t); };
  put('By Date/a b.mp3', 100); put('By Date/old.mp3', 1000, 60); put('By Date/a b.mp3.png', 7); put('By Date/StreamData/live.wav', 5000); put('x.tmp', 5000);
  const s = await scan(d);
  assert.deepEqual(s.audio, { files: 2, bytes: 1100, recent: 100 });
  assert.deepEqual(s.images, { files: 1, bytes: 7, recent: 7 });
  assert.equal((await scan(path.join(tmp, 'none'))).audio.files, 0);
});

test('sizes: last backup, else an estimate; what is already sent', () => {
  const { summary, rememberFree } = require('../server/lib/backup/sizes');
  assert.deepEqual(summary([], 'A', 800).db, { bytes: 100, estimated: true });
  const h = [
    { label: 'A', steps: [{ id: 'db', ok: true, bytes: 40 }, { id: 'audio', ok: true }, { id: 'images', ok: true, paused: true }] },
    { label: 'B', steps: [{ id: 'db', ok: false }] },
    { label: 'script', steps: 'db,app' },
  ];
  rememberFree('A', 123);
  const a = summary(h, 'A', 800);
  assert.deepEqual([a.db, a.sent, a.free], [{ bytes: 40, estimated: false }, ['audio'], 123]);
  assert.deepEqual([summary(h, 'B', 800).sent, summary(h, 'B', 800).free], [[], null]);
});

test('every backup error and choice has a label in the four languages', () => {
  const used = new Set();
  for (const f of ['config', 'engine', 'targets'].map(n => `../server/lib/backup/${n}.js`).concat('../server/routes/backup.js')) {
    const s = fs.readFileSync(path.join(__dirname, f), 'utf8');
    for (const m of s.matchAll(/BackupError\('([a-z_]+)'/g)) used.add('bkp_err_' + m[1]);
    for (const m of s.matchAll(/^ {4}\['([a-z_]+)', \//gm)) used.add('bkp_err_' + m[1]);
  }
  used.add('bkp_err_unknown').add('bkp_err_lost').add('bkp_err_mount_failed').add('bkp_err_not_running');
  for (const [d, spec] of Object.entries(cfg.DESTS)) { used.add('bkp_d_' + d); for (const f of Object.keys(spec.fields)) used.add('bkp_f_' + f); }
  for (const c of cfg.CONTENT) used.add('bkp_c_' + c).add(`bkp_c_${c}_sub`).add('bkp_step_' + c);
  for (const s of ['success', 'partial', 'failed', 'stopped', 'running']) used.add('bkp_st_' + s);
  for (const s of ['reach', 'open', 'write', 'read', 'remove']) used.add('bkp_t_' + s);
  for (const l of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n', l + '.json'), 'utf8'));
    assert.deepEqual([...used].filter(k => !d[k]), [], l);
  }
});
