'use strict';
/**
 * Authentication — single-user cookie sessions, opt-in.
 *
 * Three modes (set via AUTH_MODE in birdnet.conf):
 *
 *   off          (default) — LAN-trust, no auth, BIRDASH_API_TOKEN still
 *                works for write endpoints (back-compat).
 *
 *   protected    — every API call requires a valid session cookie OR
 *                Bearer token. Static files (login page assets) stay
 *                public; the front-end redirects to /login.html on 401.
 *
 *   public-read  — GET endpoints are public except a small sensitive
 *                allowlist (settings, logs). All POST/DELETE require auth.
 *                This is the "show your station to friends" mode.
 *
 * Why HMAC-signed cookies instead of a sessions table:
 *   - one user, no multi-device session management to do
 *   - no DB migration, no cleanup cron
 *   - revocation is simple — rotate AUTH_SECRET and every cookie dies
 *
 * Cookie format: base64url(JSON({user, exp})) "." base64url(HMAC-SHA256)
 *
 * The gate must be SYNCHRONOUS — putting an `await` between request
 * arrival and route dispatch loses POST body chunks (the top-level
 * body-size listener consumes them before the route handler attaches
 * its own data listener). So we maintain an in-memory cache of the
 * auth config that's refreshed on startup and after every settings POST.
 */

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const stationNames = require('./station-names');

const COOKIE_NAME = 'birdash_session';
const DEFAULT_SESSION_HOURS = 168; // 7 days

// In-memory rate limiter for /api/auth/login (5 attempts / 60s / IP)
const _loginAttempts = new Map();
const LOGIN_WINDOW_MS = 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;

let _writeBirdnetConf = null;
let _parseBirdnetConf = null;

// ── Sensitive GET endpoints that stay gated even in public-read mode ──
// Anything that exposes credentials, tokens, system internals or the
// in-app terminal goes here. Audio playback, photos, detection lists,
// timeline, weather etc. stay public — that's the whole point.
// /api/settings is not listed: every page reads it, so its route answers
// visitors with a short public subset instead (see lib/secrets.js).
const SENSITIVE_GET = new Set([
  '/api/apprise',
  '/api/notifications/history',
  '/api/logs',
  '/api/system/logs-export',
  '/api/backup',
  '/api/backup-config',
  '/api/backup-schedule',
  '/api/backup-sizes',
  '/api/backup-progress',
  '/api/backup-history',
  '/api/backup-status',
  '/api/backup-health',
  '/api/backup-copies',
  '/api/audio/devices',
  '/api/security/https',
  '/api/security/certificate',
  '/api/network-info',
  '/api/update-log',
]);

// Auth endpoints that bypass the gate (login is allowed for unauthenticated
// users; status returns the public state).
const ALWAYS_PUBLIC = new Set([
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/status',
  '/api/auth/set-password', // gated explicitly inside the route handler
  '/api/auth/terminal',     // answers Caddy's forward_auth, checks the session itself
  '/api/auth/audio',        // the same, before each recording
  // Asked by Caddy before it makes a certificate, and by update.sh and
  // rollback.sh to know that the site is back: none of them can sign in.
  // A visitor who is not signed in learns that the station answers, no more.
  '/api/health',
]);

// ── Cached config (refreshed on startup + after settings writes) ──────────
let _cachedConfig = { mode: 'off', username: '', passwordHash: '', secret: '', sessionHours: DEFAULT_SESSION_HOURS };
let _cachedReady = false;

async function refreshConfig() {
  try {
    const conf = await _parseBirdnetConf();
    _cachedConfig = {
      mode:         conf.AUTH_MODE || 'off',
      username:     conf.AUTH_USERNAME || '',
      passwordHash: conf.AUTH_PASSWORD_HASH || '',
      secret:       conf.AUTH_SECRET || '',
      stationNames: conf.STATION_NAMES || '',
      sessionHours: parseInt(conf.AUTH_SESSION_HOURS || String(DEFAULT_SESSION_HOURS), 10) || DEFAULT_SESSION_HOURS,
    };
    _cachedReady = true;
  } catch (e) {
    console.warn('[auth] refreshConfig:', e.message);
  }
}

function getConfig() { return { ..._cachedConfig }; }

/** Returns the secret, generating + persisting one on first use. */
async function ensureSecret() {
  if (_cachedConfig.secret && /^[a-f0-9]{32,128}$/.test(_cachedConfig.secret)) return _cachedConfig.secret;
  const fresh = crypto.randomBytes(32).toString('hex');
  try {
    await _writeBirdnetConf({ AUTH_SECRET: fresh });
    _cachedConfig.secret = fresh;
  } catch (e) { console.warn('[auth] Could not persist AUTH_SECRET:', e.message); }
  return fresh;
}

/** A new secret: every session open anywhere ends. */
async function endSessions() {
  const fresh = crypto.randomBytes(32).toString('hex');
  await _writeBirdnetConf({ AUTH_SECRET: fresh });
  _cachedConfig.secret = fresh;
}

async function init({ parseBirdnetConf, writeBirdnetConf }) {
  _parseBirdnetConf = parseBirdnetConf;
  _writeBirdnetConf = writeBirdnetConf;
  await refreshConfig();
  // Generate a secret eagerly so the first login doesn't have to write
  // birdnet.conf under load.
  if (!_cachedConfig.secret) await ensureSecret();
}

// ── Password hashing ──────────────────────────────────────────────────────

async function hashPassword(plain) {
  if (typeof plain !== 'string' || plain.length < 8) {
    throw new Error('Password must be at least 8 characters');
  }
  if (plain.length > 200) throw new Error('Password too long');
  return bcrypt.hash(plain, 10);
}

async function verifyPassword(plain, hash) {
  if (!plain || !hash) return false;
  try { return await bcrypt.compare(plain, hash); }
  catch { return false; }
}

// ── Cookie session signing ────────────────────────────────────────────────

function _b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function _b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return Buffer.from(str, 'base64').toString();
}

function signSessionSync(user) {
  if (!_cachedConfig.secret) throw new Error('AUTH_SECRET not initialised — call init() first');
  const payload = JSON.stringify({
    user,
    exp: Date.now() + _cachedConfig.sessionHours * 3600 * 1000,
  });
  const data = _b64urlEncode(payload);
  const sig = _b64urlEncode(
    crypto.createHmac('sha256', _cachedConfig.secret).update(data).digest()
  );
  return `${data}.${sig}`;
}

function verifySessionSync(cookieValue) {
  if (!cookieValue || typeof cookieValue !== 'string') return null;
  if (!_cachedConfig.secret) return null;
  const dot = cookieValue.indexOf('.');
  if (dot < 1) return null;
  const data = cookieValue.slice(0, dot);
  const sig  = cookieValue.slice(dot + 1);
  const expected = _b64urlEncode(
    crypto.createHmac('sha256', _cachedConfig.secret).update(data).digest()
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try { payload = JSON.parse(_b64urlDecode(data)); } catch { return null; }
  if (!payload || typeof payload !== 'object') return null;
  if (!payload.user || !payload.exp) return null;
  if (Date.now() > payload.exp) return null;
  return payload;
}

// ── Cookie parsing & header construction ─────────────────────────────────

/** The session cookie as the browser sent it, or ''. The others are not read. */
function sessionCookie(req) {
  const part = String(req.headers.cookie || '').split(';').map(p => p.trim()).find(p => p.startsWith(COOKIE_NAME + '='));
  // What cannot be decoded is no session: it must not stop the server.
  try { return part ? decodeURIComponent(part.slice(COOKIE_NAME.length + 1)) : ''; } catch { return ''; }
}

/** Over HTTPS, the cookie never travels in clear afterwards. */
const _secure = req => (req && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '');

function buildSessionCookie(user, req) {
  const value = signSessionSync(user);
  const maxAge = _cachedConfig.sessionHours * 3600;
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${_secure(req)}`;
}

function buildLogoutCookie() {
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}

// ── Login attempt rate limiter ────────────────────────────────────────────

function _clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
         req.socket.remoteAddress || 'unknown';
}

function checkLoginRate(req) {
  const ip = _clientIp(req);
  const now = Date.now();
  const bucket = _loginAttempts.get(ip) || { count: 0, ts: now };
  if (now - bucket.ts > LOGIN_WINDOW_MS) { bucket.count = 0; bucket.ts = now; }
  bucket.count += 1;
  _loginAttempts.set(ip, bucket);
  if (_loginAttempts.size > 5000) {
    for (const [k, b] of _loginAttempts) {
      if (now - b.ts > LOGIN_WINDOW_MS * 5) _loginAttempts.delete(k);
    }
  }
  return bucket.count <= LOGIN_MAX_ATTEMPTS;
}

function resetLoginRate(req) {
  _loginAttempts.delete(_clientIp(req));
}

// ── Synchronous request gate ──────────────────────────────────────────────
// Called from server.js BEFORE route delegation. Attaches req.user when a
// valid session is present. Returns true if the request should proceed,
// false if it has been answered with 401.

// The server asks itself for a few things (the photo of a notification): this
// word, drawn at each start and never written anywhere, tells its own requests.
const INTERNAL = crypto.randomBytes(32).toString('hex');
const internalHeaders = () => ({ 'x-birdash-internal': INTERNAL });
const _isInternal = req => {
  const v = String(req.headers['x-birdash-internal'] || '');
  return v.length === INTERNAL.length && crypto.timingSafeEqual(Buffer.from(v), Buffer.from(INTERNAL));
};

/** The mode that applies: without credentials nobody could sign in, so 'off'. */
const effectiveMode = () => (_cachedConfig.username && _cachedConfig.passwordHash ? _cachedConfig.mode : 'off');
/** May this request read what the station has recorded? */
const mayRead = req => effectiveMode() !== 'protected' || !!req.user;

/** Who acts, for the histories: the name of the session, nothing where the station asks for no sign-in. */
const whoIs = req => (req.user === '__bearer__' ? 'token' : req.user && req.user !== '__internal__' ? String(req.user).slice(0, 80) : '');
/** May this request read the name of an account? Not a visitor of a station open for reading. */
const mayName = req => effectiveMode() === 'off' || !!req.user;

function gate(req, res, pathname) {
  // Always read, so req.user is available downstream
  const raw = sessionCookie(req);
  if (raw) {
    const session = verifySessionSync(raw);
    if (session) req.user = session.user;
  }
  if (!req.user && _isInternal(req)) req.user = '__internal__';
  // Bearer token (BIRDASH_API_TOKEN) — kept for cron / scripted automation
  // even when AUTH_MODE is on. Treated as a privileged "machine user".
  if (!req.user) {
    const apiToken = process.env.BIRDASH_API_TOKEN || '';
    const auth = req.headers['authorization'] || '';
    const expected = `Bearer ${apiToken}`;
    // Constant-time compare to avoid a remote timing oracle on the privileged
    // token. Length pre-check first (timingSafeEqual throws on length mismatch).
    if (apiToken && auth.length === expected.length
        && crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
      req.user = '__bearer__';
    }
  }

  // Fail-safe: if auth is enabled but no credentials are configured,
  // treat it as 'off' so the owner doesn't get locked out of their own
  // station. Without this, picking 'protected' before setting a password
  // is an instant permanent lockout (you can't reach the settings page
  // to fix it). Logged once per request to make the misconfig visible.
  let mode = _cachedConfig.mode;
  if (mode !== 'off' && (!_cachedConfig.username || !_cachedConfig.passwordHash)) {
    if (!gate._warnedNoCreds) {
      console.warn(`[auth] AUTH_MODE=${mode} but no credentials set — treating as 'off' until you configure them in Settings → Station → Security`);
      gate._warnedNoCreds = true;
    }
    mode = 'off';
  } else if (gate._warnedNoCreds && _cachedConfig.username && _cachedConfig.passwordHash) {
    gate._warnedNoCreds = false;  // re-arm warning if creds are removed later
  }

  if (mode === 'off') {
    // No session to tell a page of the station from that of a site whose name was
    // made to lead here (station-names.js).
    if (req.user || stationNames.known(req.headers.host, _cachedConfig.stationNames)) return true;
    res.writeHead(403, { 'Content-Type': 'application/json', 'X-Birdash-Unknown-Name': '1' });
    res.end(JSON.stringify({ error: 'The station does not answer to this name', code: 'UNKNOWN_NAME' }));
    return false;
  }
  if (ALWAYS_PUBLIC.has(pathname)) return true;
  if (!pathname.startsWith('/api/')) return true;

  const isWrite = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
  const isSensitiveGet = !isWrite && SENSITIVE_GET.has(pathname);
  // /api/query is a read sent as POST (validateQuery only lets SELECTs through).
  const isRead = !isWrite || (req.method === 'POST' && pathname === '/api/query');

  if (mode === 'public-read' && isRead && !isSensitiveGet) return true;
  if (req.user) return true;

  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    error: 'unauthenticated',
    code: 'AUTH_REQUIRED',
    mode,
  }));
  return false;
}

/**
 * True when a browser sent this write from another site. Such a request needs
 * no CORS permission when it looks like a plain form, so without this check any
 * page open on the network could change the station's settings.
 * Scripts (curl, cron) send neither header and are unaffected.
 */
function isCrossSiteWrite(req, allowedOrigin) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || allowedOrigin) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return req.headers['sec-fetch-site'] === 'cross-site';
  let host;
  try { host = new URL(origin).host; } catch { return true; } // includes "null"
  const own = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',')]
    .filter(Boolean).map(h => h.trim().toLowerCase().replace(/:(80|443)$/, ''));
  return !own.includes(host.toLowerCase());
}

module.exports = {
  init,
  isCrossSiteWrite,
  refreshConfig,
  getConfig,
  ensureSecret,
  endSessions,
  internalHeaders,
  effectiveMode,
  whoIs, mayName,
  mayRead,
  hashPassword,
  verifyPassword,
  buildSessionCookie,
  buildLogoutCookie,
  checkLoginRate,
  resetLoginRate,
  gate,
  COOKIE_NAME,
};
