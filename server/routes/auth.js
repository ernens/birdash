'use strict';
/**
 * Auth routes — login / logout / status.
 *
 * Cookie sessions are HMAC-signed (see lib/auth.js). We never store
 * passwords in plaintext anywhere; bcrypt hashes live in birdnet.conf
 * under AUTH_PASSWORD_HASH.
 */

const _auth = require('../lib/auth');
const safeConfig = require('../lib/safe-config');

function _readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 8192) { req.destroy(); reject(new Error('body too large')); } });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const _TERMINAL_TEXT = {
  fr: ['Terminal protégé', 'Le terminal donne un accès complet au Raspberry Pi. Connectez-vous pour l’ouvrir.', 'Se connecter',
    'Définissez d’abord un identifiant et un mot de passe, puis connectez-vous.', 'Ouvrir Réglages → Station'],
  en: ['Terminal locked', 'The terminal gives full access to the Raspberry Pi. Sign in to open it.', 'Sign in',
    'Set a username and password first, then sign in.', 'Open Settings → Station'],
  de: ['Terminal gesperrt', 'Das Terminal gibt vollen Zugriff auf den Raspberry Pi. Melden Sie sich an, um es zu öffnen.', 'Anmelden',
    'Legen Sie zuerst Benutzername und Passwort fest und melden Sie sich dann an.', 'Einstellungen → Station öffnen'],
  nl: ['Terminal vergrendeld', 'De terminal geeft volledige toegang tot de Raspberry Pi. Meld u aan om hem te openen.', 'Aanmelden',
    'Stel eerst een gebruikersnaam en wachtwoord in en meld u daarna aan.', 'Instellingen → Station openen'],
};

function _terminalPage(req, configured) {
  const lang = String(req.headers['accept-language'] || '').slice(0, 2).toLowerCase();
  const [title, locked, signIn, noPassword, openSettings] = _TERMINAL_TEXT[lang] || _TERMINAL_TEXT.en;
  const login = '/birds/login.html?redirect=' + encodeURIComponent('/birds/settings.html#terminal');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:1rem;padding:1rem;text-align:center;background:#0c1418;color:#dfe9ec;font:16px/1.5 system-ui,sans-serif">
<h1 style="font-size:1.2rem;margin:0">${title}</h1><p style="margin:0;max-width:32rem">${configured ? locked : noPassword}</p>
<a target="_top" href="${configured ? login : '/birds/settings.html#station'}" style="color:#34d399">${configured ? signIn : openSettings}</a>
</body></html>`;
}

function handle(req, res, pathname, ctx) {
  // ── GET /api/auth/status ────────────────────────────────────────────────
  // Always public — front-end probes this on every page load to decide
  // whether to show the login button, the username, or "anonymous".
  if (req.method === 'GET' && pathname === '/api/auth/status') {
    const conf = _auth.getConfig();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      mode: conf.mode,
      configured: !!conf.passwordHash && !!conf.username,
      authenticated: !!req.user,
      user: req.user || null,
      canWrite: req.user != null || conf.mode === 'off',
    }));
    return true;
  }

  // ── GET /api/auth/terminal ──────────────────────────────────────────────
  // Asked by Caddy (forward_auth) before each terminal request. The terminal
  // is a shell on the Pi, so it needs a signed-in session in every AUTH_MODE,
  // "off" included. Anything but a 2xx is shown as is in the terminal frame.
  if (req.method === 'GET' && pathname === '/api/auth/terminal') {
    if (req.user) { res.writeHead(204); res.end(); return true; }
    const conf = _auth.getConfig();
    const configured = !!conf.username && !!conf.passwordHash;
    res.writeHead(configured ? 401 : 403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(_terminalPage(req, configured));
    return true;
  }

  // ── POST /api/auth/login ────────────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    (async () => {
      if (!_auth.checkLoginRate(req)) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
        res.end(JSON.stringify({ error: 'too_many_attempts', retryAfterSeconds: 60 }));
        return;
      }
      let payload;
      try {
        const body = await _readBody(req);
        payload = JSON.parse(body || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_body' }));
        return;
      }
      const { username, password } = payload;
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'username_password_required' }));
        return;
      }
      const conf = _auth.getConfig();
      if (!conf.username || !conf.passwordHash) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_configured', message: 'No credentials set in Settings → Station → Security' }));
        return;
      }
      // Constant-time username comparison (avoid leaking whether the user exists)
      const userOk = username.length === conf.username.length &&
                     require('crypto').timingSafeEqual(Buffer.from(username), Buffer.from(conf.username));
      const passOk = await _auth.verifyPassword(password, conf.passwordHash);
      if (!userOk || !passOk) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_credentials' }));
        return;
      }
      _auth.resetLoginRate(req);
      const cookie = _auth.buildSessionCookie(conf.username);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': cookie });
      res.end(JSON.stringify({ ok: true, user: conf.username }));
    })();
    return true;
  }

  // ── POST /api/auth/logout ───────────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': _auth.buildLogoutCookie() });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }

  // ── POST /api/auth/set-password ─────────────────────────────────────────
  // Sets username + password. Allowed if (a) no credentials yet (first-time
  // setup) or (b) caller is already authenticated. The current password is
  // required when changing an existing one.
  if (req.method === 'POST' && pathname === '/api/auth/set-password') {
    (async () => {
      let payload;
      try {
        const body = await _readBody(req);
        payload = JSON.parse(body || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_body' }));
        return;
      }
      const { username, currentPassword, newPassword } = payload;
      const conf = _auth.getConfig();
      const isFirstSetup = !conf.passwordHash || !conf.username;
      if (!isFirstSetup) {
        // When changing an existing password, require either a valid
        // session or the current password.
        if (!req.user) {
          // Same limit as the login page: this route checks the password too.
          if (!_auth.checkLoginRate(req)) {
            res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
            res.end(JSON.stringify({ error: 'too_many_attempts', retryAfterSeconds: 60 }));
            return;
          }
          if (!currentPassword || !(await _auth.verifyPassword(currentPassword, conf.passwordHash))) {
            // Not 401: pages answer that one by going to the login page.
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'current_password_required' }));
            return;
          }
          _auth.resetLoginRate(req);
        }
      }
      if (typeof username !== 'string' || !/^[A-Za-z0-9_.\-]+$/.test(username) || username.length < 1 || username.length > 64) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_username', message: 'Username must be 1-64 chars, letters/digits/_.-' }));
        return;
      }
      let hash;
      try { hash = await _auth.hashPassword(newPassword); }
      catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_password', message: e.message }));
        return;
      }
      const { writeBirdnetConf, BIRDNET_CONF } = ctx;
      // The settings page tracks the version of this file: tell it which version
      // we replaced and which one we wrote, or its next save would be refused.
      const before = await safeConfig.etagOfFile(BIRDNET_CONF).catch(() => null);
      await writeBirdnetConf({ AUTH_USERNAME: username, AUTH_PASSWORD_HASH: hash });
      await _auth.refreshConfig();
      const etag = await safeConfig.etagOfFile(BIRDNET_CONF).catch(() => null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, before, etag }));
    })();
    return true;
  }

  return false;
}

module.exports = { handle };
