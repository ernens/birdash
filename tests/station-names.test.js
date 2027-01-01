'use strict';
// A station without a sign-in answers to its own names only (1.168.2): a hostile
// site whose name is made to lead to the Pi must not pass for the station.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const names = require('../server/lib/station-names');
const { startStation } = require('./helpers/station');

const at = { own: 'bird', search: ['home-net.example'], origins: '' };
const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('what nobody else can make lead here is known', () => {
  for (const h of ['192.168.1.50', '192.168.1.50:80', '[fe80::1]:443', '[::1]', 'localhost:7474', 'bird', 'BIRD.local', 'bird.local.', 'bird.local:443', 'bird.lan', 'bird.home', 'bird.fritz.box', 'bird.tail1234.ts.net', 'bird.home-net.example', '', undefined])
    assert.equal(names.known(h, '', at), true, String(h));
});

test('any other name is not, however close', () => {
  for (const h of ['evil.example', 'evil.example:80', 'bird.local.evil.example', 'local.evil.example', '192.168.1.50.evil.example', 'evillocal.example', 'home-net.example', 'x.bird.home-net.example', 'fritz.box.evil.example', 'notfritz.box'])
    assert.equal(names.known(h, '', at), false, h);
});

test('the names of the owner, as they are typed', () => {
  const mine = 'https://Birds.Example.org/birds/, perles.example:8443';
  assert.equal(names.valid(mine), true);
  assert.deepEqual(names.list(mine), ['birds.example.org', 'perles.example']);
  for (const h of ['birds.example.org', 'perles.example:80']) assert.equal(names.known(h, mine, at), true);
  assert.equal(names.known('www.birds.example.org', mine, at), false, 'that one alone');
  assert.equal(names.known('front.example', '', { ...at, origins: 'https://front.example' }), true);
  for (const bad of ['*', '*.example.org', 'a b$c', '<script>', 'x'.repeat(300), Array.from({ length: 11 }, (_, i) => `n${i}.example`).join(',')]) assert.equal(names.valid(bad), false, bad.slice(0, 30));
  assert.equal(names.valid(''), true, 'none is fine');
});

test('the station itself: reading, writing and the recordings', async t => {
  const PORT = 7861, st = await startStation(PORT, { before: s => fs.writeFileSync(path.join(s.home, 'bin', 'sudo'), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 }) });   // the settings are really written
  t.after(() => st.stop());
  const ask = (host, p, body, headers = {}) => new Promise((ok, ko) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/api' + p, method: body ? 'POST' : 'GET', headers: { Host: host, ...(body ? { 'Content-Type': 'application/json', Origin: 'http://' + host } : {}), ...headers } }, res => {
      let s = ''; res.on('data', d => { s += d; }); res.on('end', () => ok({ status: res.statusCode, unknown: res.headers['x-birdash-unknown-name'], body: s }));
    });
    r.on('error', ko); r.end(body && JSON.stringify(body));
  });
  for (const p of ['/settings', '/health', '/auth/audio', '/auth/status']) {
    const no = await ask('evil.example', p);
    assert.deepEqual([no.status, no.unknown], [403, '1'], p);
    assert.doesNotMatch(no.body, /LATITUDE|version/);
  }
  const put = { updates: { STATION_NAMES: 'evil.example' } };
  assert.equal((await ask('evil.example', '/settings', put)).status, 403, 'it cannot add itself');
  assert.equal((await ask('evil.example', '/auth/set-password', { username: 'x', newPassword: 'xxxxxxxxxx' })).status, 403);
  assert.equal((await ask('bird.local', '/health')).status, 200);
  assert.equal((await ask('bird.local', '/settings', { updates: { STATION_NAMES: 'https://Birds.example.org/birds/' } })).status, 200);
  assert.equal((await ask('birds.example.org', '/settings')).status, 200, 'at once');
  assert.equal(JSON.parse((await ask('bird.local', '/settings')).body).STATION_NAMES, 'birds.example.org');
  assert.equal((await ask('bird.local', '/settings', { updates: { STATION_NAMES: '*' } })).status, 400);
  assert.equal((await ask('bird.local', '/settings', { updates: { STATION_NAMES: '' } })).status, 200);
  assert.equal((await ask('birds.example.org', '/settings')).status, 403, 'taken away again');
});

test('with a sign-in, the session does this work', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server/lib/auth.js'), 'utf8');
  const off = src.slice(src.indexOf("  if (mode === 'off') {\n"), src.indexOf('  if (ALWAYS_PUBLIC.has(pathname)) return true;'));
  assert.match(off, /req\.user \|\| stationNames\.known/);
  assert.equal(src.split('stationNames.known').length, 2, 'asked in the open mode only');
});

test('the pages: refused, the visitor is told what to do; the names are in the settings', () => {
  assert.match(read('js/bird-vue-core.js'), /status === 403 && !onRescue && res\.headers\.get\('X-Birdash-Unknown-Name'\)\) location\.replace\('rescue\.html'\)/);
  assert.match(read('rescue.html'), /data-testid="rescue-name"/);
  assert.match(read('settings/station.html'), /v-if="conf\.AUTH_MODE === 'off'"[\s\S]{0,300}conf\.STATION_NAMES/);
  for (const l of require('./helpers/langs')) { const d = JSON.parse(read(`i18n/${l}.json`)); assert.match(d.resc_name_sub, /\{name\}/, l); assert.ok(d.resc_name_how.includes(d.set_names), `${l}: the field is called by its name`); }
});
