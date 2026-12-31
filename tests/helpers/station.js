'use strict';
/**
 * A throwaway station for the tests that start the server.
 *
 * The server writes next to its own code (config/) and under $HOME, so starting
 * it straight from the repository made `npm test` write into the settings and
 * the databases of the station it ran on. Here it runs from a copy, with its own
 * $HOME, databases and birdnet.conf, and with stand-ins for the commands that
 * act on the machine. Only files tracked by git are copied: no password, no
 * notification address, no station data.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const MODELS = path.join(process.env.HOME || '', 'birdengine', 'models');

const ARECORD = `#!/bin/sh
[ "$1" = "-l" ] || exit 1
echo "**** List of CAPTURE Hardware Devices ****"
echo "card 7: TestMic [Test Microphone], device 0: USB Audio [USB Audio]"
echo "card 8: Other [Other Microphone], device 0: USB Audio [USB Audio]"
`;

/** Copy the station into a temporary folder. Returns its paths. */
function createStation() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-test-'));
  const repo = path.join(home, 'birdash');
  fs.mkdirSync(repo);
  const files = execFileSync('git', ['ls-files', '-z', 'server', 'config', 'engine', 'scripts', 'package.json', 'CHANGELOG.md'], { cwd: ROOT, encoding: 'utf8' });
  // Changes not committed yet count too.
  const added = execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard', 'server', 'engine', 'scripts'], { cwd: ROOT, encoding: 'utf8' });
  for (const f of (files + added).split('\0').filter(Boolean)) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(repo, f));
  }
  for (const d of ['node_modules', 'public']) fs.symlinkSync(path.join(ROOT, d), path.join(repo, d));
  fs.copyFileSync(path.join(ROOT, 'config', 'audio_config.example.json'), path.join(repo, 'config', 'audio_config.json'));
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'birdnet.conf'), path.join(home, 'birdnet.conf'));
  // Read only by the server, and far too big to copy.
  if (fs.existsSync(MODELS)) {
    fs.mkdirSync(path.join(home, 'birdengine'));
    fs.symlinkSync(MODELS, path.join(home, 'birdengine', 'models'));
  }
  execFileSync('sh', ['-c', 'git init -q . && git -c user.name=test -c user.email=test@test commit -q --allow-empty -m test'], { cwd: repo });
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const calls = path.join(home, 'calls.log');
  for (const cmd of ['sudo', 'systemctl', 'amixer', 'apprise']) fs.writeFileSync(path.join(bin, cmd), `#!/bin/sh\necho "${cmd} $*" >> "${calls}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'arecord'), ARECORD, { mode: 0o755 });
  return {
    home, repo,
    env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, BIRDNET_CONF: path.join(home, 'birdnet.conf'), BIRDASH_DB: path.join(home, 'birds.db'), BIRDASH_SONGS_DIR: path.join(home, 'BirdSongs', 'Extracted', 'By_Date'), BIRDASH_STATE_DIR: path.join(home, 'state') },
    calls: () => { try { return fs.readFileSync(calls, 'utf8').trim().split('\n'); } catch { return []; } },
    remove: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

/** Start the copy's server on `port`. Returns the station, with stop(). */
async function startStation(port, { before } = {}) {
  const station = createStation();
  if (before) before(station);   // e.g. databases filled before the server opens them
  const proc = spawn(process.execPath, [path.join(station.repo, 'server', 'server.js')], {
    cwd: station.repo, env: { ...station.env, BIRDASH_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  station.stop = () => new Promise(resolve => {
    const done = () => { station.remove(); resolve(); };
    if (proc.exitCode !== null) return done();
    proc.on('exit', done);
    proc.kill('SIGTERM');
    setTimeout(() => proc.kill('SIGKILL'), 5000).unref();
  });
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server startup timeout')), 8000);
      let stderr = '';
      proc.stderr.on('data', c => { stderr += c; });
      proc.stdout.on('data', data => { if (data.toString().includes('API')) { clearTimeout(timeout); resolve(); } });
      proc.on('error', err => { clearTimeout(timeout); reject(err); });
      proc.on('exit', code => { clearTimeout(timeout); reject(new Error(`Exit ${code}: ${stderr}`)); });
    });
  } catch (e) { await station.stop(); throw e; }
  return station;
}

/** Detections for a started station: rows { date, time, sci_name, model?, conf?, file? }. An answer needs one. */
function addDetections(station, rows) {
  const db = new (require('better-sqlite3'))(station.env.BIRDASH_DB, { timeout: 5000 });
  const put = db.prepare('INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const r of rows) put.run(r.date, r.time, r.sci_name, r.com_name || r.sci_name, r.conf || 0.8, r.file || '', r.model || 'BirdNET');
  db.close();
}

module.exports = { createStation, startStation, addDetections };
