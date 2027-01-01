'use strict';
/**
 * One backup run. Lives in its own process (scripts/backup-run.js), so a slow
 * or frozen network share never blocks the server, and a server restart never
 * cuts a backup.
 *
 *   db/<station>-db-YYYYMMDD-HHMMSS.tar.gz          databases, checked before being sent
 *   config/<station>-config-YYYYMMDD-HHMMSS.tar.gz  settings of the station and the engine
 *   data/BirdSongs/                                 recordings, added to, never deleted
 *
 * A run is "success" only if every part chosen was sent and checked. Once a
 * month the copy just sent is also brought back, opened and counted.
 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const cfgLib = require('./config');
const { makeTarget, asBackupError, run, killChildren } = require('./targets');
const { audioDeadline, toPrune } = require('./schedule');
const { rememberFree } = require('./sizes');
const { BackupError, PROJECT_ROOT, STATE_DIR, STATUS_PATH, HISTORY_PATH } = cfgLib;
const health = require('./health');
const { verifyDb } = require('./archive');

const { DB_PATH, BIRDASH_DB_PATH } = require('../db-path');
const HOME = os.homedir();
const LOG_PATH  = path.join(HOME, '.local', 'share', 'birdash-backup.log');
const LOCK_PATH = path.join(STATE_DIR, 'backup.lock');
const HISTORY_MAX = 30;

// ── Lock ────────────────────────────────────────────────────────────────────

/** PID of the backup or restore in progress, or null. A lock left by a power cut does not count. */
function runningPid() {
  try {
    const pid = parseInt(fs.readFileSync(LOCK_PATH, 'utf8'), 10);
    return pid && fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').match(/(backup-run|restore|snapshot)\.js/) ? pid : null;
  } catch { return null; }
}
function lock() {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(LOCK_PATH, String(process.pid), { flag: 'wx' }); return true; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (runningPid()) return false;
    fs.rmSync(LOCK_PATH, { force: true });
  }
  return false;
}

// ── Log, status, history ────────────────────────────────────────────────────

function log(msg) {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const line = `[${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}] ${msg}\n`;
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > 2e6) fs.renameSync(LOG_PATH, LOG_PATH + '.1');
    fs.appendFileSync(LOG_PATH, line);
  } catch { /* the backup matters more than its log */ }
}
function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}
function readHistory() {
  try { const h = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8')); return Array.isArray(h) ? h : []; } catch { return []; }
}

// ── What is saved ───────────────────────────────────────────────────────────

/** Where each database lives on this station: [name, path]. */
const places = () => [
  ['birds.db', DB_PATH],
  ['birdash.db', BIRDASH_DB_PATH],
  ['engine-birds.db', path.join(HOME, 'birdengine', 'birds.db')],
  ...recorderPlaces(),
];
/** Databases of the places where a recorder was left (server/lib/places.js), two each. */
const PLACE_DB = /^place-([0-9a-f]{12})-(place|birds)\.db$/, PLACES = path.join(HOME, 'BirdSongs', 'Places');
const placeDb = name => { const m = PLACE_DB.exec(name); return m && path.join(PLACES, m[1], m[2] + '.db'); };
function recorderPlaces() {
  let ids = [];
  try { ids = fs.readdirSync(PLACES).filter(d => /^[0-9a-f]{12}$/.test(d)).sort(); } catch { /* none */ }
  return ids.flatMap(id => ['place', 'birds'].map(k => `place-${id}-${k}.db`)).map(n => [n, placeDb(n)]);
}

function databases() {
  const main = places()[0][1];
  if (!fs.existsSync(main)) throw new BackupError('db_missing', main);
  const seen = new Set(), list = [];
  for (const [name, f] of places()) {
    try {
      const real = fs.realpathSync(f);
      if (seen.has(real) || !fs.statSync(real).size) continue;
      seen.add(real); list.push({ name, file: real });
    } catch { /* this station has no such database */ }
  }
  return list;
}

async function saveDatabases(work, stamp) {
  const list = databases(), dir = path.join(work, 'db');
  const total = list.reduce((n, d) => n + fs.statSync(d.file).size, 0);
  const s = await fsp.statfs(work);
  if (s.bavail * s.bsize < total * 2) throw new BackupError('no_space_local', work);
  const about = await copyDatabases(list, dir);
  return { ...await tar(work, 'db', stamp), detections: about[0].detections };
}

/** Sound copies of the databases and their manifest, in a new folder. Resolves the manifest's list. */
async function copyDatabases(list, dir) {
  const Database = require('better-sqlite3');
  await fsp.mkdir(dir, { recursive: true });
  const about = [];
  for (const { name, file } of list) {
    const copy = path.join(dir, name);
    const src = new Database(file, { readonly: true, timeout: 30000 });
    // All pages in one go: the engine keeps writing, and a copy made in slices
    // would start over at each write.
    try { await src.backup(copy, { progress: () => 0x7fffffff }); } finally { src.close(); }
    const c = new Database(copy);
    try {
      c.pragma('journal_mode = DELETE');
      const check = c.pragma('quick_check', { simple: true });
      if (check !== 'ok') throw new BackupError('db_corrupt', `${name}: ${check}`);
      let detections;
      try { detections = c.prepare('SELECT COUNT(*) n FROM detections').get().n; } catch { /* no such table */ }
      about.push({ name, source: file, bytes: fs.statSync(copy).size, detections });
    } finally { c.close(); }
  }
  writeJson(path.join(dir, 'manifest.json'), { station: os.hostname(), date: new Date().toISOString(), version: require(path.join(PROJECT_ROOT, 'package.json')).version, databases: about });
  return about;
}

// Rebuilt or downloaded again by the station, or describing a moment.
const CONFIG_SKIP = /^(taxonomy\.db.*|ebird-taxonomy\.csv|backup-status\.json|update-progress\.json|.*\.log|.*\.tmp|\..*\.tmp|.*\.example\..*)$/;

async function saveConfig(work, stamp) {
  const { BIRDNET_DIR, BIRDNET_CONF } = require('../config');
  const dir = path.join(work, 'config');
  const ls = (d, re) => { try { return fs.readdirSync(d).filter(n => re.test(n)).map(n => path.join(d, n)); } catch { return []; } };
  const files = [
    BIRDNET_CONF,
    ...['config.toml', 'include_species_list.txt', 'exclude_species_list.txt', 'whitelist_species_list.txt'].flatMap(f => [BIRDNET_DIR, path.join(HOME, 'birdengine'), path.join(PROJECT_ROOT, 'engine')].map(d => path.join(d, f))),
    ...ls(path.join(PROJECT_ROOT, 'config'), /./).filter(f => !CONFIG_SKIP.test(path.basename(f)) && fs.statSync(f).isFile()),
    ...ls(path.join(PROJECT_ROOT, 'config', 'local'), /./),
    path.join(PROJECT_ROOT, 'public', 'js', 'birdash-local.js'),
    path.join(HOME, '.asoundrc'), '/etc/asound.conf', '/etc/caddy/Caddyfile', '/etc/fstab',
    ...ls('/etc/systemd/system', /^(birdash|birdengine|birdnet|ttyd|mount-birdsongs).*\.(service|timer)$/),
    ...ls('/etc/cron.d', /bird/i),
  ];
  const saved = [], unread = [];
  for (const f of new Set(files)) {
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    const to = path.join(dir, 'files', f);
    await fsp.mkdir(path.dirname(to), { recursive: true });
    try { await fsp.copyFile(f, to); saved.push(f); }
    catch {
      const r = await run('sudo', ['-n', 'cat', f], { timeout: 10000 }).catch(() => ({ code: 1 }));
      if (r.code === 0) { fs.writeFileSync(to, r.out); saved.push(f); } else unread.push(f);
    }
  }
  if (!saved.includes(BIRDNET_CONF)) throw new BackupError('config_missing', BIRDNET_CONF);
  if (unread.length) throw new BackupError('no_permission', unread.join(', '));
  const cron = await run('crontab', ['-l'], { timeout: 10000 }).catch(() => ({ code: 1 }));
  if (cron.code === 0) fs.writeFileSync(path.join(dir, 'crontab.txt'), cron.out);
  writeJson(path.join(dir, 'manifest.json'), { station: os.hostname(), date: new Date().toISOString(), version: require(path.join(PROJECT_ROOT, 'package.json')).version, files: saved });
  return tar(work, 'config', stamp);
}

/** 20261231-120000, in local time. */
const stampOf = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
const station = () => os.hostname().replace(/[^A-Za-z0-9-]/g, '-') || 'birdash';

async function tar(work, part, stamp) {
  const name = `${station()}-${part}-${stamp}.tar.gz`, file = path.join(work, name);
  let r = await run('tar', ['-czf', file, '-C', work, part]);
  if (r.code !== 0) throw asBackupError(new Error(r.err), 'archive_failed');
  r = await run('gzip', ['-t', file]);
  if (r.code !== 0) throw new BackupError('archive_failed', r.err);
  await fsp.rm(path.join(work, part), { recursive: true });
  return { name, file, bytes: fs.statSync(file).size };
}

const README = `BirdStation backup / Sauvegarde BirdStation

db/      one archive per backup: databases (birds.db holds the detections)
config/  one archive per backup: settings. Contains access keys: keep it private.
data/    recordings

To restore / Pour restaurer : Settings > Backup, "Go back to a copy".
Réglages > Sauvegarde, « Revenir à une copie ».
If the site no longer opens / si le site ne s'ouvre plus :
     cd ~/birdash && node scripts/restore.js list
     node scripts/restore.js run <name>

By hand / à la main :
  1. tar xzf <station>-db-<date>.tar.gz
  2. sudo systemctl stop birdash birdengine birdengine-stability
  3. copy db/birds.db to the path shown as "source" in db/manifest.json, and
     delete birds.db-wal and birds.db-shm next to it. Same for birdash.db.
     copier db/birds.db vers le chemin "source" de db/manifest.json, et
     supprimer birds.db-wal et birds.db-shm à côté. Idem pour birdash.db.
  4. sudo systemctl start birdash birdengine birdengine-stability

The recordings (data/BirdSongs) go back to ~/BirdSongs. The detections find them
again by themselves within a day / Les détections les retrouvent dans la journée.

Settings / Réglages : config/files/ holds each file under its original path.
The password of the backup destination must be typed again on a new station.
Le mot de passe de la destination est à saisir de nouveau sur une nouvelle station.
`;

/** Reads the copy back from its destination, opens it and counts it. */
async function testCopy(target, a, work, log, steps) {
  const dir = path.join(work, 'test'), s = await fsp.statfs(work);
  const need = a.bytes * 1.1 + databases().reduce((n, d) => n + fs.statSync(d.file).size, 0);
  if (s.bavail * s.bsize < need) { log('test: not enough room to open the copy, next time'); return; }
  try {
    fs.mkdirSync(dir);
    const { info } = await verifyDb(target, a.name, dir);
    health.noteTest({ ok: true, name: a.name, detections: info.detections });
    steps.push({ id: 'test', ok: true });
    log(`test: ${a.name} read back, ${info.detections} detections`);
  } catch (e0) {
    const e = asBackupError(e0);
    health.noteTest({ ok: false, name: a.name, code: e.code });
    steps.push({ id: 'test', ok: false, code: 'test_failed', detail: e.detail || e.code });
    log(`test: FAILED ${e.code} ${e.detail}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ── The run ─────────────────────────────────────────────────────────────────

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function backup({ scheduled = false } = {}) {
  if (!lock()) { log('Already running, nothing to do'); return 'busy'; }
  try { os.setPriority(19); } catch { /* optional */ }

  const startedAt = new Date();
  const status = { state: 'running', percent: 0, step: 'init', scheduled, startedAt: startedAt.toISOString(), pid: process.pid };
  const report = (patch) => {
    Object.assign(status, patch, { updatedAt: new Date().toISOString() });
    try { writeJson(STATUS_PATH, status); } catch (e) { log(`status: ${e.message}`); }
  };
  // The page treats a backup silent for 5 minutes as lost.
  const heartbeat = setInterval(() => report({}), 60000);

  const steps = [];
  let cfg = null, target = null, work = null, bytes = 0, stopped = false;

  const finish = (state, err) => {
    clearInterval(heartbeat);
    const endedAt = new Date().toISOString();
    const entry = { startedAt: status.startedAt, endedAt, status: state, scheduled, destination: cfg && cfg.destination, label: target && target.label, bytes, steps };
    if (err) Object.assign(entry, { code: err.code, detail: err.detail });
    if (target && target.warnings.length) entry.warnings = target.warnings;
    try { writeJson(HISTORY_PATH, [...readHistory(), entry].slice(-HISTORY_MAX)); } catch (e) { log(`history: ${e.message}`); }
    report({ state: state === 'success' || state === 'partial' ? 'completed' : state, percent: state === 'success' ? 100 : status.percent, step: '', partial: state === 'partial', code: entry.code, detail: entry.detail });
    log(`${state}${err ? ` (${err.code}: ${err.detail})` : ''}, ${Math.round((Date.now() - startedAt) / 1000)} s, ${bytes} bytes`);
  };
  const cleanUp = async () => {
    if (target) await target.close().catch(() => {});
    if (work) fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(LOCK_PATH, { force: true });
  };
  const onStop = async () => {
    if (stopped) return;
    stopped = true;
    killChildren();
    finish('stopped');
    await Promise.race([cleanUp(), sleep(15000)]);
    process.exit(0);
  };
  process.on('SIGTERM', onStop);
  process.on('SIGINT', onStop);

  try {
    cfg = cfgLib.read();
    report({});
    const dest = cfgLib.openDest(cfg);

    // At night a NAS may be asleep: a scheduled backup tries again twice.
    for (let attempt = 1; ; attempt++) {
      target = makeTarget(cfg.destination, dest);
      log(`Backup to ${target.label} (${cfg.content.join(', ')})`);
      try { report({ step: 'connect' }); await target.reach(); await target.open(); break; }
      catch (e0) {
        const e = asBackupError(e0);
        const transient = ['host_unreachable', 'refused', 'nfs_refused', 'host_not_found', 'mount_failed', 'not_mounted'].includes(e.code);
        if (!scheduled || !transient || attempt >= 3) throw e;
        log(`Attempt ${attempt}: ${e.code} ${e.detail}. Trying again in 3 minutes`);
        await sleep(+process.env.BIRDASH_BACKUP_RETRY_MS || 180000);
      }
    }

    await fsp.mkdir(path.join(HOME, '.cache'), { recursive: true });
    for (const n of fs.readdirSync(path.join(HOME, '.cache'))) {     // left by a power cut
      if (n.startsWith('birdash-backup-')) fs.rmSync(path.join(HOME, '.cache', n), { recursive: true, force: true });
    }
    work = fs.mkdtempSync(path.join(HOME, '.cache', 'birdash-backup-'));   // not /tmp: it is in memory on a Pi
    const stamp = stampOf(startedAt);

    const n = cfg.content.length;
    // Each part stands on its own: a failure on one does not deprive you of the others.
    for (const [i, part] of cfg.content.entries()) {
      const pct = x => Math.floor((i + x / 100) / n * 100);
      report({ step: part, percent: pct(0) });
      try {
        if (part === 'db' || part === 'config') {
          const a = await (part === 'db' ? saveDatabases : saveConfig)(work, stamp);
          const free = await target.free().catch(() => null);
          if (free !== null && free < a.bytes * 1.05) throw new BackupError('no_space', target.label);
          report({ percent: pct(40) });
          await target.put(a.file, `${part}/${a.name}`, b => { const x = pct(40 + b / a.bytes * 55); if (x !== status.percent) report({ percent: x }); });
          fs.rmSync(a.file);
          bytes += a.bytes;
          const step = { id: part, ok: true, bytes: a.bytes };
          steps.push(step);
          log(`${part}: ${a.name}, ${a.bytes} bytes`);
          // Far fewer detections than before: a lost or replaced database must
          // not push the good copies out. They stay until someone says so.
          const fewer = part === 'db' && health.fewer(a.detections);
          if (part === 'db') step.detections = a.detections;
          if (fewer) {
            step.fewer = fewer;
            log(`db: ${fewer.now} detections against ${fewer.before} before. No old copy removed`);
          } else for (const old of toPrune(await target.list(part), `${station()}-${part}`, cfg.keep, cfg.monthly)) {
            await target.remove(`${part}/${old}`); log(`Removed old copy ${old}`);
          }
          if (part === 'db' && health.testDue()) {
            report({ step: 'test' });
            await testCopy(target, a, work, log, steps);
          }
        } else {
          let src = path.join(HOME, 'BirdSongs');
          if (!fs.existsSync(src)) throw new BackupError('path_not_found', src);
          src = fs.realpathSync(src);
          const until = scheduled ? audioDeadline(cfg, startedAt) : null;
          const ac = new AbortController();
          const timer = until && setTimeout(() => ac.abort(), Math.max(0, until - Date.now()));
          // Places: their databases go with the others, and the copies of a card are there to be analysed, then deleted.
          const exclude = ['StreamData/**', 'Places/*/cards/**', 'Places/*/*.db*', '*.tmp', '*.part', ...(part === 'audio' ? ['*.png'] : [])];
          let r;
          try {
            r = await target.copyTree(src, 'data/BirdSongs', { exclude, include: part === 'images' ? '*.png' : null, signal: ac.signal,
              onPercent: x => { const v = pct(x); if (v !== status.percent) report({ percent: v }); } });
          } finally { clearTimeout(timer); }
          if (stopped) return;
          steps.push({ id: part, ok: true, ...(r === 'interrupted' && { paused: true }) });
          log(`${part}: ${r}`);
        }
      } catch (e0) {
        if (stopped) return;
        const e = asBackupError(e0);
        steps.push({ id: part, ok: false, code: e.code, detail: e.detail });
        log(`${part}: FAILED ${e.code} ${e.detail}`);
      }
    }
    if (stopped) return;
    const readme = path.join(work, 'README.txt');
    fs.writeFileSync(readme, README);
    await target.put(readme, 'README.txt').catch(e => log(`README: ${e.message}`));

    rememberFree(target.label, await target.free().catch(() => null));

    const failed = steps.filter(x => !x.ok);
    if (failed.length) finish('failed', { code: failed[0].code, detail: failed[0].detail });
    else finish(steps.some(x => x.paused) ? 'partial' : 'success');
  } catch (e) {
    if (!stopped) finish('failed', asBackupError(e));
  } finally {
    if (!stopped) { clearInterval(heartbeat); await cleanUp(); }
  }
  return 'done';
}

/** Adds an entry to the history from outside a run. */
function addHistory(entry) { writeJson(HISTORY_PATH, [...readHistory(), entry].slice(-HISTORY_MAX)); }

module.exports = { placeDb, backup, runningPid, readHistory, addHistory, places, databases, copyDatabases, stampOf, station, lock, unlock: () => fs.rmSync(LOCK_PATH, { force: true }), writeJson, log, LOG_PATH };
