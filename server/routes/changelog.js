'use strict';
/**
 * Changelog route — feeds the window behind the version number in the header.
 *
 *   GET /api/changelog                 → { current, versions: [{version, date, summary}] }
 *   GET /api/changelog?version=1.56.0  → { version, date, html }
 *
 * Reads the CHANGELOG.md that ships with the code, so it works offline and
 * always matches what is installed.
 */
const path = require('path');
const fsp = require('fs').promises;
const { parse } = require('../lib/changelog');
const { render } = require('../lib/markdown');

const ROOT = path.join(__dirname, '..', '..');
const FILE = path.join(ROOT, 'CHANGELOG.md');
let _cache = { mtime: 0, entries: [] };

async function entries() {
  const { mtimeMs } = await fsp.stat(FILE);
  if (mtimeMs !== _cache.mtime) _cache = { mtime: mtimeMs, entries: parse(await fsp.readFile(FILE, 'utf8')) };
  return _cache.entries;
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || pathname !== '/api/changelog') return false;
  (async () => {
    try {
      const list = await entries();
      const wanted = new URL(req.url, 'http://localhost').searchParams.get('version');
      if (wanted) {
        const e = list.find(x => x.version === wanted);
        res.writeHead(e ? 200 : 404, ctx.JSON_CT);
        res.end(JSON.stringify(e ? { version: e.version, date: e.date, html: render(e.body) } : { error: 'unknown version' }));
        return;
      }
      const current = JSON.parse(await fsp.readFile(path.join(ROOT, 'package.json'), 'utf8')).version;
      res.writeHead(200, ctx.JSON_CT);
      res.end(JSON.stringify({ current, versions: list.map(({ version, date, summary }) => ({ version, date, summary })) }));
    } catch (e) {
      console.error('[changelog]', e.message);
      res.writeHead(500, ctx.JSON_CT);
      res.end(JSON.stringify({ error: 'changelog unavailable' }));
    }
  })();
  return true;
}

module.exports = { handle };
