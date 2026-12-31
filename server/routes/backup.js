'use strict';
/**
 * Backup routes — /api/backup-* — and the timer that starts scheduled backups.
 * The work itself is in server/lib/backup/, run by scripts/backup-run.js.
 */
const path = require('path');
const fs   = require('fs');
const { spawn } = require('child_process');
const safeConfig = require('../lib/safe-config');
const cfgLib = require('../lib/backup/config');
const { nextSlot, lastSlot, dueSlot } = require('../lib/backup/schedule');
const { runningPid, readHistory, addHistory } = require('../lib/backup/engine');
const health = require('../lib/backup/health');
const restore = require('../lib/backup/restore');
const { parse } = require('../lib/backup/archive');
const { run, makeTarget } = require('../lib/backup/targets');
const sizes = require('../lib/backup/sizes');
const { DB_PATH } = require('../lib/db-path');

const { CONFIG_PATH, STATUS_PATH, STATE_DIR, PROJECT_ROOT, BackupError } = cfgLib;
const RUNNER = path.join(PROJECT_ROOT, 'scripts', 'backup-run.js');
const RESTORER = path.join(PROJECT_ROOT, 'scripts', 'restore.js');
const MISSING_PATH = path.join(PROJECT_ROOT, 'config', 'sounds-missing.json');
const RETRY_LOST_MS = 12 * 3600 * 1000;
const SLOT_FILE = path.join(STATE_DIR, 'backup-last-slot');
const TEST_TIMEOUT_MS = 90000;

let _timer = null, _testing = false, _notified = null;

function json(res, code, body) {
  if (res.headersSent) return;
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
/** A BackupError is the user's to fix (400); anything else is ours (500). */
function fail(res, e) {
  if (e instanceof BackupError) return json(res, 400, { error: e.message, code: e.code, field: e.field });
  console.error('[backup]', e);
  return json(res, 500, { error: e.message });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new BackupError('invalid_field', 'JSON')); } });
    req.on('error', reject);
  });
}

// ── Running ─────────────────────────────────────────────────────────────────

/** Detached: restarting, updating or stopping the server does not cut it. */
function launch(script, args) {
  if (runningPid()) return false;
  const p = spawn(process.execPath, [script, ...args], { detached: true, stdio: 'ignore', env: { ...process.env, BIRDASH_DB: DB_PATH } });
  p.on('error', e => console.error('[backup] could not start:', e.message));
  p.unref();
  return p.pid;
}
const startBackup = ({ scheduled = false } = {}) => launch(RUNNER, scheduled ? ['--scheduled'] : []);

function readStatus() {
  let s;
  try { s = JSON.parse(fs.readFileSync(STATUS_PATH, 'utf8')); } catch { return { state: 'idle' }; }
  // Cut by a power failure: the file still says "running". A status without a
  // pid comes from a script of the user's own, which may stay silent longer.
  const quiet = Date.now() - new Date(s.updatedAt || 0);
  if (s.state === 'running' && (s.pid ? runningPid() !== s.pid && quiet > 10000 : quiet > 3600000)) {
    return { ...s, state: 'failed', code: 'lost' };
  }
  return s;
}

const readSlot = () => { try { return parseInt(fs.readFileSync(SLOT_FILE, 'utf8'), 10) || 0; } catch { return null; } };
function writeSlot(ms) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(SLOT_FILE, String(ms));
}

function tick() {
  try {
    const cfg = cfgLib.read();
    const done = readSlot();
    // First start with a schedule: wait for the next slot, do not catch up.
    if (done === null) { const l = lastSlot(cfg); if (l) writeSlot(l.getTime()); }
    else {
      const due = dueSlot(cfg, done);
      if (due && !runningPid()) { writeSlot(due.getTime()); startBackup({ scheduled: true }); }
    }
  } catch (e) { console.error('[backup] schedule:', e.message); }
  if (_notified === null) notifyFailure();   // what was known before this start
  closeLost();
  notifyFailure();
  notifyMissing();
}

/** A backup cut by a power failure: say so, and start a scheduled one again, once. */
function closeLost() {
  try {
    const s = readStatus();
    if (s.state !== 'failed' || s.code !== 'lost' || !s.pid) return;
    const before = readHistory().pop();
    const cfg = cfgLib.read(), now = new Date().toISOString();
    addHistory({ startedAt: s.startedAt, endedAt: now, status: 'failed', code: 'lost', scheduled: !!s.scheduled, destination: cfg.destination, bytes: 0, steps: [] });
    fs.writeFileSync(STATUS_PATH, JSON.stringify({ ...s, pid: undefined, endedAt: now }));
    if (s.scheduled && !(before && before.code === 'lost') && Date.now() - new Date(s.startedAt) < RETRY_LOST_MS) startBackup({ scheduled: true });
  } catch (e) { console.error('[backup] lost:', e.message); }
}

const readMissing = () => { try { return JSON.parse(fs.readFileSync(MISSING_PATH, 'utf8')); } catch { return null; } };
let _missingAt;
/** Many clips not found at once (engine/sounds.py): a disk that is not there? */
function notifyMissing() {
  const m = readMissing(), at = m ? m.at : 0;
  if (_missingAt !== undefined && at > _missingAt) require('../lib/alerts').sendAlert('sounds_missing', { v: m.lost });
  _missingAt = at;
}

/** A backup that fails at night in silence is worse than none: send the alert. */
function notifyFailure() {
  const last = readHistory().pop();
  const at = last ? last.endedAt : '';
  if (_notified === null) { _notified = at; return; }
  if (at === _notified) return;
  _notified = at;
  const db = Array.isArray(last.steps) && last.steps.find(s => s.id === 'db');
  if (last.status === 'failed') require('../lib/alerts').sendBackupAlert(last);
  else if (db && db.fewer) require('../lib/alerts').sendAlert('backup_fewer', { v: db.fewer.now, max: db.fewer.before });
}

/**
 * Moves an existing install to this version: encrypts passwords stored in clear
 * and removes the crontab lines older versions added. Safe to repeat.
 */
async function migrate() {
  try {
    if (cfgLib.encryptLegacy(cfgLib.readRaw())) {
      await safeConfig.updateConfig(CONFIG_PATH, c => cfgLib.encryptLegacy(c) || c, null, { label: 'backup: encrypt stored passwords', mode: 0o600 });
    }
    if (fs.existsSync(CONFIG_PATH)) fs.chmodSync(CONFIG_PATH, 0o600);
  } catch (e) { console.error('[backup] passwords not encrypted:', e.message); }
  try {
    const cur = await run('crontab', ['-l'], { timeout: 10000 });
    if (cur.code !== 0 || !/# BIRDASH_BACKUP/.test(cur.out)) return;
    const kept = cur.out.split('\n').filter(l => !/# BIRDASH_BACKUP(_WINDOW)?\s*$/.test(l)).join('\n');
    const r = await run('crontab', ['-'], { input: kept, timeout: 10000 });
    if (r.code === 0) console.log('[backup] crontab entries of the previous version removed');
  } catch { /* no cron on this system */ }
}

function start() {
  if (_timer) return;
  migrate().finally(tick);
  _timer = setInterval(tick, 30000);
}
function shutdown() { clearInterval(_timer); _timer = null; }

// ── Routes ──────────────────────────────────────────────────────────────────

function handle(req, res, pathname, ctx) {
  const { requireAuth, db, parseBirdnetConf } = ctx;

  if (req.method === 'GET' && pathname === '/api/backup-config') {
    try { json(res, 200, cfgLib.forBrowser(cfgLib.read())); } catch (e) { fail(res, e); }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/backup-config') {
    if (!requireAuth(req, res)) return true;
    (async () => {
      const form = await readBody(req);
      const before = cfgLib.read();
      const next = await safeConfig.updateConfig(CONFIG_PATH, cur => cfgLib.applyForm(form, cfgLib.normalize(cur)), null,
        { label: 'POST /api/backup-config', mode: 0o600 });
      // A new time starts at its next occurrence, not with a catch-up right away.
      if (['schedule', 'scheduleTime', 'weekday'].some(k => before[k] !== next[k])) {
        const l = lastSlot(next); if (l) writeSlot(l.getTime());
      }
      json(res, 200, { ok: true, config: cfgLib.forBrowser(next) });
    })().catch(e => fail(res, e));
    return true;
  }

  // Tests the values on screen, saved or not.
  if (req.method === 'POST' && pathname === '/api/backup-test') {
    if (!requireAuth(req, res)) return true;
    (async () => {
      const { destination, fields, acceptNewKey } = await readBody(req);
      if (!cfgLib.DESTS[destination]) throw new BackupError('invalid_field', 'destination', { field: 'destination' });
      const dest = cfgLib.resolveDest(destination, fields, cfgLib.read());
      cfgLib.checkDest(destination, dest);
      if (_testing) throw new BackupError('busy');
      _testing = true;
      try {
        const r = await run(process.execPath, [RUNNER, '--test'], { input: JSON.stringify({ type: destination, dest, acceptNewKey: acceptNewKey === true }), timeout: TEST_TIMEOUT_MS });
        if (r.killed) throw new BackupError('host_unreachable');
        const result = JSON.parse(r.out);
        if (result.ok) sizes.rememberFree(result.label, result.free);
        json(res, 200, result);
      } finally { _testing = false; }
    })().catch(e => fail(res, e));
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/backup-run') {
    if (!requireAuth(req, res)) return true;
    try {
      const cfg = cfgLib.read();
      cfgLib.checkDest(cfg.destination, cfg[cfg.destination]);
      if (!startBackup()) throw new BackupError('busy');
      json(res, 200, { ok: true });
    } catch (e) { fail(res, e); }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/backup-stop') {
    if (!requireAuth(req, res)) return true;
    const pid = runningPid();
    if (!pid) { json(res, 404, { error: 'No backup in progress', code: 'not_running' }); return true; }
    try { process.kill(pid, 'SIGTERM'); json(res, 200, { ok: true }); } catch (e) { fail(res, e); }
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/backup-progress') { json(res, 200, readStatus()); return true; }

  // ── Going back to a copy ──
  if (req.method === 'GET' && pathname === '/api/backup-health') {
    json(res, 200, { test: health.lastTest(), testEvery: health.TEST_EVERY_DAYS, fewer: health.doubt(readHistory()), restore: restore.readStatus(), missing: readMissing() });
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/backup-copies') {
    // In its own process: a sleeping NAS must not hold the server.
    run(process.execPath, [RESTORER, 'list', '--json'], { timeout: TEST_TIMEOUT_MS }).then(r => {
      if (r.killed) throw new BackupError('host_unreachable');
      if (r.code !== 0) { const m = r.err.trim().split('\n').pop().match(/^([a-z_]+) ?(.*)$/); throw m ? new BackupError(m[1], m[2]) : new BackupError('unknown', r.err.trim().slice(0, 200)); }
      json(res, 200, JSON.parse(r.out));
    }).catch(e => fail(res, e));
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/backup-restore') {
    if (!requireAuth(req, res)) return true;
    readBody(req).then(({ action, name, settings, only }) => {
      if (action === 'forget') { if (runningPid()) throw new BackupError('busy'); restore.forget(); return json(res, 200, { ok: true }); }
      if (!['check', 'run', 'undo'].includes(action)) throw new BackupError('invalid_field', 'action');
      if (action !== 'undo' && !parse(name)) throw new BackupError('invalid_field', 'name');
      const s = restore.readStatus();
      if (action === 'run' && !(s.state === 'ready' && s.name === name)) throw new BackupError('not_checked');
      if (action === 'undo' && !s.undo) throw new BackupError('nothing_to_undo');
      const pid = launch(RESTORER, [action, ...(action === 'undo' ? [] : [name]), ...(settings === true ? ['--settings'] : []), ...(only === 'birdash.db' ? ['--only-answers'] : [])]);
      if (!pid) throw new BackupError('busy');
      restore.announce(action, name, pid);
      json(res, 200, { ok: true });
    }).catch(e => fail(res, e));
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/backup-accept-count') {
    if (!requireAuth(req, res)) return true;
    try { health.acceptCount(db.prepare('SELECT COUNT(*) FROM detections').pluck().get()); json(res, 200, { ok: true }); } catch (e) { fail(res, e); }
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/backup-history') { json(res, 200, readHistory()); return true; }

  if (req.method === 'GET' && pathname === '/api/backup-sizes') {
    try {
      const cfg = cfgLib.read();
      let dbBytes = 0; try { dbBytes = fs.statSync(DB_PATH).size; } catch { /* new station */ }
      json(res, 200, sizes.summary(readHistory(), makeTarget(cfg.destination, cfg[cfg.destination]).label, dbBytes));
    } catch (e) { fail(res, e); }
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/backup-schedule') {
    try { const n = nextSlot(cfgLib.read()); json(res, 200, { nextRun: n ? n.toISOString() : null }); } catch (e) { fail(res, e); }
    return true;
  }

  return false; // not handled
}

// A copy brought back, and nothing else: all that answers when the database does not open (rescue.js).
const RESCUE = new Set(['/api/backup-health', '/api/backup-copies', '/api/backup-restore', '/api/backup-config']);
const inRescue = (method, pathname) => RESCUE.has(pathname) && !(method === 'POST' && pathname === '/api/backup-config');

module.exports = { handle, inRescue, start, shutdown, readStatus };
