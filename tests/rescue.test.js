'use strict';
/** A database that does not open: the station says so, and gets out of it from the page alone. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { liveStation } = require('./helpers/live-station');

const L = liveStation(7973), { st, P, URL, sleep, ctl, api, script, up, settled, count } = L;
test.after(() => L.end());

const C = f => path.join(st.repo, 'config', f);
const wreck = f => { ctl('stop', 'birdash'); for (const x of ['-wal', '-shm']) fs.rmSync(f + x, { force: true }); fs.writeFileSync(f, Buffer.alloc(50000, 7)); ctl('start', 'birdash'); return up(r => r.status === 503); };
const alerts = () => { try { return fs.readFileSync(C('alerts.log'), 'utf8').split('\n').filter(l => /"rescue"/.test(l)).length; } catch { return 0; } };
let name;

test('an empty station starts, whatever is not there', { timeout: 30000 }, async () => {
  ctl('start', 'birdash'); await up();
  assert.equal(count(), 0); assert.equal((await api('/rescue')).body.kind, null);
  ctl('stop', 'birdash'); for (const x of ['', '-wal', '-shm']) fs.rmSync(P.db + x, { force: true });
});

test('a damaged database: 503 and a mark everywhere, one alert, the copies at hand', { timeout: 60000 }, async () => {
  L.fill(); ctl('start', 'birdash'); await up();
  await api('/validations', { date: '2026-01-10', time: '00:00:00', sciName: 'Turdus merula', status: 'confirmed' });
  L.saveTo(); assert.equal(script('backup-run.js').status, 0);
  fs.writeFileSync(C('apprise.txt'), 'json://127.0.0.1:9\n');
  await wreck(P.db);
  const h = await api('/health'); assert.deepEqual([h.status, h.body.status, h.body.kind], [503, 'rescue', 'damaged']);
  for (const p of ['/home', '/settings', '/tasks']) { const r = await api(p); assert.equal(r.status, 503); assert.equal(r.headers.get('x-birdash-rescue'), '1'); }
  assert.equal((await api('/rescue')).body.file, 'birds.db');
  assert.equal((await api('/backup-run', {})).status, 503, 'nothing is saved from there');
  assert.equal((await api('/backup-config', {})).status, 503);
  const cross = await fetch(URL + '/api/rescue', { method: 'POST', headers: { Origin: 'http://elsewhere.example' }, body: '{"action":"empty"}' });
  assert.equal(cross.status, 403);
  for (let i = 0; i < 40 && !alerts(); i++) await sleep(200);
  assert.equal(alerts(), 1);
  ctl('stop', 'birdash'); ctl('start', 'birdash'); await up(r => r.status === 503); await sleep(1500);
  assert.equal(alerts(), 1, 'one a day');
  name = (await api('/backup-copies')).body.copies[0].name;
});

test('back to a copy from the rescue page', { timeout: 60000 }, async () => {
  assert.equal((await api('/backup-restore', { action: 'check', name })).status, 200);
  const s = await settled(); assert.equal(s.state, 'ready', JSON.stringify(s)); assert.equal(s.now, null);
  assert.equal((await api('/backup-restore', { action: 'run', name })).status, 200);
  await up(); assert.equal((await settled()).state, 'done'); assert.equal(count(), 2000);
});

test('the validations damaged: they alone come back, the detections made since stay', { timeout: 60000 }, async () => {
  ctl('start', 'birdengine'); await sleep(800); ctl('stop', 'birdengine');
  const n = count(); assert.ok(n > 2000);
  await wreck(P.own);
  assert.deepEqual([(await api('/rescue')).body.file, (await api('/rescue')).body.kind], ['birdash.db', 'damaged']);
  await api('/backup-restore', { action: 'check', name }); assert.equal((await settled()).state, 'ready');
  await api('/backup-restore', { action: 'run', name, only: 'birdash.db' });
  await up(); assert.equal((await settled()).state, 'done');
  assert.equal(count(), n); assert.equal((await api('/validation-stats')).body.confirmed, 1);
});

test('a database that is gone is not replaced by an empty one without a word', { timeout: 60000 }, async () => {
  assert.ok(fs.existsSync(C('backup-count.json')));
  ctl('stop', 'birdash'); const away = P.db + '.away'; for (const x of ['-wal', '-shm']) fs.rmSync(P.db + x, { force: true }); fs.renameSync(P.db, away);
  ctl('start', 'birdash'); await up(r => r.status === 503);
  assert.equal((await api('/rescue')).body.kind, 'missing'); assert.ok(!fs.existsSync(P.db));
  // The disk is plugged in again.
  fs.renameSync(away, P.db);
  assert.equal((await api('/rescue', { action: 'retry' })).status, 200);
  await up(); assert.ok(count() > 2000);
});

test('start from nothing, only when asked; the damaged file is kept', { timeout: 60000 }, async () => {
  await wreck(P.db);
  assert.equal((await api('/rescue', { action: 'nonsense' })).status, 400);
  assert.equal((await api('/rescue', { action: 'empty' })).status, 200);
  await sleep(600); await up();
  assert.equal(count(), 0);
  assert.equal(fs.readdirSync(st.home).filter(f => /^birds\.db\.damaged-/.test(f)).length, 1);
  assert.equal((await api('/validation-stats')).body.confirmed, 1, 'the other file is not touched');
});

test('protected mode holds there too', { timeout: 30000 }, async () => {
  ctl('stop', 'birdash');
  const hash = require('bcryptjs').hashSync('a pass for the test', 4);
  fs.appendFileSync(P.conf, `\nAUTH_MODE=protected\nAUTH_USERNAME=me\nAUTH_PASSWORD_HASH=${hash}\n`);
  await wreck(P.db);
  for (const p of ['/rescue', '/backup-copies', '/backup-health']) assert.equal((await api(p)).status, 401, p);
  assert.equal((await api('/rescue', { action: 'empty' })).status, 401);
  const r = await fetch(URL + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'me', password: 'a pass for the test' }) });
  assert.equal(r.status, 200);
  const ok = await fetch(URL + '/api/rescue', { headers: { Cookie: r.headers.get('set-cookie').split(';')[0] } });
  assert.equal((await ok.json()).kind, 'damaged');
});

test('what is ours and what is not', () => {
  const { kindOf } = require('../server/lib/rescue');
  const k = (code, message = '') => kindOf({ code, message });
  assert.deepEqual([k('SQLITE_CORRUPT_INDEX'), k('SQLITE_FULL'), k('SQLITE_CANTOPEN'), k('SQLITE_BUSY'), k('MODULE_NOT_FOUND'), k('SQLITE_ERROR', 'no such table: main.detections'), k('SQLITE_ERROR', 'no such column: x')],
    ['damaged', 'full', 'unreadable', null, null, 'damaged', null]);
});
