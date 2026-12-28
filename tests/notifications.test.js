'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawnSync } = require('child_process');
const Database = require('better-sqlite3');
const watcher = require('../server/lib/notification-watcher');
const alerts = require('../server/lib/alerts');
const digest = require('../server/lib/weekly-digest');
const { readable } = require('../server/lib/notify');

const ROOT = path.join(__dirname, '..');

function station(rows) {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
    CREATE TABLE favorites (com_name, sci_name, added_at); CREATE TABLE rejected (id);
    CREATE VIEW active_detections AS SELECT * FROM detections WHERE rowid NOT IN (SELECT id FROM rejected)`);
  const add = db.prepare('INSERT INTO detections VALUES (?, ?, ?, ?, ?, NULL, NULL)');
  for (const r of rows) add.run(...r);
  return db;
}
const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const row = (day, sci, conf = 0.9, time = '12:00:00') => ({ Date: day, Time: time, Sci_Name: sci, Com_Name: sci, Confidence: conf });
const off = { newSpecies: false, rareSpecies: false, rareMax: 10, firstSeason: false, seasonDays: 30, favorites: false, newDaily: false, minConfidence: 0.7 };
const msgs = { new_species: 'new', rare_none: 'rare:0', rare_one: 'rare:1', rare: 'rare:{n}', season: 'back:{d}', favorite: 'fav', daily: 'daily', conf: '' };
/** Reasons given for `rows`, on a station that already heard `past`. */
function reasons(past, rows, rules, { rejected = [], isRare = () => true } = {}) {
  const db = station(past);
  for (const id of rejected) db.prepare('INSERT INTO rejected VALUES (?)').run(id);
  const conf = { ...off, ...rules };
  return watcher.judge(db, rows, watcher.load(db, conf.minConfidence, ago(0)), conf, msgs, sci => ({ isRare: isRare(sci) })).map(m => m.reason);
}
const daily = (sci, from, to) => { const out = []; for (let n = from; n >= to; n--) out.push([ago(n), '08:00:00', sci, sci, 0.9]); return out; };

test('each rule works whatever the others are set to, once a day', () => {
  const base = { conf: { ...off, newSpecies: true, rareSpecies: true, firstSeason: true, favorites: true, newDaily: true }, msgs, isNewToday: true, totalCount: 9, daysAbsent: 2, missed: 2, isFavorite: false };
  assert.equal(watcher.pickReason({ ...base, totalCount: 1, daysAbsent: null }), 'new');
  assert.equal(watcher.pickReason({ ...base, rareCount: 0 }), 'rare:0');
  assert.equal(watcher.pickReason({ ...base, daysAbsent: 40, missed: 40 }), 'back:40');
  assert.equal(watcher.pickReason({ ...base, isFavorite: true }), 'fav');
  assert.equal(watcher.pickReason(base), 'daily');
  assert.equal(watcher.pickReason({ ...base, isNewToday: false, rareCount: 0 }), null);
});

test('a new species is announced once, and rejected detections do not count', () => {
  const two = [row(ago(0), 'Pica pica'), row(ago(0), 'Pica pica')];
  assert.deepEqual(reasons([], two, { newSpecies: true }), ['new']);
  const past = [[ago(5), '08:00:00', 'Pica pica', 'Pica pica', 0.9]];
  assert.deepEqual(reasons(past, two, { newSpecies: true }), []);
  assert.deepEqual(reasons(past, two, { newSpecies: true }, { rejected: [1] }), ['new']);
  assert.deepEqual(reasons([], [row(ago(0), 'Pica pica', 0.6)], { newSpecies: true }), []);
});

test('rare means absent from eBird and hardly heard here', () => {
  const rule = { rareSpecies: true };
  assert.deepEqual(reasons(daily('A a', 4, 1), [row(ago(0), 'A a'), row(ago(0), 'A a')], rule), ['rare:4']);
  assert.deepEqual(reasons(daily('A a', 20, 1), [row(ago(0), 'A a')], rule), []);
  assert.deepEqual(reasons(daily('A a', 4, 1), [row(ago(0), 'A a')], rule, { isRare: () => false }), []);
});

test('a stop of the station is not an absence of the birds', () => {
  const rule = { firstSeason: true };
  const other = daily('B b', 60, 1);
  assert.deepEqual(reasons([...other, ...daily('A a', 60, 40)], [row(ago(0), 'A a')], rule), ['back:40']);
  assert.deepEqual(reasons([...daily('B b', 90, 80), ...daily('A a', 90, 80)], [row(ago(0), 'A a')], rule), []);
});

test('station problems: one message, a daily reminder, one when it is over', async () => {
  let clock = 0, answer = 'sent';
  const sent = [];
  const t = alerts.createTracker({ now: () => clock, send: async (id, title) => { if (answer === 'fail') throw new Error('x'); if (answer === 'sent') sent.push(title); return answer; } });
  const opts = { confirm: 3, calm: 2, solved: { title: 'ok', body: '' }, reminder: 'again' };
  const minutes = async (n, problem) => { for (let i = 0; i < n; i++) { clock += 60000; await t.report('x', problem, opts); } };
  const hot = { level: 1, title: 'hot', body: '' };
  await minutes(2, hot); await minutes(1, null); await minutes(2, hot);
  assert.deepEqual(sent, [], 'too short to mention');
  await minutes(60, hot);
  assert.deepEqual(sent, ['hot']);
  await minutes(1, null); await minutes(5, hot);
  assert.deepEqual(sent, ['hot'], 'a short lull changes nothing');
  await minutes(1, { level: 2, title: 'burning', body: '' });
  assert.deepEqual(sent, ['hot', 'burning'], 'worse: said at once');
  await minutes(24 * 60, hot);
  assert.deepEqual(sent, ['hot', 'burning', 'again: hot']);
  await minutes(2, null);
  assert.deepEqual(sent.splice(0), ['hot', 'burning', 'again: hot', 'ok']);
  assert.deepEqual(t.state, {});

  answer = 'fail'; await minutes(8, hot);
  answer = 'sent'; await minutes(10, hot);
  assert.deepEqual(sent.splice(0), ['hot'], 'sent later when sending failed');
  answer = 'paused'; await minutes(2, null);
  assert.deepEqual([sent, t.state], [[], {}]);
});

test('hours without a bird', () => {
  const now = new Date('2026-12-20T18:00:00').getTime();
  const r = (d, t) => [d, t, 'A a', 'A a', 0.9];
  assert.equal(alerts.hoursWithoutBird(station([r('2026-12-19', '23:00:00'), r('2026-12-20', '05:30:00'), r('2026-12-20', '04:00:00')]), now), 12.5);
  assert.equal(alerts.hoursWithoutBird(station([]), now), null);
});

test('sound: judged over 15 minutes, distortion on the peaks', () => {
  const now = 100000, make = (n, leq, peak) => Array.from({ length: n }, (_, i) => ({ ts: now - i * 45, leq, peak, dur: 45 }));
  assert.equal(alerts.soundState(make(5, -40, -20), now), null);
  assert.deepEqual(alerts.soundState(make(20, -40, -20), now), { average: -40, distorted: false });
  assert.equal(alerts.soundState(make(20, -18, 0), now).distorted, true);
  assert.equal(alerts.soundState(make(20, -40, -20), now + 3600), null);
});

test('the weekly summary leaves on Monday from 8, once', () => {
  const monday = h => new Date(2026, 11, 21, h, 5);
  assert.equal(digest.isDue(monday(8), '2026-12-18T10:00:00Z'), true, 'sent by hand on Friday');
  assert.equal(digest.isDue(monday(15), null), true, 'the station was off at 8');
  assert.equal(digest.isDue(monday(7), null), false);
  assert.equal(digest.isDue(monday(9), new Date(2026, 11, 21, 8, 0).toISOString()), false);
  assert.equal(digest.isDue(new Date(2026, 11, 22, 9), null), false);
});

test('what Apprise says is made readable', () => {
  assert.equal(readable('2026-12-20 18:16:58,375 - INFO - Notifying 1 service(s).\n2026-12-20 18:16:58,379 - WARNING - Failed to send JSON POST notification: error=501.\n'), 'Failed to send JSON POST notification: error=501.');
});

test('MQTT: changing the settings reconnects once', async t => {
  // Enough of a broker to accept connections.
  let connections = 0;
  const received = [];
  const sockets = [];
  const server = net.createServer(s => { connections++; sockets.push(s); s.on('data', d => { if (d[0] === 0x10) s.write(Buffer.from([0x20, 2, 0, 0])); if (d[0] === 0x32) { received.push(d.toString('latin1')); const n = 2 + d.readUInt16BE(d[1] > 127 ? 3 : 2) + (d[1] > 127 ? 3 : 2); s.write(Buffer.from([0x40, 2, d[n], d[n + 1]])); } }); s.on('error', () => {}); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { setInterval: every, setTimeout: later } = global;
  global.setInterval = (f, ms, ...a) => every(f, ms === 15000 ? 100 : ms, ...a);
  global.setTimeout = (f, ms, ...a) => later(f, ms === 12000 ? 10 : ms === 2000 ? 50 : ms, ...a);
  const mqtt = require('../server/lib/mqtt-publisher');
  t.after(() => { mqtt.stop(); sockets.forEach(s => s.destroy()); server.close(); global.setInterval = every; global.setTimeout = later; });
  const conf = { MQTT_ENABLED: '1', MQTT_BROKER: '127.0.0.1', MQTT_PORT: String(server.address().port), SITE_NAME: 'Nest' };
  mqtt.start(station([]), async () => ({ ...conf }));
  await new Promise(r => later(r, 500));
  assert.equal(connections, 1);
  conf.MQTT_TOPIC_PREFIX = 'home';
  await new Promise(r => later(r, 900));
  assert.equal(connections, 2);
  await mqtt.publishTest();
  assert.ok(received.some(m => m.includes('home/nest/test')), 'the test message reaches the server');
});

function migrate(t, conf, channels) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm020-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'config'));
  const bin = path.join(dir, 'bin'), file = path.join(dir, 'birdnet.conf');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'sudo'), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
  fs.writeFileSync(file, conf);
  if (channels) fs.writeFileSync(path.join(dir, 'config', 'apprise.txt'), channels);
  const run = () => {
    const r = spawnSync('bash', [path.join(ROOT, 'scripts/migrations/020-notifications.sh')], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, REPO_DIR: dir, BIRDNET_CONF: file } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.doesNotMatch(run(), /already applied/);
  const out = fs.readFileSync(file, 'utf8');
  assert.match(run(), /already applied/);
  assert.equal(fs.readFileSync(file, 'utf8'), out);
  return Object.fromEntries(out.split('\n').filter(l => /^\w+=/.test(l)).map(l => l.split(/=(.*)/).slice(0, 2)));
}

test('migration 020: station alerts stay on when only the birds were off', t => {
  const conf = migrate(t, 'SITE_NAME="A, B"\nNOTIFY_ENABLED=0\nNOTIFY_RARE_SPECIES=1\nBIRDASH_ALERT_NO_DET_H=4\nBIRDASH_ALERT_ON_TEMP=0\nBIRDASH_ALERT_ON_TEMP_CRIT=1\nBIRDASH_ALERT_TEMP_CRIT=82\nAPPRISE_NOTIFICATION_TITLE="x y"', 'ntfy://a\n');
  assert.equal(conf.SITE_NAME, '"A, B"');
  assert.deepEqual([conf.NOTIFY_ENABLED, conf.NOTIFY_RARE_SPECIES, conf.APPRISE_NOTIFY_NEW_SPECIES], ['1', '0', '0']);
  assert.deepEqual([conf.BIRDASH_ALERT_ON_TEMP, conf.BIRDASH_ALERT_TEMP_WARN, conf.BIRDASH_ALERT_NO_DET_H], ['1', '82', '12']);
  assert.ok(!('APPRISE_NOTIFICATION_TITLE' in conf) && !('BIRDASH_ALERT_TEMP_CRIT' in conf));
});

test('migration 020: choices are left alone otherwise', t => {
  const conf = migrate(t, 'NOTIFY_ENABLED=1\nNOTIFY_RARE_SPECIES=1\nBIRDASH_ALERT_NO_DET_H=6\nBIRDASH_ALERT_ON_TEMP=1\nBIRDASH_ALERT_TEMP_WARN=70\n', 'ntfy://a\n');
  assert.deepEqual(conf, { NOTIFY_ENABLED: '1', NOTIFY_RARE_SPECIES: '1', BIRDASH_ALERT_NO_DET_H: '6', BIRDASH_ALERT_ON_TEMP: '1', BIRDASH_ALERT_TEMP_WARN: '70' });
  assert.equal(migrate(t, 'NOTIFY_ENABLED=0\n').NOTIFY_ENABLED, '0');
});
