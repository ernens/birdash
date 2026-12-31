'use strict';
/**
 * scripts/update.sh and rollback.sh, for real, on a small repository of their
 * own; stand-ins for sudo, systemctl, npm and curl. No migration is run.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-update-test-'));
const P = { origin: path.join(W, 'origin'), home: path.join(W, 'home'), repo: path.join(W, 'home', 'birdash'), bin: path.join(W, 'bin'), flags: path.join(W, 'flags'), status: path.join(W, 'status.json') };
test.after(() => fs.rmSync(W, { recursive: true, force: true }));

const env = { ...process.env, HOME: P.home, PATH: `${P.bin}:${process.env.PATH}`, BIRDASH_DB: path.join(P.home, 'birds.db'), BIRDASH_STATE_DIR: path.join(P.home, 'state'), BIRDASH_BACKUP_CONFIG: path.join(P.home, 'backup.json'), BIRDASH_DIR: P.repo, BIRDASH_HEALTH_WAIT: '4', BIRDASH_ENGINE_WATCH: '2',
  GIT_CONFIG_GLOBAL: path.join(W, 'gitconfig'), GIT_CONFIG_SYSTEM: '/dev/null' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim();
const sh = (name, body) => fs.writeFileSync(path.join(P.bin, name), '#!/bin/sh\n' + body, { mode: 0o755 });
const version = () => JSON.parse(fs.readFileSync(path.join(P.repo, 'package.json'), 'utf8')).version;

for (const d of [P.origin, P.home, P.bin, P.flags]) fs.mkdirSync(d);
fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\nname = t\nemail = t@t\n[init]\ndefaultBranch = main\n');
{
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'server/lib', 'scripts', 'package.json', '.gitignore'], { cwd: ROOT, encoding: 'utf8' }).split('\0');
  for (const f of files.filter(f => f && !f.startsWith('scripts/migrations/') && fs.existsSync(path.join(ROOT, f)))) {
    fs.mkdirSync(path.dirname(path.join(P.origin, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(P.origin, f));
  }
  const pkg = path.join(P.origin, 'package.json'), set = v => fs.writeFileSync(pkg, JSON.stringify({ ...JSON.parse(fs.readFileSync(pkg, 'utf8')), version: v }, null, 2) + '\n');
  fs.mkdirSync(path.join(P.origin, 'engine')); fs.writeFileSync(path.join(P.origin, 'engine', 'requirements.txt'), 'a==1\n');
  set('1.0.0'); git(P.origin, 'init', '-q'); git(P.origin, 'add', '-A'); git(P.origin, 'commit', '-qm', 'one');
  git(W, 'clone', '-q', P.origin, P.repo);
  set('2.0.0'); git(P.origin, 'commit', '-qam', 'two "quoted"');
}
fs.mkdirSync(path.join(P.repo, 'config'), { recursive: true });
const OLD = git(P.repo, 'rev-parse', 'HEAD');

sh('sudo', '[ "$1" = -n ] && shift\ncase "$1" in true) exit 0 ;; systemctl) exec "$@" ;; esac\nexit 1\n');
// A service starts badly with version 2 when the flag says so: systemd starts it again and again.
sh('systemctl', `cd ${P.repo}; F=${P.flags}; echo "$*" >> ${W}/calls
bad() { [ -f $F/$1 ] && grep -q '"2.0.0"' package.json; }
case "$1 $2" in
  "restart birdash") rm -f $F/n-birdash ;;
  "restart birdengine") rm -f $F/n-birdengine ;;
  "show birdash"|"show birdengine") case "$*" in *NRestarts*) if bad $2; then echo x >> $F/n-$2; wc -l < $F/n-$2; else echo 0; fi ;; esac ;;
  "is-active birdengine-stability"|"is-active --quiet") [ "$3" = birdengine-stability ] && exit 3; [ "$3" = birdengine ] && [ -f $F/engine-off ] && exit 3; exit 0 ;;
  is-active*) echo active ;;
esac
`);
sh('curl', `cd ${P.repo}; [ -f ${P.flags}/birdash ] && grep -q '"2.0.0"' package.json && exit 7; [ -f ${P.flags}/slow ] && exit 28; exit 0\n`);
sh('npm', `cd ${P.repo}; echo "npm $*" >> ${W}/calls; [ -f ${P.flags}/npm ] || exit 0; rm -rf node_modules; mkdir node_modules; echo half > node_modules/half; exit 1\n`);

const db = new Database(env.BIRDASH_DB);
db.exec("CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT); INSERT INTO detections VALUES ('2026-05-01', '05:00:00', 'Pica pica', 'Pie')");
db.close();

/** One update with some flags raised. */
function run(flags = [], script = 'update.sh', args = []) {
  fs.rmSync(P.flags, { recursive: true, force: true }); fs.mkdirSync(P.flags);
  for (const f of flags) fs.writeFileSync(path.join(P.flags, f), '');
  fs.rmSync(path.join(W, 'calls'), { force: true }); fs.rmSync(P.status, { force: true });
  const r = spawnSync('bash', [path.join(P.repo, 'scripts', script), ...args, '--write-status', P.status], { cwd: P.repo, env, encoding: 'utf8', timeout: 60000 });
  return { out: r.stdout + r.stderr, code: r.status, st: JSON.parse(fs.readFileSync(P.status, 'utf8')), calls: fs.existsSync(path.join(W, 'calls')) ? fs.readFileSync(path.join(W, 'calls'), 'utf8') : '' };
}
const fresh = () => {
  git(P.repo, 'reset', '-q', '--hard', OLD);
  fs.rmSync(path.join(P.repo, 'node_modules'), { recursive: true, force: true });
  fs.mkdirSync(path.join(P.repo, 'node_modules')); fs.writeFileSync(path.join(P.repo, 'node_modules', 'whole'), '1');
  fs.symlinkSync(path.dirname(path.dirname(require.resolve('better-sqlite3/package.json'))), path.join(W, 'node_modules')); // found from below
};
test.beforeEach(() => { fs.rmSync(path.join(W, 'node_modules'), { force: true }); fresh(); });
const snaps = () => { try { return fs.readdirSync(path.join(env.BIRDASH_STATE_DIR, 'before-update')); } catch { return []; } };
const whole = () => { assert.deepEqual(fs.readdirSync(path.join(P.repo, 'node_modules')), ['whole']); assert.ok(!fs.existsSync(path.join(P.repo, 'node_modules.before'))); };

test('an update copies the databases first, and leaves one copy', () => {
  const r = run();
  assert.equal(r.st.state, 'done', r.out); assert.equal(version(), '2.0.0');
  assert.equal(r.st.previousCommit, OLD); assert.equal(r.st.subject, 'two "quoted"');
  assert.equal(snaps().length, 1); assert.match(snaps()[0], /^update-\d{8}-\d{6}-1\.0\.0$/);
  const d = new Database(path.join(env.BIRDASH_STATE_DIR, 'before-update', snaps()[0], 'birds.db'), { readonly: true });
  assert.equal(d.prepare('SELECT COUNT(*) FROM detections').pluck().get(), 1); d.close();
  whole();
  assert.equal(run().st.step, 'up-to-date');
});

test('by hand, without a status file, a good update is not taken for a failure', () => {
  for (const f of fs.readdirSync(P.flags)) fs.rmSync(path.join(P.flags, f));
  const r = spawnSync('bash', [path.join(P.repo, 'scripts', 'update.sh')], { cwd: P.repo, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(version(), '2.0.0');
});

test('the components cannot be installed: the former version and its components return, nothing was restarted', () => {
  const r = run(['npm']);
  assert.deepEqual([r.st.state, r.st.code, r.st.returned], ['failed', 'npm', true], r.out);
  assert.equal(version(), '1.0.0'); whole(); assert.doesNotMatch(r.calls, /restart/);
});

for (const [service, code] of [['birdash', 'site'], ['birdengine', 'engine']]) {
  test(`${service} does not start with the new version: the former one returns and starts`, () => {
    const r = run([service]);
    assert.deepEqual([r.st.state, r.st.code, r.st.returned], ['failed', code, true], r.out);
    assert.equal(version(), '1.0.0'); whole();
    assert.equal(r.calls.match(/^restart birdash$/gm).length, 2);
  });
}

test('slow is not broken; an engine that was stopped is not asked to run', () => {
  assert.equal(run(['slow']).st.state, 'done');
  assert.equal(version(), '2.0.0'); fresh2();
  const r = run(['engine-off', 'birdengine']);
  assert.equal(r.st.state, 'done', r.out); assert.doesNotMatch(r.calls, /restart birdengine$/m);
});
const fresh2 = () => { fs.rmSync(path.join(W, 'node_modules'), { force: true }); fresh(); };

test('refused before anything moves: a backup that runs, files changed, GitHub away', async () => {
  const { spawn } = require('child_process');
  const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)', 'backup-run.js']);
  fs.mkdirSync(env.BIRDASH_STATE_DIR, { recursive: true }); fs.writeFileSync(path.join(env.BIRDASH_STATE_DIR, 'backup.lock'), String(p.pid));
  await new Promise(r => setTimeout(r, 200));
  try { assert.equal(run().st.code, 'backup'); } finally { p.kill(); fs.rmSync(path.join(env.BIRDASH_STATE_DIR, 'backup.lock'), { force: true }); }
  fs.appendFileSync(path.join(P.repo, '.gitignore'), '# mine\n');
  assert.equal(run().st.code, 'dirty'); fresh2();
  fs.renameSync(P.origin, P.origin + '.away');
  try { assert.equal(run().st.code, 'network'); } finally { fs.renameSync(P.origin + '.away', P.origin); }
  assert.equal(version(), '1.0.0');
});

test('a damaged database does not forbid an update', () => {
  const good = fs.readFileSync(env.BIRDASH_DB); fs.writeFileSync(env.BIRDASH_DB, Buffer.alloc(9000, 7));
  try { const r = run(); assert.equal(r.st.state, 'done', r.out); assert.match(r.out, /could not be copied/); } finally { fs.writeFileSync(env.BIRDASH_DB, good); }
});

test('rolling back later: the version asked for', () => {
  run();
  const r = run([], 'rollback.sh', [OLD]);
  assert.equal(r.st.state, 'done', r.out); assert.equal(version(), '1.0.0'); assert.match(r.calls, /npm install/);
});
