'use strict';
/** What a station closed to visitors lets through, on a real server (1.139.0). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process'), os = require('os');
const { startStation } = require('./helpers/station');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PORT = 7996, base = `http://127.0.0.1:${PORT}`, PW = 'a-long-enough-one';
let st;
const get = (p, headers = {}) => fetch(base + p, { headers });
const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const cookieOf = r => (r.headers.get('set-cookie') || '').split(';')[0];

before(async () => {
  st = await startStation(PORT, { before: s => {
    // sudo writes the settings here: let the copy through, and nothing else.
    fs.writeFileSync(path.join(s.home, 'bin', 'sudo'), '#!/bin/sh\n[ "$1" = -n ] && shift\n[ "$1" = cp ] && exec "$@"\nexit 0\n', { mode: 0o755 });
    const hash = require('bcryptjs').hashSync(PW, 4), f = path.join(s.home, 'birdnet.conf');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^AUTH_.*\n?/gm, '').trimEnd() + `\nAUTH_USERNAME=me\nAUTH_PASSWORD_HASH=${hash}\nAUTH_SECRET=${'ab'.repeat(32)}\nAUTH_MODE=protected\n`);
  } });
});
after(() => st && st.stop());

test('protected: the health of the station answers, and says no more to a stranger', async () => {
  const r = await get('/api/health');
  assert.equal(r.status, 200, 'Caddy makes no certificate, and update.sh believes the update failed, without this answer');
  assert.deepEqual(await r.json(), { status: 'ok' });
  assert.deepEqual(await (await get('/api/health?light=1')).json(), { status: 'ok' });
  assert.equal((await get('/api/quality/marks')).status, 401);
});

test('protected: recordings only for someone signed in; the cookie is Secure over https', async () => {
  assert.equal((await get('/api/auth/audio')).status, 401);
  const plain = await post('/api/auth/login', { username: 'me', password: PW });
  assert.equal(plain.status, 200); assert.doesNotMatch(plain.headers.get('set-cookie'), /Secure/);
  const safe = await post('/api/auth/login', { username: 'me', password: PW }, { 'x-forwarded-proto': 'https' });
  assert.match(safe.headers.get('set-cookie'), /; Secure/);
  assert.equal((await get('/api/auth/audio', { cookie: cookieOf(plain) })).status, 204);
  assert.ok('total_detections' in await (await get('/api/health', { cookie: cookieOf(plain) })).json());
});

test('a cookie that cannot be read is no session, and does not stop the server', async () => {
  for (const cookie of ['x=%', 'birdash_session=%E0%A4%A', '__proto__=1; birdash_session=%', 'birdash_session=']) assert.equal((await get('/api/auth/audio', { cookie })).status, 401, cookie);
  assert.equal((await get('/api/health')).status, 200);
  const good = cookieOf(await post('/api/auth/login', { username: 'me', password: PW }));
  assert.equal((await get('/api/auth/audio', { cookie: `other=%; ${good}; x=1` })).status, 204, 'found among the others');
});

test('the word of the server for itself cannot be guessed', async () => {
  for (const v of ['', 'x'.repeat(64), '0'.repeat(64)]) assert.equal((await get('/api/quality/marks', { 'x-birdash-internal': v })).status, 401);
  const auth = require('../server/lib/auth'), w = auth.internalHeaders()['x-birdash-internal'];
  assert.match(w, /^[0-9a-f]{64}$/);
  const req = { headers: { 'x-birdash-internal': w }, method: 'GET', socket: {} };
  auth.gate(req, { writeHead() {}, end() {} }, '/api/photo');
  assert.equal(req.user, '__internal__');
  assert.match(read('server/lib/notification-watcher.js'), /headers: internalHeaders\(\)/);
});

test('a changed password ends the sessions open elsewhere, not this one', async () => {
  const [here, there] = [cookieOf(await post('/api/auth/login', { username: 'me', password: PW })), cookieOf(await post('/api/auth/login', { username: 'me', password: PW }))];
  await new Promise(r => setTimeout(r, 5));
  const r = await post('/api/auth/set-password', { username: 'me', currentPassword: PW, newPassword: PW + '2' }, { cookie: here });
  assert.equal(r.status, 200);
  assert.equal((await get('/api/auth/audio', { cookie: there })).status, 401);
  assert.equal((await get('/api/auth/audio', { cookie: cookieOf(r) })).status, 204);
  assert.match(fs.readFileSync(path.join(st.home, 'birdnet.conf'), 'utf8'), /^AUTH_SECRET="?(?!abab)[0-9a-f]{64}/m);
});

test('a route that throws refuses the request, the server goes on', () => {
  assert.match(read('server/server.js'), /createServer\(\(req, res\) => \{\s+try \{ answer\(req, res\); \} catch/);
});

test('always https: only from a page already open over https, and never for good', () => {
  const s = read('server/routes/security.js');
  assert.match(s, /open_https_first/);
  assert.doesNotMatch(s, /redir https:[^\n]*permanent/);
});

test('Caddy serves the recordings alone, once Birdash has agreed', () => {
  for (const [name, txt] of [['install.sh', read('install.sh')], ['migration', migrated()]]) {
    assert.match(txt, /@clips path \/birds\/audio\/By_Date\/\* \/birds\/audio\/Trial\/\*/, name);
    assert.match(txt, /handle @clips \{\s+forward_auth localhost:7474 \{\s+uri \/api\/auth\/audio\s+\}/, name);
    assert.match(txt, /handle \/birds\/audio\/\* \{\s+respond 404\s+\}/, name);
  }
  assert.match(migrated(), /redir https:\/\/\{host\}\{uri\}\n/);
});
function migrated() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-caddy-')), f = path.join(dir, 'Caddyfile');
  fs.writeFileSync(f, '(site) {\n\thandle /birds/audio/* {\n\t\tencode zstd gzip\n\t\turi strip_prefix /birds/audio\n\t\troot * /home/x/BirdSongs/Extracted\n\t\tfile_server\n\t}\n}\n:80 {\n\tredir https://{host}{uri} permanent\n}\n');
  const run = () => spawnSync('bash', [path.join(__dirname, 'migrations-sandbox.sh'), path.join(ROOT, 'scripts/migrations/025-caddy-private-audio.sh'), f], { encoding: 'utf8' });
  const r = run(); assert.equal(r.status, 0, r.stderr);
  const once = fs.readFileSync(f, 'utf8'); run();
  assert.equal(fs.readFileSync(f, 'utf8'), once, 'a second time changes nothing');
  fs.rmSync(dir, { recursive: true, force: true });
  return once;
}

test('Italian: the article loses its vowel before 8 and 11', () => {
  const s = read('public/js/bird-vue-core.js'), code = s.slice(s.indexOf('const ELISION'), s.indexOf('// ── useI18n ─'));
  const elide = vm.runInNewContext(code + '; elideIt');
  for (const [a, b] of [['dal 8 marzo al 11 maggio', "dall'8 marzo all'11 maggio"], ['Soglia del 80%', "Soglia dell'80%"], ['Il 8/12', "L'8/12"], ['dal 18 al 28', 'dal 18 al 28'], ['il 110%', 'il 110%'], ['dal 08/03/2026', 'dal 08/03/2026'], ['canal 8', 'canal 8']]) assert.equal(elide(a), b);
});
