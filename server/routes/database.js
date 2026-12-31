'use strict';
/** Settings > Database: state of the databases, and a check that changes nothing. */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const tasks = require('../lib/tasks');

const CHECKER = path.join(__dirname, '..', 'lib', 'db-check.js');
let _checking = null;

const bytes = f => ['', '-wal'].reduce((n, s) => { try { return n + fs.statSync(f + s).size; } catch { return n; } }, 0);
const quote = s => `"${String(s).replace(/"/g, '""')}"`;

/** Tables of each attached database, with their number of rows. */
function tables(db) {
  const out = [];
  for (const { name: schema } of db.pragma('database_list')) {
    if (schema === 'temp') continue;
    for (const { name } of db.prepare(`SELECT name FROM ${quote(schema)}.sqlite_master WHERE type = 'table' ORDER BY name`).all()) {
      out.push({
        schema, name,
        count: db.prepare(`SELECT COUNT(*) AS n FROM ${quote(schema)}.${quote(name)}`).get().n,
        internal: /^sqlite_/.test(name),
      });
    }
  }
  return out;
}

function files(db) {
  return db.pragma('database_list').filter(d => d.file).map(d => ({ schema: d.name, name: path.basename(d.file), file: d.file, bytes: bytes(d.file) }));
}

function handle(req, res, pathname, ctx) {
  const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };

  // Its other half is in lib/rescue.js, which answers when the database does not open.
  if (req.method === 'GET' && pathname === '/api/rescue') { json(200, { kind: null }); return true; }

  if (req.method === 'GET' && pathname === '/api/database') {
    try {
      const { db } = ctx;
      const span = db.prepare('SELECT MIN(Date) AS first, MAX(Date) AS last FROM detections').get();
      const list = tables(db);
      json(200, {
        files: files(db).map(({ schema, name, bytes }) => ({ schema, name, bytes })),
        detections: (list.find(t => t.schema === 'main' && t.name === 'detections') || {}).count || 0,
        first: span.first, last: span.last,
        tables: list,
        checking: !!_checking,
      });
    } catch (e) { json(500, { error: e.message }); }
    return true;
  }

  // Reads every page of each database; finds damage, repairs nothing.
  if (req.method === 'POST' && pathname === '/api/database/check') {
    if (!ctx.requireAuth(req, res)) return true;
    if (!_checking) {
      const list = files(ctx.db);
      const task = tasks.begin('dbcheck');
      _checking = new Promise(resolve => {
        execFile(process.execPath, [CHECKER, ...list.map(f => f.file)], { timeout: 10 * 60 * 1000, maxBuffer: 1 << 20 }, (err, stdout) => {
          let result;
          try { result = JSON.parse(stdout).map((r, i) => ({ ...r, file: undefined, name: list[i].name })); }
          catch { result = { error: err ? err.message : 'no answer' }; }
          task.end(Array.isArray(result) && result.every(r => r.ok !== false && !r.error) ? 'ok' : 'failed');
          resolve(result);
        });
      }).finally(() => { _checking = null; });
    }
    _checking.then(r => (Array.isArray(r) ? json(200, { results: r }) : json(500, r)));
    return true;
  }
  return false;
}

module.exports = { handle };
