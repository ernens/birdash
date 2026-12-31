'use strict';
/**
 * When a database does not open, the site used to stop: no page, no word, and
 * the alerts silent since they live in the site. This small server answers in
 * its place. It says what is wrong, sends one alert, and offers to go back to a
 * copy; every other address answers 503 and brings the visitor to rescue.html.
 *
 * Told apart:
 *   damaged     SQLite cannot read the file
 *   missing     no birds.db on a station that had one (a disk not there?): an
 *               empty one used to be made without a word, then saved over the
 *               good copies
 *   full        no room left on the disk
 *   unreadable  rights, or the disk itself
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { DB_PATH, BIRDASH_DB_PATH } = require('./db-path');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');
// Written by a station at work, never by an installation.
const LIVED = ['db-stats.json', 'backup-count.json'];
const JSON_CT = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Birdash-Rescue': '1' };
const ALERT_EVERY = 24 * 3600 * 1000;

const lived = (dir = CONFIG_DIR) => LIVED.some(f => fs.existsSync(path.join(dir, f)));
const sizeOf = f => { try { return fs.statSync(f).size; } catch { return -1; } };
const beginMark = () => path.join(require('./backup/config').STATE_DIR, 'begin-empty');

/** What an error of the opening means here; null: not ours, the server stops as before. */
function kindOf(e) {
  const code = String(e.code || ''), msg = String(e.message);
  if (/^SQLITE_(CORRUPT|NOTADB)/.test(code) || /no such table: (main\.)?detections/.test(msg)) return 'damaged';
  if (/^SQLITE_FULL/.test(code) || code === 'ENOSPC') return 'full';
  if (/^SQLITE_(CANTOPEN|IOERR|READONLY|PERM)/.test(code) || code === 'EACCES') return 'unreadable';
  return null;
}

/** Opens the databases. Null when all is well, else { kind, file, detail }. */
function look() {
  if (sizeOf(DB_PATH) <= 0 && lived()) {
    // The owner chose to start again from nothing: once.
    if (fs.existsSync(beginMark())) fs.rmSync(beginMark(), { force: true });
    else return { kind: 'missing', file: 'birds.db', detail: DB_PATH };
  }
  if (sizeOf(DB_PATH) === 0) fs.rmSync(DB_PATH, { force: true });     // an empty file is no database: db.js makes one
  try { require('./db'); return null; } catch (e) {
    const kind = kindOf(e);
    if (!kind) throw e;
    const file = e.file || 'birds.db';
    return { kind, file, detail: `${file === 'birds.db' ? DB_PATH : BIRDASH_DB_PATH}: ${e.message}` };
  }
}

async function alert(trouble) {
  const { STATE_DIR } = require('./backup/config'), file = path.join(STATE_DIR, 'rescue-alert.json');
  let last = null;
  try { last = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first time */ }
  if (last && last.kind === trouble.kind && Date.now() - last.at < ALERT_EVERY) return;
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify({ kind: trouble.kind, at: Date.now() }));
  await require('./alerts').sendAlert('rescue');
}

/** Puts the damaged file aside; the site makes an empty one when it starts again. */
function beginEmpty(trouble) {
  const real = trouble.file === 'birds.db' ? DB_PATH : BIRDASH_DB_PATH;
  const aside = `${real}.damaged-${require('./backup/engine').stampOf(new Date())}`;
  if (sizeOf(real) > 0) fs.renameSync(real, aside);
  if (sizeOf(real + '-wal') > 0) fs.renameSync(real + '-wal', aside + '-wal');
  for (const x of ['', '-wal', '-shm']) fs.rmSync(real + x, { force: true });
  if (trouble.file === 'birds.db') {
    fs.mkdirSync(path.dirname(beginMark()), { recursive: true, mode: 0o700 });
    fs.writeFileSync(beginMark(), '');
  }
}

async function serve(trouble, port) {
  const { parseBirdnetConf, writeBirdnetConf } = require('./config');
  const auth = require('./auth'), authRoutes = require('../routes/auth'), backup = require('../routes/backup');
  console.error(`[rescue] ${trouble.kind}: ${trouble.detail}`);
  await auth.init({ parseBirdnetConf, writeBirdnetConf }).catch(e => console.error('[auth] init failed:', e.message));
  const json = (res, code, body) => { if (!res.headersSent) res.writeHead(code, JSON_CT); res.end(JSON.stringify(body)); };
  const requireAuth = (req, res) => {
    const token = process.env.BIRDASH_API_TOKEN;
    if (!token || req.user) return true;
    json(res, 401, { error: 'Unauthorized' });
    return false;
  };
  const ctx = { requireAuth, parseBirdnetConf, writeBirdnetConf, JSON_CT: { 'Content-Type': 'application/json' } };

  const server = http.createServer((req, res) => {
    try {
      const pathname = req.url.split('?')[0].replace(/\/$/, '') || '/';
      if (auth.isCrossSiteWrite(req, null)) return json(res, 403, { error: 'Cross-site request refused', code: 'CROSS_SITE' });
      if (pathname === '/api/health') return json(res, 503, { status: 'rescue', kind: trouble.kind });
      if (!auth.gate(req, res, pathname)) return;
      if (authRoutes.handle(req, res, pathname, ctx)) return;
      if (backup.inRescue(req.method, pathname) && backup.handle(req, res, pathname, ctx)) return;
      if (pathname === '/api/rescue' && req.method === 'GET') return json(res, 200, { ...trouble, bytes: Math.max(0, sizeOf(trouble.file === 'birds.db' ? DB_PATH : BIRDASH_DB_PATH)) });
      if (pathname === '/api/rescue' && req.method === 'POST') {
        if (!requireAuth(req, res)) return;
        let body = '';
        req.on('data', c => { if (body.length < 1000) body += c; });
        req.on('end', () => {
          try {
            const { action } = JSON.parse(body || '{}');
            if (!['retry', 'empty'].includes(action) || (action === 'empty' && !['damaged', 'missing'].includes(trouble.kind))) return json(res, 400, { error: 'action' });
            if (require('./backup/engine').runningPid()) return json(res, 409, { error: 'busy', code: 'busy' });
            if (action === 'empty') beginEmpty(trouble);
            json(res, 200, { ok: true });
            // systemd starts the server again a few seconds after a failure.
            setTimeout(() => process.exit(1), 300);
          } catch (e) { json(res, 500, { error: e.message }); }
        });
        return;
      }
      return json(res, 503, { error: 'rescue', code: 'rescue', kind: trouble.kind });
    } catch (e) {
      console.error('[rescue]', e.message);
      json(res, 500, { error: e.message });
    }
  });
  server.listen(port, '127.0.0.1', () => console.log(`[rescue] API on http://127.0.0.1:${port}`));
  process.on('SIGTERM', () => process.exit(0));
  alert(trouble).catch(e => console.error('[rescue] alert:', e.message));
}

module.exports = { look, serve, kindOf, lived, beginEmpty };
