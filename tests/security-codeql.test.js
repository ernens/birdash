'use strict';
// Fixes from the CodeQL audit of December 2026 (1.81.0).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const { SETTINGS_VALIDATORS } = require('../server/lib/config');
const { logSafe } = require('../server/lib/log-safe');
const { privateTmp } = require('../server/lib/private-tmp');

test('photos come from the photo sites only, in HTTPS', () => {
  const { isPhotoUrl } = require('../server/lib/photo-hosts');
  for (const ok of [
    'https://inaturalist-open-data.s3.amazonaws.com/photos/1/large.jpg',
    'https://static.inaturalist.org/photos/1/medium.jpeg',
    'https://upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg',
    'https://live.staticflickr.com/1/2_3_b.jpg',
  ]) assert.ok(isPhotoUrl(ok), ok);
  for (const no of [
    'https://evil.s3.amazonaws.com/x.jpg',                 // any bucket
    'https://ec2-1-2-3-4.compute-1.amazonaws.com/x.jpg',   // any machine
    'http://upload.wikimedia.org/x.jpg',                   // not HTTPS
    'https://upload.wikimedia.org:8443/x.jpg',
    'https://user@upload.wikimedia.org/x.jpg',
    'https://wikimedia.org.evil.net/x.jpg',
    'https://127.0.0.1/x.jpg', 'http://192.168.2.217/birds/api/settings',
    'not a url',
  ]) assert.ok(!isPhotoUrl(no), no);
});

test('settings: inherited names are not settings', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = { AUTH_SECRET: 'a'.repeat(64) };
  const file = path.join(dir, 'birdnet.conf');
  fs.writeFileSync(file, '{}');
  const ctx = { requireAuth: () => true, parseBirdnetConf: async () => ({ ...store }), BIRDNET_CONF: file, SETTINGS_VALIDATORS,
    writeBirdnetConf: async u => { Object.assign(store, u); } };
  const settings = require('../server/routes/settings');
  const r = await new Promise(resolve => {
    const req = Object.assign(new EventEmitter(), { method: 'POST', url: '/api/settings', headers: {}, socket: { remoteAddress: '10.0.0.9' } });
    let status;
    const res = { writeHead(s) { status = s; }, end(b) { resolve({ status, body: JSON.parse(b) }); } };
    settings.handle(req, res, '/api/settings', ctx);
    req.emit('data', JSON.stringify({ updates: { toString: 'x', constructor: 'y', valueOf: 'z', SITE_NAME: 'A' } }));
    req.emit('end');
  });
  assert.equal(r.status, 200);
  assert.equal(store.SITE_NAME, 'A');
  for (const k of ['toString', 'constructor', 'valueOf']) assert.ok(!Object.hasOwn(store, k), k);
});

test('a log value stays on one line', () => {
  assert.equal(logSafe('Pica pica\n[BIRDASH] forged'), 'Pica pica [BIRDASH] forged');
  assert.equal(logSafe('x'.repeat(500)).length, 200);
});

test('a private temporary file lies in its own closed directory', () => {
  const t = privateTmp('a.txt');
  fs.writeFileSync(t.file, 'x');
  const dir = path.dirname(t.file);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.notEqual(dir, os.tmpdir());
  t.cleanup();
  assert.ok(!fs.existsSync(dir));
});

test('login: the return address stays on the station', () => {
  // The function of the page, run against the cases.
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'login.html'), 'utf8');
  const body = html.match(/function safeRedirect\(\) \{([\s\S]*?)\n {10}\}/)[1];
  const make = search => new Function('location', 'URLSearchParams', 'URL', body)(
    { search, origin: 'http://192.168.2.217' }, URLSearchParams, URL);
  assert.equal(make('?redirect=%2Fbirds%2Ftoday.html%3Fd%3D1'), '/birds/today.html?d=1');
  assert.equal(make('?redirect=%2F%09%2Fexample.org%2Fx'), 'overview.html');
  assert.equal(make('?redirect=%2F%2Fexample.org'), 'overview.html');
  assert.equal(make('?redirect=%2F%5Cexample.org'), 'overview.html');
  assert.equal(make('?redirect=https%3A%2F%2Fexample.org'), 'overview.html');
  assert.equal(make('?redirect=javascript%3Aalert(1)'), 'overview.html');
  assert.equal(make(''), 'overview.html');
});
