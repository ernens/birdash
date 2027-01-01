'use strict';
/**
 * Going back to a copy. Lives in its own process (scripts/restore.js): the
 * server is stopped meanwhile, and may be the very thing that no longer starts.
 *
 *   check   brings the copy back, opens it, compares it with the station
 *   run     puts it in place; what was there is moved aside, never overwritten
 *   undo    puts back what the last run moved aside
 *
 * The recording service is never stopped: what it records waits for the engine.
 * If the station does not come up with the copy, the former state returns.
 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const cfgLib = require('./config');
const engine = require('./engine');
const health = require('./health');
const { makeTarget, asBackupError, run } = require('./targets');
const { parse, copies, unpack, verifyDb, verifyDir, describe } = require('./archive');
const snapshots = require('./snapshot');
const { BackupError, PROJECT_ROOT, CONFIG_PATH, STATE_DIR } = cfgLib;

const CONFIG_DIR = path.dirname(CONFIG_PATH);
const STATUS = path.join(CONFIG_DIR, 'restore-status.json');
const UNDO = path.join(STATE_DIR, 'restore-undo.json');
const WORK = path.join(os.homedir(), '.cache', 'birdash-restore');
const REBUILD_MARK = path.join(PROJECT_ROOT, 'config', '.rebuild-aggregates');
const SERVICES = ['birdash', 'birdengine', 'birdengine-stability'];   // whatever opens the databases
const CHECKED_FOR_MS = 24 * 3600 * 1000;
const START_WAIT_S = +process.env.BIRDASH_RESTORE_WAIT_S || 90;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const mb = n => Math.round(n / 1e6);

// ── Status, read by the page ────────────────────────────────────────────────

let _status = null;
function report(patch) {
  _status = { ..._status, ...patch, pid: process.pid, updatedAt: new Date().toISOString() };
  try { engine.writeJson(STATUS, _status); } catch (e) { engine.log(`restore status: ${e.message}`); }
  if (patch.step) engine.log(`restore: ${patch.step}`);
}

/** Said by the server as soon as it has started the process, which takes a second or two to speak. */
function announce(action, name, pid) {
  engine.writeJson(STATUS, { ...begin(action, name), step: 'connect', pid, updatedAt: new Date().toISOString() });
}
const begin = (action, name) => ({ state: action === 'check' ? 'checking' : 'restoring', action, name, percent: 0, startedAt: new Date().toISOString() });

/** For the page: the status, the copy put aside, and whether a check still holds. */
function readStatus() {
  const s = readJson(STATUS) || { state: 'idle' };
  if (['checking', 'restoring'].includes(s.state) && engine.runningPid() !== s.pid && Date.now() - Date.parse(s.updatedAt) > 10000) {
    Object.assign(s, { state: 'failed', code: 'lost' });
  }
  if (s.state === 'ready' && !checked(s.name)) s.state = 'idle';
  const u = readJson(UNDO);
  return { ...s, undo: u && u.files.some(f => fs.existsSync(f.aside)) ? { at: u.at, bytes: u.files.reduce((n, f) => n + size(f.aside), 0), what: u.what } : null };
}
const size = f => { try { return fs.statSync(f).size; } catch { return 0; } };

// ── Reaching the copies ─────────────────────────────────────────────────────

async function withTarget(fn) {
  const cfg = cfgLib.read();
  const target = makeTarget(cfg.destination, cfgLib.openDest(cfg));
  try { await target.reach(); await target.open(); return await fn(target); }
  catch (e) { throw asBackupError(e); }
  finally { await target.close().catch(() => {}); }
}
/**
 * { copies, error }: those of the destination, and those an update left on the
 * station. The second must show even when the first cannot be reached.
 */
async function list() {
  const here = snapshots.list();
  try { return { copies: [...await withTarget(copies), ...here].sort((a, b) => b.at.localeCompare(a.at)) }; }
  catch (e) {
    if (!here.length) throw e;
    return { copies: here, error: { code: e.code, detail: e.detail } };
  }
}

// ── Check ───────────────────────────────────────────────────────────────────

/** The result of a check made less than a day ago, its files still there. */
function checked(name) {
  const c = readJson(path.join(WORK, 'checked.json'));
  return c && c.name === name && Date.now() - Date.parse(c.at) < CHECKED_FOR_MS && Object.values(c.files).every(f => fs.existsSync(f)) ? c : null;
}

/** What the station holds now; null when its database cannot be read. */
function present() {
  const files = Object.fromEntries(engine.places());
  try { const d = describe(files); return d.detections === undefined ? null : d; } catch { return null; }
}

function fromSnapshot(name) {
  const v = verifyDir(snapshots.folder(name), name);
  return { name, at: new Date().toISOString(), made: v.manifest.date, version: v.manifest.version, station: engine.station(), files: v.files, config: null, info: v.info };
}

async function check(name) {
  if (!parse(name)) throw new BackupError('invalid_field', name);
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true, mode: 0o700 });
  const local = parse(name).local;
  if (local) report({ step: 'fetch', percent: 0 });
  const res = local ? fromSnapshot(name) : await withTarget(async target => {
    const bytes = await target.size(`db/${name}`), s = await fsp.statfs(WORK);
    if (!bytes) throw new BackupError('path_not_found', name);
    // The archive, what comes out of it, and room for the station to go on.
    const need = bytes * 1.1 + Math.max(size(engine.places()[0][1]), bytes * 10) + 300e6;
    if (s.bavail * s.bsize < need) throw new BackupError('no_space_local', `${mb(s.bavail * s.bsize)} / ${mb(need)} MB`);
    report({ step: 'fetch', percent: 0 });
    const v = await verifyDb(target, name, WORK, x => report({ percent: x }));
    const cName = name.replace('-db-', '-config-');
    let config = null;
    if (await target.size(`config/${cName}`)) {
      report({ step: 'config' });
      const dir = await unpack(target, cName, WORK).catch(e => { engine.log(`restore: settings unreadable: ${e.message}`); return null; });
      if (dir) config = settingsOf(dir).length ? dir : null;
    }
    return { name, at: new Date().toISOString(), made: v.manifest.date, version: v.manifest.version, station: parse(name).station, files: v.files, config, info: v.info };
  });
  engine.writeJson(path.join(WORK, 'checked.json'), res);
  return res;
}

// ── Settings ────────────────────────────────────────────────────────────────
// Only the station's own. Never those of the system (fstab, web server,
// services): written on another day or machine, they could keep it from starting.

const SETTINGS_KEPT = /^(backup.*|restore-status|station-count|sounds-missing|alert-state|update-progress|audio-watchdog\.state|sound_level|db-stats|detection-profiles|birdash\.service|taxonomy-synonyms|birdnet-v3-names|detection_rules|tmux.*|.*\.example)(\.|$)/;

/** Where a saved settings file goes on this station, or null. */
function settingPlace(saved) {
  const { BIRDNET_CONF, BIRDNET_DIR } = require('../config');
  const base = path.basename(saved), up = path.basename(path.dirname(saved));
  if (base === 'birdnet.conf') return BIRDNET_CONF;
  if (base === '.asoundrc') return path.join(os.homedir(), base);
  if (/\/birdash\/config\/local\/[^/]+$/.test(saved)) return path.join(PROJECT_ROOT, 'config', 'local', base);
  if (/\/birdash\/config\/[^/]+$/.test(saved)) return SETTINGS_KEPT.test(base) ? null : path.join(PROJECT_ROOT, 'config', base);
  if (/\/public\/js\/birdash-local\.js$/.test(saved)) return path.join(PROJECT_ROOT, 'public', 'js', base);
  if (/^(include|exclude|whitelist)_species_list\.txt$/.test(base)) {
    const dir = { 'BirdNET-Pi': BIRDNET_DIR, birdengine: path.join(os.homedir(), 'birdengine'), engine: path.join(PROJECT_ROOT, 'engine') }[up];
    return dir && fs.existsSync(dir) ? path.join(dir, base) : null;
  }
  return null;
}
/** [{ from, to }] of the settings of an unpacked archive. */
function settingsOf(dir) {
  const root = path.join(dir, 'files'), out = [], seen = new Set();
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile()) {
        const to = settingPlace(f.slice(root.length));
        if (to && !seen.has(to)) { seen.add(to); out.push({ from: f, to }); }
      }
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out;
}

// ── Services ────────────────────────────────────────────────────────────────

const systemctl = (...a) => run('sudo', ['-n', 'systemctl', ...a], { timeout: 180000 });
const active = async s => (await run('systemctl', ['is-active', s], { timeout: 10000 })).out.trim();

/** Services to start again: running, or trying to (a damaged database makes them fail in a loop). */
async function stopServices() {
  const on = [];
  for (const s of SERVICES) if (['active', 'activating', 'failed', 'reloading'].includes(await active(s))) on.push(s);
  for (const s of on) {
    const r = await systemctl('stop', s);
    if (r.code !== 0) { await startServices(on); throw new BackupError('sudo_needed', (r.err || s).trim().slice(0, 200)); }
  }
  return on;
}
async function startServices(on) {
  for (const s of on) { await systemctl('reset-failed', s); await systemctl('start', s); }
}

/** Processes that hold a file open. A database replaced under one of them blocks or loses rows. */
function holders(files) {
  const real = new Set(files.flatMap(f => { try { const r = fs.realpathSync(f); return [r, r + '-wal', r + '-shm']; } catch { return []; } })), out = [];
  for (const pid of fs.readdirSync('/proc').filter(d => /^\d+$/.test(d) && +d !== process.pid)) {
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        if (real.has(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))) { out.push(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).slice(0, 3).join(' ')); break; }
      }
    } catch { /* another user's, or gone */ }
  }
  return out;
}
async function whenFree(files) {
  let who = [];
  for (let i = 0; i < 120; i++) { who = holders(files); if (!who.length) return; await new Promise(r => setTimeout(r, 500)); }
  throw new BackupError('db_in_use', who.join(', ').slice(0, 200));
}

/** Waits for the site to answer with the expected number of detections or more. */
async function siteAnswers(expected) {
  const port = process.env.BIRDASH_PORT || 7474;
  let why = '';
  for (let i = 0; i < START_WAIT_S; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) });
      const h = await r.json().catch(() => ({}));
      if (r.ok && (h.total_detections === undefined || expected === undefined || h.total_detections >= expected)) return;
      why = `HTTP ${r.status}, ${Number(h.total_detections)}/${expected}`;
      if (h.status === 'rescue') break;      // it runs, and cannot open this database: no use waiting
    } catch (e) { why = (e.cause && e.cause.code) || e.message; }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new BackupError('site_silent', why);
}

// ── Putting files in place ──────────────────────────────────────────────────

const owned = f => { try { fs.accessSync(fs.existsSync(f) ? f : path.dirname(f), fs.constants.W_OK); fs.accessSync(path.dirname(f), fs.constants.W_OK); return true; } catch { return false; } };

/** Moves one file aside and another in its place, on the same disk, in one step each. */
async function swap({ from, to, aside, move }) {
  const isDb = /\.db$/.test(to);
  fs.mkdirSync(path.dirname(aside), { recursive: true, mode: 0o700 });
  if (!owned(to)) {      // /etc/birdnet/birdnet.conf on some stations: written in place, its owner and rights kept
    if (fs.existsSync(to)) fs.copyFileSync(to, aside);
    const r = await run('sudo', ['-n', 'cp', '--no-preserve=all', from, to], { timeout: 20000 });
    if (r.code !== 0) throw new BackupError('no_permission', to);
    return;
  }
  const real = fs.existsSync(to) ? fs.realpathSync(to) : to;
  const mode = fs.existsSync(real) ? fs.statSync(real).mode & 0o777 : isDb ? 0o664 : 0o600;
  const ready = `${real}.restoring`;
  if (move) { fs.renameSync(from, ready); if (isDb && fs.existsSync(from + '-wal')) fs.renameSync(from + '-wal', real + '.restoring-wal'); }
  else {
    fs.mkdirSync(path.dirname(real), { recursive: true });
    // The copy brought back is ours: moved when on the same disk, so the site stops for less time.
    try { if (!isDb || !from.startsWith(WORK + path.sep)) throw 0; fs.renameSync(from, ready); } catch { await fsp.copyFile(from, ready); }
    const h = await fsp.open(ready, 'r+'); await h.sync(); await h.close();
  }
  fs.chmodSync(ready, mode);
  if (fs.existsSync(real)) fs.renameSync(real, aside);
  // The log belongs to the database it was written for: it leaves with it.
  if (isDb) {
    if (fs.existsSync(real + '-wal')) fs.renameSync(real + '-wal', aside + '-wal');
    fs.rmSync(real + '-shm', { force: true });
    if (fs.existsSync(real + '.restoring-wal')) fs.renameSync(real + '.restoring-wal', real + '-wal');
  }
  fs.renameSync(ready, real);
}

/** Next to the file, so that moving it aside is instant and needs no room. */
const asidePath = (to, stamp) => {
  const real = fs.existsSync(to) ? fs.realpathSync(to) : to;
  return owned(real) ? path.join(path.dirname(real), `before-restore-${stamp}`, path.basename(real)) : path.join(STATE_DIR, `before-restore-${stamp}`, path.basename(real));
};

/** items: [{ from, to, move }]. Stops, swaps, starts, checks; comes back on failure. */
async function install(items, { expected, what }) {
  const stamp = engine.stampOf(new Date()), done = [];
  for (const it of items) it.aside = asidePath(it.to, stamp);
  const previous = readJson(UNDO);
  report({ step: 'stop', percent: 10 });
  const on = await stopServices();
  try {
    await whenFree(items.map(i => i.to));
    report({ step: 'place', percent: 30 });
    for (const it of items) it.had = fs.existsSync(it.to);
    // Written first: a power cut from here on leaves a way back.
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    engine.writeJson(UNDO, { at: new Date().toISOString(), what, files: items.map(({ to, aside, had }) => ({ to, aside, had })) });
    for (const it of items) { done.push(it); await swap(it); }
    fs.writeFileSync(REBUILD_MARK, '');
    report({ step: 'start', percent: 70 });
    await startServices(on);
    if (on.includes('birdash')) { report({ step: 'verify', percent: 85 }); await siteAnswers(expected); }
  } catch (e) {
    engine.log(`restore: ${e.code || ''} ${e.detail || e.message}. Putting the former state back`);
    report({ step: 'back', percent: 90 });
    for (const s of on) await systemctl('stop', s);
    await whenFree(items.map(i => i.to)).catch(() => {});
    for (const it of done.reverse()) {
      try {
        if (!fs.existsSync(it.aside)) { if (!it.had && owned(it.to)) fs.rmSync(it.to, { force: true }); continue; }   // not reached yet, or new
        if (it.had) {
          const refused = path.dirname(it.aside) + '-refused';     // same disk, then thrown away
          await swap({ from: it.aside, to: it.to, aside: path.join(refused, path.basename(it.to)), move: owned(it.to) });
          fs.rmSync(refused, { recursive: true, force: true });
        }
      } catch (e2) { engine.log(`restore: ${it.to} NOT put back: ${e2.message}. It is in ${it.aside}`); e.stuck = it.aside; }
    }
    for (const it of items) for (const x of ['.restoring', '.restoring-wal']) fs.rmSync(it.to + x, { force: true });
    if (!e.stuck) { if (previous) engine.writeJson(UNDO, previous); else fs.rmSync(UNDO, { force: true }); cleanAside(items); }
    await startServices(on);
    throw e;
  }
  // One way back is kept, the last.
  if (previous) dropAside(previous.files);
}
function cleanAside(files) { for (const d of new Set(files.map(f => path.dirname(f.aside)))) if (/before-restore-[\d-]+$/.test(d)) { try { fs.rmdirSync(d); } catch { /* not empty */ } } }
function dropAside(files) {
  for (const f of files) if (/\/before-restore-[\d-]+\/[^/]+$/.test(f.aside)) for (const x of ['', '-wal', '-shm']) fs.rmSync(f.aside + x, { force: true });
  cleanAside(files);
}

async function restore(name, { settings = false, onlyAnswers = false } = {}) {
  const c = checked(name) || await check(name);
  _status = { ..._status, state: 'restoring', name, info: c.info };
  const here = Object.fromEntries(engine.places());
  // Those of a place this station no longer has, or never had: they come back with their copy.
  for (const n of Object.keys(c.files)) if (!here[n] && engine.placeDb(n)) here[n] = engine.placeDb(n);
  const items = Object.entries(c.files).filter(([n]) => here[n] && (!onlyAnswers || n === 'birdash.db') && (n !== 'engine-birds.db' || fs.existsSync(here[n]))).map(([n, from]) => ({ from, to: here[n] }));
  if (!items.length) throw new BackupError('copy_unreadable', name);
  if (settings && !onlyAnswers) {
    if (!c.config) throw new BackupError('config_missing', name);
    items.push(...settingsOf(c.config));
  }
  await install(items, { expected: onlyAnswers ? undefined : c.info.detections, what: { name, settings, onlyAnswers, made: c.made } });
  if (!onlyAnswers) health.acceptCount(c.info.detections);
  fs.rmSync(WORK, { recursive: true, force: true });
  return c;
}

async function undo() {
  const u = readJson(UNDO), files = u ? u.files.filter(f => f.had && fs.existsSync(f.aside)) : [];
  if (!files.length) throw new BackupError('nothing_to_undo');
  const main = files.find(f => f.to === engine.places()[0][1]);
  let expected; try { expected = main && describe({ 'birds.db': main.aside }).detections; } catch { /* it was damaged: whatever it holds */ }
  await install(files.map(f => ({ from: f.aside, to: f.to, move: owned(f.to) })), { expected, what: { undone: u.what } });
  if (expected) health.acceptCount(expected);
}
/** Deletes what the last restore moved aside. */
function forget() { const u = readJson(UNDO); if (u) dropAside(u.files); fs.rmSync(UNDO, { force: true }); }

// ── Entry ───────────────────────────────────────────────────────────────────

/** Runs one action under the lock shared with the backups, its outcome in the status file. */
async function perform(action, name, opts = {}) {
  if (!engine.lock()) throw new BackupError('busy');
  _status = begin(action, name);
  report({ step: 'connect' });
  try {
    if (action === 'check') {
      const c = await check(name);
      report({ state: 'ready', step: '', percent: 100, info: c.info, now: present(), made: c.made, version: c.version, other: c.station === engine.station() ? null : c.station, settings: !!c.config });
      return c;
    }
    const c = action === 'undo' ? await undo() : await restore(name, opts);
    report({ state: 'done', step: '', percent: 100 });
    engine.log(`restore: ${action} done`);
    return c;
  } catch (e0) {
    const e = asBackupError(e0);
    report({ state: 'failed', step: '', code: e.code, detail: e.detail, stuck: e0.stuck });
    engine.log(`restore: ${action} FAILED ${e.code} ${e.detail}`);
    throw e;
  } finally { engine.unlock(); }
}

module.exports = { list, perform, announce, readStatus, forget, present, settingPlace, settingsOf, STATUS };
