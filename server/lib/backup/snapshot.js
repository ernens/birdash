'use strict';
/**
 * The copy of the databases an update makes on the station before it starts
 * (scripts/snapshot.js). One is kept, the last: it is not a backup, which
 * belongs elsewhere, but the way back from an update gone wrong.
 */
const fs = require('fs');
const path = require('path');
const engine = require('./engine');
const { STATE_DIR, BackupError } = require('./config');
const { parse } = require('./archive');

const ROOT = path.join(STATE_DIR, 'before-update');
const LEFT = 500e6;      // room the station keeps for itself and for the update

const names = () => { try { return fs.readdirSync(ROOT).filter(n => (parse(n) || {}).local && fs.existsSync(path.join(ROOT, n, 'manifest.json'))); } catch { return []; } };
function folder(name) {
  if (!names().includes(name)) throw new BackupError('path_not_found', name);
  return path.join(ROOT, name);
}
const list = () => names().map(name => ({ name, ...parse(name), station: engine.station(), settings: false }));

/** Copies, checks, then drops the former one. Throws no_space_local before writing anything. */
async function make(version) {
  const dbs = engine.databases();
  fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  for (const n of fs.readdirSync(ROOT)) if (!names().includes(n)) fs.rmSync(path.join(ROOT, n), { recursive: true, force: true });   // cut short
  const need = dbs.reduce((n, d) => n + fs.statSync(d.file).size, 0) * 1.05 + LEFT, s = fs.statfsSync(ROOT);
  if (s.bavail * s.bsize < need) throw new BackupError('no_space_local', `${Math.round(s.bavail * s.bsize / 1e6)} / ${Math.round(need / 1e6)} MB`);
  const former = names(), name = `update-${engine.stampOf(new Date())}-${version}`;
  const about = await engine.copyDatabases(dbs, path.join(ROOT, name));
  for (const n of former) if (n !== name) fs.rmSync(path.join(ROOT, n), { recursive: true, force: true });
  return { name, detections: about[0].detections };
}

module.exports = { make, list, folder };
