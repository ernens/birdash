'use strict';
/** Settings > Terminal: what the tab shows, and the shell kept by tmux. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { startStation } = require('./helpers/station');

const ROOT = path.join(__dirname, '..');
const PORT = 17495;

test('the tab knows the state of the terminal, and closing needs a session', async t => {
  const station = await startStation(PORT);
  t.after(() => station.stop());
  const r = await fetch(`http://127.0.0.1:${PORT}/api/terminal`).then(x => x.json());
  assert.deepEqual(Object.keys(r).sort(), ['configured', 'installed', 'keeps', 'running', 'signedIn']);
  assert.equal(r.signedIn, false);
  const close = await fetch(`http://127.0.0.1:${PORT}/api/terminal/close`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'birdash' }, body: '{}' });
  assert.equal(close.status, 403);
  assert.equal(station.calls().filter(c => /tmux/.test(c)).length, 0);
});

function migrate(t, unit, { tmux = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm022-')), bin = path.join(dir, 'bin');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(bin); fs.mkdirSync(path.join(dir, 'config'));
  const log = path.join(dir, 'calls');
  fs.writeFileSync(path.join(bin, 'sudo'), `#!/bin/sh\necho "sudo $*" >> "${log}"\ncase "$1" in apt-get) exit 1;; esac\nexec "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'systemctl'), `#!/bin/sh\necho "systemctl $*" >> "${log}"\n[ "$1" = is-active ] && exit 0\nexit 0\n`, { mode: 0o755 });
  if (tmux) fs.writeFileSync(path.join(bin, 'tmux'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const file = path.join(dir, 'ttyd.service');
  fs.writeFileSync(file, unit);
  // Only what is put here, so that a tmux of this machine does not count.
  for (const tool of ['bash', 'sh', 'grep', 'sed', 'awk', 'mktemp', 'cp', 'mkdir', 'rm', 'cat', 'head', 'env']) {
    const at = ['/usr/bin', '/bin'].map(d => path.join(d, tool)).find(f => fs.existsSync(f));
    if (at && !fs.existsSync(path.join(bin, tool))) fs.symlinkSync(at, path.join(bin, tool));
  }
  const env = { HOME: dir, PATH: bin, REPO_DIR: path.join(dir, 'birdash'), TTYD_UNIT: file };
  const run = () => { const r = spawnSync(path.join(bin, 'bash'), [path.join(ROOT, 'scripts/migrations/022-terminal-tmux.sh')], { encoding: 'utf8', env }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const first = run(), second = run();
  return { first, second, unit: fs.readFileSync(file, 'utf8'), calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', dir };
}

const OLD = '[Service]\nUser=bjorn\nExecStart=/usr/local/bin/ttyd --port 7681 --base-path /birds/terminal --writable --interface lo bash\nRestart=on-failure\n';

test('migration 022: the shell moves into tmux, and the old unit is kept', t => {
  const m = migrate(t, OLD);
  assert.match(m.first, /terminal restarted with tmux/);
  assert.match(m.second, /already applied/);
  assert.match(m.unit, /^ExecStart=\/usr\/local\/bin\/ttyd --port 7681 --base-path \/birds\/terminal --writable --interface lo --check-origin \S+\/tmux -L birdash -f \S+\/birdash\/config\/tmux\.conf new-session -A -s birdash$/m);
  assert.match(m.unit, /^User=bjorn$/m);
  assert.match(m.unit, /^Restart=on-failure$/m);
  assert.equal(m.calls.match(/^sudo systemctl restart ttyd$/gm).length, 1, 'restarted once');
  assert.equal(fs.readFileSync(path.join(m.dir, 'birdash', 'config', 'local', 'ttyd.service.before-022-terminal-tmux'), 'utf8'), OLD);
});

test('migration 022: without tmux, the terminal is left as it was', t => {
  const m = migrate(t, OLD, { tmux: false });
  assert.match(m.first, /tmux could not be installed/);
  assert.equal(m.unit, OLD);
  assert.doesNotMatch(m.calls, /restart/);
});

test('the service file of a new installation uses tmux and checks the origin', () => {
  const unit = fs.readFileSync(path.join(ROOT, 'engine', 'ttyd.service'), 'utf8');
  assert.match(unit, /--interface lo --check-origin \/usr\/bin\/tmux -L birdash -f BIRDASH_HOME\/birdash\/config\/tmux\.conf new-session -A -s birdash/);
  assert.match(fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8'), /TTYD_VERSION=1\.7\.7[\s\S]*sha256sum -c/);
});
