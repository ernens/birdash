'use strict';
/**
 * Backup settings: defaults, validation, reading older files, and encrypted
 * credentials.
 *
 * Credentials are stored with AES-256-GCM. The key is generated on the station
 * and lives outside the project folder, readable by the station's user only, so
 * neither config/backup.json nor a backup of it is enough to read a password.
 * It does not protect against someone who already controls the station's
 * account: an unattended backup has to be able to decrypt.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '..', '..', '..');
const CONFIG_PATH  = process.env.BIRDASH_BACKUP_CONFIG || path.join(PROJECT_ROOT, 'config', 'backup.json');
const STATUS_PATH  = path.join(path.dirname(CONFIG_PATH), 'backup-status.json');
const HISTORY_PATH = path.join(path.dirname(CONFIG_PATH), 'backup-history.json');
const STATE_DIR    = process.env.BIRDASH_STATE_DIR || path.join(os.homedir(), '.local', 'share', 'birdash');

const CONTENT = ['db', 'config', 'audio', 'images'];
const SCHEDULES = ['manual', 'daily', 'weekly'];

// secret: never sent to the browser. bind: if one of these changes, the stored
// secret must be typed again, or it could be sent to a server of someone else's.
const DESTS = {
  __proto__: null,   // so that only these names are destinations
  local:  { fields: { path: '' }, required: ['path'] },
  smb:    { fields: { host: '', share: '', user: '', pass: '', remotePath: 'birdash-backup' }, required: ['host', 'share', 'user', 'pass'], secret: 'pass', bind: ['host', 'user'] },
  nfs:    { fields: { host: '', exportPath: '', remotePath: 'birdash-backup' }, required: ['host', 'exportPath'] },
  sftp:   { fields: { host: '', port: 22, user: '', pass: '', remotePath: 'birdash-backup' }, required: ['host', 'user'], secret: 'pass', bind: ['host', 'port', 'user'] },
  webdav: { fields: { url: '', user: '', pass: '', remotePath: 'birdash-backup' }, required: ['url', 'user', 'pass'], secret: 'pass', bind: ['url', 'user'] },
  s3:     { fields: { endpoint: '', bucket: '', region: 'eu-west-1', accessKey: '', secretKey: '', remotePath: 'birdash-backup' }, required: ['bucket', 'accessKey', 'secretKey'], secret: 'secretKey', bind: ['endpoint', 'accessKey'] },
  gdrive: { fields: { folderId: '' }, required: [] },
};

/** An error the interface can translate: t('bkp_err_' + code). */
class BackupError extends Error {
  constructor(code, detail = '', extra = {}) {
    super(detail || code);
    this.code = code;
    this.detail = detail;
    Object.assign(this, extra);
  }
}

function defaults() {
  const c = { version: 2, destination: 'local', content: ['db', 'config'], schedule: 'manual', scheduleTime: '02:00', weekday: 0, keep: 7, monthly: true, audioUntil: '06:00' };
  for (const [k, d] of Object.entries(DESTS)) c[k] = { ...d.fields };
  return c;
}

// ── Encryption ──────────────────────────────────────────────────────────────
const PREFIX = 'enc:v1:';
let _key = null;

function key() {
  if (_key) return _key;
  const file = path.join(STATE_DIR, 'backup.key');
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  try {
    // 'wx': never replaces an existing key, even if two processes start together.
    fs.writeFileSync(file, crypto.randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
  if (k.length !== 32) throw new BackupError('key_unreadable', file);
  return (_key = k);
}

const isEncrypted = v => typeof v === 'string' && v.startsWith(PREFIX);

/** `where` (e.g. "smb.pass") is authenticated: a value cannot be moved to another field. */
function encrypt(plain, where) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  c.setAAD(Buffer.from(where));
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}

function decrypt(stored, where) {
  if (!isEncrypted(stored)) return stored || '';
  try {
    const b = Buffer.from(stored.slice(PREFIX.length), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
    d.setAAD(Buffer.from(where));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { throw new BackupError('secret_unreadable'); }
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** Any stored file (older formats included) → the current shape. Unknown keys are dropped. */
function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const c = defaults();
  if (DESTS[r.destination]) c.destination = r.destination;
  if (Array.isArray(r.content)) {
    // "all" is the older way to say everything; "projects" never was an option of the page.
    const content = r.content.includes('all') ? [...CONTENT]
      // Older versions had no separate choice for spectrogram images.
      : CONTENT.filter(x => r.content.includes(x) || (x === 'images' && r.version !== 2 && r.content.includes('audio')));
    if (content.length) c.content = content;
  }
  if (SCHEDULES.includes(r.schedule)) c.schedule = r.schedule;
  if (isTime(r.scheduleTime)) c.scheduleTime = r.scheduleTime;
  if (isTime(r.audioUntil ?? r.windowEnd)) c.audioUntil = r.audioUntil ?? r.windowEnd;
  else if (r.audioUntil === '') c.audioUntil = '';
  if (Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday <= 6) c.weekday = r.weekday;
  // The older "retention" had no effect. Its default, 30, was nobody's choice.
  const keep = parseInt(r.keep ?? (r.retention === 30 ? undefined : r.retention), 10);
  if (keep >= 1 && keep <= 365) c.keep = keep;
  if (typeof r.monthly === 'boolean') c.monthly = r.monthly;
  for (const [k, d] of Object.entries(DESTS)) {
    for (const [f, def] of Object.entries(d.fields)) {
      const v = r[k] && r[k][f];
      if (v === undefined || v === null) continue;
      c[k][f] = typeof def === 'number' ? (parseInt(v, 10) || def) : String(v);
    }
    if ('remotePath' in c[k] && !c[k].remotePath.replace(/\//g, '')) c[k].remotePath = d.fields.remotePath;
  }
  return c;
}

const isTime = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

function readRaw() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw new BackupError('config_unreadable', e.message); }
}
const read = () => normalize(readRaw());

/** What the browser gets: no secret, only whether one is stored. */
function forBrowser(cfg) {
  const c = structuredClone(cfg);
  for (const [k, d] of Object.entries(DESTS)) {
    if (!d.secret) continue;
    c[k].hasSecret = !!c[k][d.secret];
    c[k][d.secret] = '';
  }
  return c;
}

// ── Validation ──────────────────────────────────────────────────────────────
const bad = field => { throw new BackupError('invalid_field', field, { field }); };
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.:_-]*[A-Za-z0-9])?$/;
// Folders the station itself lives in, or that belong to the system.
const FORBIDDEN = ['/etc', '/usr', '/bin', '/sbin', '/lib', '/boot', '/proc', '/sys', '/dev', '/run', '/var', '/tmp', '/root/.ssh'];

function checkLocalPath(p) {
  if (!p.startsWith('/') || path.normalize(p).replace(/\/$/, '') !== p.replace(/\/$/, '') || p === '/') bad('path');
  const inside = (a, b) => a === b || a.startsWith(b + '/');
  const q = p.replace(/\/$/, '');
  const songs = path.join(os.homedir(), 'BirdSongs');
  if (FORBIDDEN.some(d => inside(q, d)) || inside(q, PROJECT_ROOT) || inside(q, songs) || inside(songs, q)) {
    throw new BackupError('forbidden_path', p, { field: 'path' });
  }
}

/** Checks one destination's fields. Throws BackupError. */
function checkDest(type, d) {
  const spec = DESTS[type];
  for (const f of Object.keys(spec.fields)) {
    if (typeof d[f] === 'string' && (d[f].length > 1000 || /[\x00-\x1f]/.test(d[f]))) bad(f);
  }
  for (const f of spec.required) if (!d[f]) throw new BackupError('missing_field', f, { field: f });
  if (type === 'local') checkLocalPath(d.path);
  if ('host' in spec.fields && !HOST.test(d.host)) bad('host');
  if ('remotePath' in spec.fields && d.remotePath.split('/').includes('..')) bad('remotePath');
  if (type === 'smb' && /[\\/]/.test(d.share)) bad('share');
  if (type === 'nfs' && !/^\/[^,\s]*$/.test(d.exportPath)) bad('exportPath');
  if (type === 'sftp' && !(d.port >= 1 && d.port <= 65535)) bad('port');
  for (const f of ['url', 'endpoint']) {
    if (!d[f]) continue;
    let u; try { u = new URL(d[f]); } catch { bad(f); }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) bad(f);
  }
  if (type === 's3' && !/^[A-Za-z0-9][A-Za-z0-9._-]+$/.test(d.bucket)) bad('bucket');
  if (type === 'gdrive' && !/^[A-Za-z0-9_-]*$/.test(d.folderId)) bad('folderId');
}

/**
 * Form + stored settings → one destination with its secret in clear.
 * An empty secret means "keep the stored one", unless the server or the user
 * changed.
 */
function resolveDest(type, form, stored) {
  const spec = DESTS[type];
  const d = normalize({ [type]: form })[type];
  if (!spec.secret) return d;
  const f = spec.secret;
  if (!d[f] && stored[type][f]) {
    const moved = spec.bind.some(b => String(stored[type][b]) !== String(d[b]));
    if (moved) throw new BackupError('retype_secret', f, { field: f });
    d[f] = decrypt(stored[type][f], `${type}.${f}`);
  }
  return d;
}

/** The destination in use, ready to connect. */
function openDest(cfg) {
  const type = cfg.destination, d = resolveDest(type, forBrowser(cfg)[type], cfg);
  checkDest(type, d);
  return d;
}

/** Settings sent by the page → the document to store. Throws BackupError. */
function applyForm(form, stored) {
  if (!form || typeof form !== 'object' || Array.isArray(form)) bad('body');
  if (form.destination !== undefined && !DESTS[form.destination]) bad('destination');
  if (form.content !== undefined && (!Array.isArray(form.content) || !form.content.length || !form.content.every(c => CONTENT.includes(c)))) bad('content');
  if (form.schedule !== undefined && !SCHEDULES.includes(form.schedule)) bad('schedule');
  if (form.scheduleTime !== undefined && !isTime(form.scheduleTime)) bad('scheduleTime');
  if (form.audioUntil && !isTime(form.audioUntil)) bad('audioUntil');
  if (form.keep !== undefined && !(Number.isInteger(form.keep) && form.keep >= 1 && form.keep <= 365)) bad('keep');
  if (form.monthly !== undefined && typeof form.monthly !== 'boolean') bad('monthly');
  const next = normalize({ ...stored, ...form, version: 2 });
  for (const [k, spec] of Object.entries(DESTS)) {
    const isChosen = k === next.destination;
    let d;
    try { d = resolveDest(k, form[k] || forBrowser(stored)[k], stored); }
    catch (e) {
      if (isChosen) throw e;
      d = normalize({ [k]: stored[k] })[k];   // an unused destination never blocks saving
      next[k] = d; continue;
    }
    if (isChosen) checkDest(k, d);
    if (spec.secret) d[spec.secret] = encrypt(d[spec.secret], `${k}.${spec.secret}`);
    next[k] = d;
  }
  return next;
}

/** Encrypts credentials an older version left in clear. Returns null if none. */
function encryptLegacy(raw) {
  let changed = false;
  const next = structuredClone(raw);
  for (const [k, d] of Object.entries(DESTS)) {
    const v = d.secret && next[k] && next[k][d.secret];
    if (!v || isEncrypted(v)) continue;
    next[k][d.secret] = encrypt(String(v), `${k}.${d.secret}`);
    changed = true;
  }
  return changed ? next : null;
}

module.exports = {
  CONFIG_PATH, STATUS_PATH, HISTORY_PATH, STATE_DIR, PROJECT_ROOT, CONTENT, DESTS, BackupError,
  defaults, normalize, read, readRaw, forBrowser, checkDest, resolveDest, openDest, applyForm, encryptLegacy,
  encrypt, decrypt, isEncrypted,
};
