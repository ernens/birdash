'use strict';
/**
 * Where a backup goes. Two kinds behind the same methods:
 *
 *   PathTarget    a folder: USB disk, existing mount, or an NFS share that is
 *                 mounted for the duration of the backup
 *   RcloneTarget  everything else (SMB, SFTP, WebDAV, S3, Google Drive)
 *
 * The connection test and the backup use the same code, so a test that passes
 * means the backup can write there. Passwords reach rclone through its
 * environment, never through the command line, which any user could read.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const net = require('net');
const os = require('os');
const path = require('path');
const { privateTmp } = require('../private-tmp');
const { pipeline } = require('stream/promises');
const { BackupError, STATE_DIR } = require('./config');

const KNOWN_HOSTS = path.join(STATE_DIR, 'backup_known_hosts');
const children = new Set();

/** Runs a command. Resolves { code, out, err, killed }; only a missing tool rejects. */
function run(cmd, args, { env, input, timeout, onOut, onErr, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(p);
    let out = '', err = '', killed = false;
    const tail = s => s.length > 200000 ? s.slice(-100000) : s;
    p.stdout.on('data', d => onOut ? onOut(String(d)) : (out = tail(out + d)));
    p.stderr.on('data', d => { if (onErr) onErr(String(d)); err = tail(err + d); });
    const stop = () => { killed = true; p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 5000).unref(); };
    const timer = timeout && setTimeout(stop, timeout);
    if (signal) { if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true }); }
    p.on('error', e => { children.delete(p); clearTimeout(timer); reject(e.code === 'ENOENT' ? new BackupError('tool_missing', cmd) : e); });
    p.on('close', code => { children.delete(p); clearTimeout(timer); resolve({ code, out, err, killed }); });
    p.stdin.on('error', () => {});
    p.stdin.end(input || '');
  });
}
const killChildren = () => { for (const p of children) p.kill('SIGTERM'); };

/** Tool or system message → a code the interface can translate. */
function classify(text, fallback = 'unknown') {
  const t = String(text);
  const rules = [
    ['no_space', /no space left|ENOSPC|disk quota|quota exceeded|STATUS_DISK_FULL|disk is full|insufficient storage|\b507\b/i],
    ['host_key_changed', /knownhosts: key mismatch/i],
    ['auth', /logon is invalid|unable to authenticate|401 Unauthorized|InvalidAccessKeyId|SignatureDoesNotMatch|LOGON_FAILURE|account.*(locked|disabled)|invalid_grant|password.*expired/i],
    ['share_not_found', /Network Name Not Found|share name cannot be found|NoSuchBucket|No such export|mounting .* failed, reason given by server: No such file/i],
    ['no_permission', /permission denied|EACCES|EPERM|access.denied|access is denied|403 Forbidden|AccessDenied|read-only file system|EROFS|not permitted|write.protect/i],
    ['host_not_found', /ENOTFOUND|EAI_AGAIN|no such host|could not resolve|Name or service not known/i],
    ['refused', /ECONNREFUSED|connection refused/i],
    ['host_unreachable', /EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|no route to host|network is unreachable|i\/o timeout|timed out|host is down|deadline exceeded/i],
    ['certificate', /x509|certificate/i],
    ['path_not_found', /ENOENT|no such file or directory|directory not found|404 Not Found/i],
  ];
  for (const [code, re] of rules) if (re.test(t)) return code;
  return fallback;
}
const asBackupError = (e, fallback) => e instanceof BackupError ? e : new BackupError(classify(`${e.code || ''} ${e.message}`, fallback), e.message);

/** Last meaningful line of a tool's output, short enough to show. */
function lastLine(s) {
  const lines = s.split(/[\r\n]+/).map(l => {
    const j = l.startsWith('{') && (() => { try { return JSON.parse(l); } catch { return null; } })();
    return (j ? (j.level === 'error' || j.level === 'critical' ? j.msg : '') : l).trim();
  }).filter(Boolean);
  return (lines.pop() || '').replace(/^\d{4}\/\d\d\/\d\d [\d:]+ /, '').slice(0, 300);
}

function tcpCheck(host, port) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port, timeout: 6000 });
    s.on('connect', () => { s.destroy(); resolve(); });
    s.on('timeout', () => { s.destroy(); reject(new BackupError('host_unreachable', `${host}:${port}`)); });
    s.on('error', e => reject(new BackupError(classify(e.code, 'host_unreachable'), `${host}:${port} ${e.code}`)));
  });
}

// ── Folder ──────────────────────────────────────────────────────────────────

function nearestExisting(p) {
  while (!fs.existsSync(p) && p !== '/') p = path.dirname(p);
  return p;
}

class PathTarget {
  constructor(base, label) { this.base = base; this.label = label; this.warnings = []; }
  reach() {}

  async open() {
    try {
      // Listing first wakes up an automounted share.
      await fsp.readdir(nearestExisting(this.base)).catch(() => {});
      const dev = fs.statSync(nearestExisting(this.base)).dev;
      const systemDisk = dev === fs.statSync('/').dev;
      // Under /mnt and /media a disk is expected. Without it the backup would
      // quietly fill the station's own card.
      if (systemDisk && /^\/(mnt|media)(\/|$)/.test(this.base)) throw new BackupError('not_mounted', this.base);
      if (dev === fs.statSync(os.homedir()).dev) this.warnings.push('same_disk');
      await fsp.mkdir(this.base, { recursive: true });
    } catch (e) { throw asBackupError(e); }
  }
  async close() {}

  async put(local, rel, onBytes) {
    const dest = path.join(this.base, rel), part = dest + '.part';
    try {
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      const src = fs.createReadStream(local, { highWaterMark: 1 << 20 });
      let n = 0;
      if (onBytes) src.on('data', d => onBytes(n += d.length));
      await pipeline(src, fs.createWriteStream(part, { mode: 0o600 }));
      const fh = await fsp.open(part, 'r+'); await fh.sync().catch(() => {}); await fh.close();
      const [a, b] = [fs.statSync(local).size, fs.statSync(part).size];
      if (a !== b) throw new BackupError('size_mismatch', `${rel}: ${b}/${a}`);
      await fsp.rename(part, dest);
    } catch (e) { await fsp.unlink(part).catch(() => {}); throw asBackupError(e); }
  }
  /** Brings a file of the destination to the station. */
  async fetch(rel, local, onBytes) {
    try {
      const src = fs.createReadStream(path.join(this.base, rel), { highWaterMark: 1 << 20 });
      let n = 0;
      if (onBytes) src.on('data', d => onBytes(n += d.length));
      await pipeline(src, fs.createWriteStream(local, { mode: 0o600 }));
    } catch (e) { throw asBackupError(e); }
  }
  async size(rel) { return fsp.stat(path.join(this.base, rel)).then(s => s.size, () => null); }
  async get(rel) { try { return await fsp.readFile(path.join(this.base, rel)); } catch (e) { throw asBackupError(e); } }
  async remove(rel) { try { await fsp.unlink(path.join(this.base, rel)); } catch (e) { throw asBackupError(e); } }
  async list(rel) {
    try { return (await fsp.readdir(path.join(this.base, rel), { withFileTypes: true })).filter(d => d.isFile()).map(d => d.name); }
    catch (e) { if (e.code === 'ENOENT') return []; throw asBackupError(e); }
  }
  async free() { const s = await fsp.statfs(this.base); return s.bavail * s.bsize; }

  /** Adds missing files; never deletes any at the destination. */
  async copyTree(src, rel, { include, exclude = [], onPercent, signal }) {
    const dest = path.join(this.base, rel);
    await fsp.mkdir(dest, { recursive: true }).catch(e => { throw asBackupError(e); });
    const filters = exclude.map(x => `--exclude=${x}`);
    if (include) filters.push('--include=*/', `--include=${include}`, '--exclude=*');
    const r = await run('rsync', ['-rt', '--size-only', '--omit-dir-times', '--prune-empty-dirs', '--partial-dir=.birdash-partial',
      '--no-inc-recursive', '--timeout=600', '--info=progress2', ...filters, src + '/', dest + '/'], {
      signal,
      onOut: s => { const m = [...s.matchAll(/(\d+)%/g)].pop(); if (m && onPercent) onPercent(+m[1]); },
    });
    if (r.killed) return 'interrupted';
    // 24: recordings deleted by the station while copying. Nothing is wrong.
    if (r.code !== 0 && r.code !== 24) {
      const line = r.err.split('\n').find(l => /^rsync: /.test(l)) || lastLine(r.err);
      throw new BackupError(classify(line), line.slice(0, 300));
    }
    return 'done';
  }
}

class NfsTarget extends PathTarget {
  constructor(d) {
    super('', `nfs://${d.host}${d.exportPath}/${d.remotePath.replace(/^\/+/, '')}`);
    this.d = d;
  }
  async reach() {
    try { await tcpCheck(this.d.host, 2049); }
    catch (e) { throw e.code === 'refused' ? new BackupError('nfs_refused', e.detail) : e; }
  }
  async open() {
    const { d } = this;
    // Its own mount point: an older version trusted whatever happened to be
    // mounted on /mnt/backup, even another server.
    this.mount = `/mnt/birdash-nfs-${process.pid}`;
    let r = await run('sudo', ['-n', 'mkdir', '-p', this.mount], { timeout: 10000 });
    if (r.code !== 0) throw new BackupError('sudo_needed', lastLine(r.err));
    r = await run('sudo', ['-n', 'mount', '-t', 'nfs', '-o', 'soft,timeo=100,retrans=2,nosuid,nodev,noexec', `${d.host}:${d.exportPath}`, this.mount], { timeout: 40000 });
    if (r.code !== 0) {
      const line = lastLine(r.err);
      await this.close();
      if (/bad option|helper program/i.test(r.err)) throw new BackupError('tool_missing', 'nfs-common');
      throw new BackupError(r.killed ? 'host_unreachable' : classify(r.err, 'mount_failed'), line);
    }
    this.mounted = true;
    this.base = path.join(this.mount, d.remotePath);
    try { await fsp.mkdir(this.base, { recursive: true }); } catch (e) { const err = asBackupError(e); await this.close(); throw err; }
  }
  async close() {
    if (this.mounted) await run('sudo', ['-n', 'umount', '-l', this.mount], { timeout: 20000 });
    this.mounted = false;
    await run('sudo', ['-n', 'rmdir', this.mount], { timeout: 10000 });
  }
}

// ── rclone ──────────────────────────────────────────────────────────────────

class RcloneTarget {
  constructor(type, d) {
    this.type = type; this.d = d; this.warnings = [];
    const clean = p => p.replace(/\/+$/, '');
    const rp = d.remotePath ? clean(d.remotePath) : '';
    const rel = rp.replace(/^\/+/, '');
    this.root = { smb: `BKP:${d.share}/${rel}`, sftp: `BKP:${rp}`, webdav: `BKP:${rel}`, s3: `BKP:${d.bucket}/${rel}`, gdrive: 'gdrive:' }[type];
    this.label = { smb: `smb://${d.host}/${d.share}/${rel}`, sftp: `sftp://${d.host}/${rel}`, webdav: `${clean(d.url || '')}/${rel}`, s3: `s3://${d.bucket}/${rel}`, gdrive: 'Google Drive' }[type];
  }

  reach() {
    const { type, d } = this;
    if (type === 'smb') return tcpCheck(d.host, 445);
    if (type === 'sftp') return tcpCheck(d.host, d.port);
    const u = type === 'webdav' ? d.url : type === 's3' ? (d.endpoint || `https://s3.${d.region}.amazonaws.com`) : 'https://www.googleapis.com';
    const { hostname, port, protocol } = new URL(u);
    // Through a web proxy the server cannot be reached directly: rclone will tell.
    if (process.env.HTTPS_PROXY || process.env.https_proxy) return undefined;
    return tcpCheck(hostname.replace(/^\[|\]$/g, ''), +port || (protocol === 'http:' ? 80 : 443));
  }

  async open() {
    const v = await run('rclone', ['version'], { timeout: 20000 });
    if (v.code !== 0) throw new BackupError('tool_missing', 'rclone');
    const { type, d } = this;
    // Nothing inherited: a stray RCLONE_* or AWS_* variable must not redirect a backup.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RCLONE_|AWS_)/.test(k)));
    const set = (k, val) => { if (val !== undefined && val !== '') env['RCLONE_CONFIG_BKP_' + k] = String(val); };
    const pass = d.pass ? (await run('rclone', ['obscure', '-'], { input: d.pass, timeout: 10000 })).out.trim() : '';
    if (type === 'smb') { set('TYPE', 'smb'); set('HOST', d.host); set('USER', d.user); set('PASS', pass); }
    if (type === 'webdav') { set('TYPE', 'webdav'); set('VENDOR', 'other'); set('URL', d.url); set('USER', d.user); set('PASS', pass); }
    if (type === 's3') {
      set('TYPE', 's3'); set('PROVIDER', d.endpoint ? 'Other' : 'AWS'); set('ENDPOINT', d.endpoint); set('REGION', d.region);
      set('ACCESS_KEY_ID', d.accessKey); set('SECRET_ACCESS_KEY', d.secretKey); set('NO_CHECK_BUCKET', 'true');
    }
    if (type === 'sftp') {
      set('TYPE', 'sftp'); set('HOST', d.host); set('PORT', d.port); set('USER', d.user); set('KNOWN_HOSTS_FILE', KNOWN_HOSTS);
      if (pass) set('PASS', pass);
      else {
        const k = ['id_ed25519', 'id_rsa'].map(f => path.join(os.homedir(), '.ssh', f)).find(f => fs.existsSync(f));
        if (!k) throw new BackupError('missing_field', 'pass', { field: 'pass' });
        set('KEY_FILE', k);
      }
      this.fingerprint = await trustHostOnFirstUse(d.host, d.port);
    }
    this.env = env;
    // Google Drive needs the sign-in rclone keeps in its own file; the others must not read it.
    this.common = type === 'gdrive' ? (d.folderId ? ['--drive-root-folder-id', d.folderId] : []) : ['--config', ''];
    this.common.push('--contimeout', '15s', '--low-level-retries', '2');
    if (type === 'gdrive') {
      const l = await run('rclone', ['listremotes'], { env, timeout: 10000 });
      if (!/^gdrive:$/m.test(l.out)) throw new BackupError('gdrive_not_configured');
    }
    await this._rc(['mkdir', this.root]).catch(e => { if (type !== 's3') throw e; });
  }
  async close() {}

  async _rc(args, opts = {}) {
    const r = await run('rclone', [...this.common, '--retries', '1', ...args], { env: this.env, timeout: 120000, ...opts });
    if (r.code !== 0) throw new BackupError(r.killed ? 'host_unreachable' : classify(r.err), lastLine(r.err));
    return r.out;
  }
  _at(rel) { return this.root + (/[:/]$/.test(this.root) || !rel ? '' : '/') + rel; }

  async put(local, rel) {
    const size = fs.statSync(local).size;
    // SMB, SFTP and WebDAV show a file while it is being written: send it under
    // a temporary name so an interrupted transfer never looks like a backup.
    const staged = ['smb', 'sftp', 'webdav'].includes(this.type);
    const to = this._at(rel) + (staged ? '.part' : '');
    await this._rc(['--ignore-times', 'copyto', local, to], { timeout: 12 * 3600 * 1000 });
    const info = JSON.parse(await this._rc(['lsjson', '--stat', to]) || 'null');
    if (!info || info.Size !== size) throw new BackupError('size_mismatch', `${rel}: ${info && info.Size}/${size}`);
    if (staged) await this._rc(['moveto', to, this._at(rel)]);
  }
  async fetch(rel, local) { await this._rc(['--ignore-times', 'copyto', this._at(rel), local], { timeout: 12 * 3600 * 1000 }); }
  async size(rel) { return this._rc(['lsjson', '--stat', this._at(rel)]).then(j => JSON.parse(j).Size, () => null); }
  async get(rel) { return Buffer.from(await this._rc(['cat', this._at(rel)])); }
  async remove(rel) { await this._rc(['deletefile', this._at(rel)]); }
  async list(rel) {
    try { return JSON.parse(await this._rc(['lsjson', '--files-only', '--no-modtime', this._at(rel)])).map(f => f.Name); }
    catch (e) { if (e.code === 'path_not_found') return []; throw e; }
  }
  async free() {
    const about = this.type === 'smb' ? `BKP:${this.d.share}` : this.root;
    const j = JSON.parse(await this._rc(['about', about, '--json'], { timeout: 20000 }));
    return Number.isFinite(j.free) ? j.free : null;
  }
  async copyTree(src, rel, { include, exclude = [], onPercent, signal }) {
    const filters = exclude.flatMap(x => ['--filter', `- ${x}`]);
    if (include) filters.push('--filter', `+ ${include}`, '--filter', '- *');
    let buf = '';
    const r = await run('rclone', [...this.common, '--retries', '3', 'copy', src, this._at(rel), '--size-only', '--transfers', '2', '--checkers', '4',
      ...filters, '--use-json-log', '--stats', '3s', '--stats-log-level', 'NOTICE'], {
      env: this.env, signal,
      onErr: s => {
        buf += s; const lines = buf.split('\n'); buf = lines.pop();
        for (const l of lines) {
          try { const { stats } = JSON.parse(l); if (stats && stats.totalBytes && onPercent) onPercent(Math.floor(stats.bytes / stats.totalBytes * 100)); } catch { /* not JSON */ }
        }
      },
    });
    if (r.killed) return 'interrupted';
    if (r.code !== 0) {
      const errors = r.err.split('\n').filter(l => /"level":"(error|critical|fatal)"/.test(l)).join('\n') || r.err;
      throw new BackupError(classify(errors), lastLine(errors));
    }
    return 'done';
  }
}

// ── SFTP server identity ────────────────────────────────────────────────────
// Accepted the first time, then compared on every connection: an unattended
// backup must not give its password to a machine that took the server's place.

const hostEntry = (host, port) => port === 22 ? host : `[${host}]:${port}`;

async function trustHostOnFirstUse(host, port) {
  const name = hostEntry(host, port);
  const show = async () => {
    const r = await run('ssh-keygen', ['-l', '-F', name, '-f', KNOWN_HOSTS], { timeout: 5000 });
    const m = r.out.match(/(SHA256:\S+).*$/m);
    return m ? m[1] : '';
  };
  if (fs.existsSync(KNOWN_HOSTS)) { const f = await show(); if (f) return f; }
  const r = await run('ssh-keyscan', ['-T', '8', '-p', String(port), host], { timeout: 20000 });
  const keys = r.out.split('\n').filter(l => l && !l.startsWith('#'));
  if (!keys.length) throw new BackupError('host_unreachable', `${host}:${port}`);
  await fsp.mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  await fsp.appendFile(KNOWN_HOSTS, keys.join('\n') + '\n', { mode: 0o600 });
  return show();
}
async function forgetHost(host, port) {
  if (fs.existsSync(KNOWN_HOSTS)) await run('ssh-keygen', ['-R', hostEntry(host, port), '-f', KNOWN_HOSTS], { timeout: 5000 });
}

function makeTarget(type, d) {
  if (type === 'local') return new PathTarget(d.path.replace(/\/$/, ''), d.path);
  if (type === 'nfs') return new NfsTarget(d);
  return new RcloneTarget(type, d);
}

/**
 * Connects, writes a small file, reads it back, deletes it.
 * Never throws: returns { ok, steps: [{ id, ok, code, detail }], free, warnings }.
 */
async function testTarget(type, d, { acceptNewKey = false } = {}) {
  const steps = [], res = { ok: false, steps, free: null, warnings: [] };
  const step = async (id, fn) => {
    try { await fn(); steps.push({ id, ok: true }); }
    catch (e0) { const e = asBackupError(e0); steps.push({ id, ok: false, code: e.code, detail: e.detail, field: e.field }); throw e; }
  };
  let t = null;
  try {
    t = makeTarget(type, d);
    res.label = t.label;
    if (type === 'sftp' && acceptNewKey) await forgetHost(d.host, d.port);
    if (type !== 'local') await step('reach', () => t.reach());
    await step('open', () => t.open());
    const name = `.birdash-test-${process.pid}-${Date.now()}`;
    const tmpDir = privateTmp(name), tmp = tmpDir.file, body = `birdash ${Math.random()}\n`;
    try {
      fs.writeFileSync(tmp, body);
      await step('write', () => t.put(tmp, name));
      await step('read', async () => { if (String(await t.get(name)) !== body) throw new BackupError('size_mismatch', name); });
      await step('remove', () => t.remove(name));
    } finally { tmpDir.cleanup(); }
    res.free = await t.free().catch(() => null);
    res.fingerprint = t.fingerprint;
    res.ok = true;
  } catch { /* recorded in steps */ } finally {
    if (t) { res.warnings = t.warnings; await t.close().catch(() => {}); }
  }
  return res;
}

module.exports = { makeTarget, testTarget, classify, asBackupError, run, killChildren, KNOWN_HOSTS };
