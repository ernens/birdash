'use strict';
/**
 * How much room a backup takes, for the backup page.
 *
 * Counting the recordings means walking hundreds of thousands of files (14 s
 * for 900,000 on a Pi 5). It is done in a separate, low-priority process, at
 * most once a day and only when someone looks at the page.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { STATE_DIR } = require('./config');
const { run } = require('./targets');

const FILE = path.join(STATE_DIR, 'backup-sizes.json');
const FREE_FILE = path.join(STATE_DIR, 'backup-free.json');
const MAX_AGE_MS = 24 * 3600 * 1000;
const RETRY_MS = 10 * 60 * 1000;
let _scan = null, _failedAt = 0;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function writeJson(f, data) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, f);
}

// The same files as the copy takes: see the exclusions in engine.js.
const COUNT = `nice -n 19 find "$1" \\( -name StreamData -o -path '*/Places/*/cards' \\) -prune -o -type f ! -name '*.tmp' ! -name '*.part' -printf '%s %T@ %f\\n' |
  awk -v since="$2" '{ k = ($0 ~ /\\.png$/) ? "images" : "audio"; n[k]++; b[k] += $1; if ($2 >= since) r[k] += $1 }
    END { for (k in n) printf "%s %d %.0f %.0f\\n", k, n[k], b[k], r[k] }'`;

/** { at, audio: { files, bytes, recent }, images: {…} }. `recent`: last 30 days. */
async function scan(dir = path.join(os.homedir(), 'BirdSongs')) {
  const none = { files: 0, bytes: 0, recent: 0 };
  const res = { at: new Date().toISOString(), audio: { ...none }, images: { ...none } };
  if (!fs.existsSync(dir)) return res;
  const since = Math.floor(Date.now() / 1000) - 30 * 86400;
  // LC_ALL=C: elsewhere awk may print decimals with a comma.
  const r = await run('sh', ['-c', COUNT, 'sh', fs.realpathSync(dir) + '/', String(since)], { env: { ...process.env, LC_ALL: 'C' }, timeout: 15 * 60000 });
  if (r.code !== 0 || r.killed) throw new Error(r.err || 'count interrupted');
  for (const line of r.out.trim().split('\n').filter(Boolean)) {
    const [k, files, bytes, recent] = line.split(' ');
    res[k] = { files: +files, bytes: +bytes, recent: +recent };
  }
  return res;
}

function refresh() {
  if (_scan || Date.now() - _failedAt < RETRY_MS) return;
  _scan = scan().then(s => writeJson(FILE, s))
    .catch(e => { _failedAt = Date.now(); console.warn('[backup] sizes:', e.message); })
    .finally(() => { _scan = null; });
}

/** After a large clean-up: count again now, not tomorrow. */
function recount() { _failedAt = 0; refresh(); }

/** Room left at a destination, as last seen by a test or a backup. */
function rememberFree(label, free) {
  if (!label || !Number.isFinite(free)) return;
  try { writeJson(FREE_FILE, { label, free, at: new Date().toISOString() }); } catch (e) { console.warn('[backup] free space:', e.message); }
}

/**
 * @param {object[]} history backups, oldest first
 * @param {string} label destination in use
 * @param {number} dbBytes size of the live databases, to estimate before the first backup
 */
function summary(history, label, dbBytes) {
  const here = media();
  const past = [...history].reverse().filter(h => Array.isArray(h.steps));
  const lastSize = id => { for (const h of past) { const s = h.steps.find(x => x.id === id && x.ok && x.bytes); if (s) return s.bytes; } return 0; };
  const copy = (id, guess) => { const b = lastSize(id); return { bytes: b || guess, estimated: !b }; };
  const free = readJson(FREE_FILE);
  return {
    scanning: here.scanning,
    at: here.at,
    // A detection database shrinks to about a ninth once compressed.
    db: copy('db', Math.round(dbBytes / 8)),
    config: copy('config', 500000),
    audio: here.audio,
    images: here.images,
    free: free && free.label === label ? free.free : null,
    // Already there: the next copy only adds the new files.
    sent: ['audio', 'images'].filter(id => past.some(h => h.label === label && h.steps.some(x => x.id === id && x.ok && !x.paused))),
  };
}

/** Sounds and spectrograms on this station; counted again once a day. */
function media() {
  const m = readJson(FILE);
  if (!m || Date.now() - new Date(m.at) > MAX_AGE_MS) refresh();
  return { scanning: !!_scan, at: m && m.at, audio: m && m.audio, images: m && m.images };
}

module.exports = { summary, media, scan, recount, rememberFree };
