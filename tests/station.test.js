'use strict';
// Settings > Station: refused values, sign-in details, eBird and BirdWeather.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');
const auth = require('../server/lib/auth');
const { SETTINGS_VALIDATORS } = require('../server/lib/config');

/** Runs one request through a route module; resolves to { status, body }. */
function call(route, method, url, body, ctx) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(new EventEmitter(), { method, url, headers: {}, socket: { remoteAddress: '10.0.0.9' } });
    let status;
    const res = { writeHead(s) { status = s; }, end(b) { resolve({ status, body: JSON.parse(b) }); } };
    if (!route.handle(req, res, url.split('?')[0], { requireAuth: () => true, ...ctx })) return reject(new Error('not handled'));
    if (body) req.emit('data', JSON.stringify(body));
    req.emit('end');
  });
}

function fakeConf(t, conf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'birdnet.conf');
  const store = { AUTH_SECRET: 'a'.repeat(64), ...conf };
  const flush = () => fs.writeFileSync(file, JSON.stringify(store));
  flush();
  return { store, parseBirdnetConf: async () => ({ ...store }), BIRDNET_CONF: file, SETTINGS_VALIDATORS,
    writeBirdnetConf: async u => { Object.assign(store, u); flush(); } };
}

const settings = require('../server/routes/settings');
const authRoute = require('../server/routes/auth');

test('a refused value is named, the valid ones are saved', async t => {
  const ctx = fakeConf(t, { LATITUDE: '49.7' });
  await auth.init(ctx);
  const r = await call(settings, 'POST', '/api/settings', { updates: { LATITUDE: 95, SITE_NAME: 'A' } }, ctx);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.rejected, ['LATITUDE']);
  assert.equal(ctx.store.LATITUDE, '49.7');
  assert.equal(ctx.store.SITE_NAME, 'A');
  const empty = await call(settings, 'POST', '/api/settings', { updates: { LONGITUDE: '' } }, ctx);
  assert.equal(empty.status, 400);
  assert.deepEqual(empty.body.rejected, ['LONGITUDE']);
});

test('a restricted access mode needs sign-in details', async t => {
  const ctx = fakeConf(t, { AUTH_MODE: 'off' });
  await auth.init(ctx);
  const set = mode => call(settings, 'POST', '/api/settings', { updates: { AUTH_MODE: mode } }, ctx);
  assert.deepEqual((await set('protected')).body.rejected, ['AUTH_MODE']);
  assert.equal(ctx.store.AUTH_MODE, 'off');
  assert.equal((await call(authRoute, 'POST', '/api/auth/set-password', { username: 'b', newPassword: 'password1' }, ctx)).status, 200);
  assert.equal((await set('protected')).status, 200);
  assert.equal(ctx.store.AUTH_MODE, 'protected');
});

test('changing the password: limited guesses, and the new version of the file', async t => {
  const ctx = fakeConf(t, { AUTH_MODE: 'off', AUTH_USERNAME: 'b', AUTH_PASSWORD_HASH: await auth.hashPassword('password1') });
  await auth.init(ctx);
  const change = currentPassword => call(authRoute, 'POST', '/api/auth/set-password', { username: 'b', currentPassword, newPassword: 'password2' }, ctx);
  const ok = await change('password1');
  assert.equal(ok.status, 200);
  assert.ok(ok.body.before && ok.body.etag && ok.body.before !== ok.body.etag);
  const seen = [];
  for (let i = 0; i < 8; i++) seen.push((await change('wrong')).status);
  assert.equal(seen[0], 403);              // not 401: pages answer it by leaving
  assert.equal(seen.at(-1), 429);
  assert.equal((await change('password2')).status, 429, 'the right one waits too');
});

test('BirdWeather: the number links, only a token uploads, and it is never sent out', async t => {
  const external = require('../server/routes/external');
  const home = process.env.HOME;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-'));
  t.after(() => { process.env.HOME = home; fs.rmSync(dir, { recursive: true, force: true }); });
  process.env.HOME = dir;
  fs.mkdirSync(path.join(dir, 'birdengine'));
  const toml = id => fs.writeFileSync(path.join(dir, 'birdengine', 'config.toml'), `[station]\nlatitude = 1\n\n[birdweather]\nstation_id = "${id}"\nenabled = true\n\n[output]\n`);
  const status = async id => (await call(external, 'GET', '/api/birdweather/status', null, fakeConf(t, { BIRDWEATHER_ID: id }))).body;
  toml('');
  assert.deepEqual(await status('1673'), { stationId: '1673', enabled: true, uploads: false });
  assert.deepEqual(await status('tok3n'), { stationId: '', enabled: false, uploads: true });
  assert.equal((await status('')).uploads, false);
  toml('tok3n');
  assert.deepEqual(await status('1673'), { stationId: '1673', enabled: true, uploads: true });
});

test('BirdWeather: next to a token, the public number links', async t => {
  const external = require('../server/routes/external');
  const { SETTINGS_VALIDATORS } = require('../server/lib/config');
  const home = process.env.HOME;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwn-'));
  t.after(() => { process.env.HOME = home; fs.rmSync(dir, { recursive: true, force: true }); });
  process.env.HOME = dir;
  const status = async conf => (await call(external, 'GET', '/api/birdweather/status', null, fakeConf(t, conf))).body;
  assert.deepEqual(await status({ BIRDWEATHER_ID: 'tok3n', BIRDWEATHER_NUMBER: '32701' }), { stationId: '32701', enabled: true, uploads: true });
  assert.equal((await status({ BIRDWEATHER_ID: '1673', BIRDWEATHER_NUMBER: '32701' })).stationId, '1673', 'the field wins when it holds the number');
  assert.equal((await status({ BIRDWEATHER_ID: 'tok3n', BIRDWEATHER_NUMBER: 'abc' })).stationId, '');
  assert.equal((await status({ BIRDWEATHER_NUMBER: '32701' })).stationId, '32701');
  const secrets = require('../server/lib/secrets');
  assert.equal(secrets.redactSettings({ BIRDWEATHER_ID: 'tok3nABC' }).BIRDWEATHER_ID, secrets.MASK, 'a token never leaves');
  assert.equal(secrets.redactSettings({ BIRDWEATHER_ID: '1673' }).BIRDWEATHER_ID, '1673', 'the number is public');
  assert.deepEqual(secrets.resolveMasked({ BIRDWEATHER_ID: secrets.MASK }, { BIRDWEATHER_ID: 'tok3nABC' }).write, {}, 'the mask sent back keeps the token');
  assert.deepEqual(secrets.resolveMasked({ BIRDWEATHER_ID: '1673' }, { BIRDWEATHER_ID: 'tok3nABC' }).write, { BIRDWEATHER_ID: '1673' });
  const ok = SETTINGS_VALIDATORS.BIRDWEATHER_NUMBER;
  assert.ok(ok('') && ok('32701'));
  assert.ok(!ok('12a') && !ok('1'.repeat(13)) && !ok(' 1'));
});

test('eBird: no key and no position are told apart', async t => {
  const external = require('../server/routes/external');
  const ask = conf => call(external, 'GET', '/api/ebird-notable', null, { ...fakeConf(t, conf), EBIRD_API_KEY: '' });
  assert.equal((await ask({})).body.error, 'no_key');
  assert.equal((await ask({ EBIRD_API_KEY: 'k' })).body.error, 'no_position');
});

test('migration 018 removes the registration file, once', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm018-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'config'));
  const file = path.join(dir, 'config', 'telemetry.json');
  fs.writeFileSync(file, '{}');
  const run = () => spawnSync('bash', [path.join(ROOT, 'scripts/migrations/018-remove-network.sh')], { encoding: 'utf8', env: { ...process.env, REPO_DIR: dir } });
  assert.equal(run().status, 0);
  assert.ok(!fs.existsSync(file));
  assert.match(run().stdout, /already applied/);
});
