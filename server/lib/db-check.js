'use strict';
/**
 * Checks SQLite databases without changing them: `node db-check.js file...`.
 * Runs in its own process, so that the server keeps answering meanwhile.
 * Prints one JSON line: [{ file, ok, detail, ms }].
 */
const Database = require('better-sqlite3');

const out = process.argv.slice(2).map(file => {
  const t = Date.now();
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const rows = db.pragma('quick_check(20)', { simple: false }).map(r => Object.values(r)[0]);
      return { file, ok: rows.length === 1 && rows[0] === 'ok', detail: rows.join('\n').slice(0, 2000), ms: Date.now() - t };
    } finally { db.close(); }
  } catch (e) {
    return { file, ok: false, detail: e.message, ms: Date.now() - t };
  }
});
process.stdout.write(JSON.stringify(out) + '\n');
