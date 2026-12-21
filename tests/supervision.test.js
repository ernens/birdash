'use strict';
/** Supervision: what the page shows, and the statistics behind the fast queries. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { startStation } = require('./helpers/station');

const ROOT = path.join(__dirname, '..');

test('the page no longer loads a terminal of its own', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'system.html'), 'utf8');
  assert.doesNotMatch(html, /src="terminal\//);
  assert.doesNotMatch(html, /> Stop<|>Confidence<|>Sensitivity<|>SF_THRESH</);
});

test('ANALYZE gives SQLite the statistics, and the date index wins', t => {
  const stats = require('../server/lib/db-stats');
  const state = path.join(ROOT, 'config', 'db-stats.json');
  const before = fs.existsSync(state) ? fs.readFileSync(state) : null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbstats-'));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); before === null ? fs.rmSync(state, { force: true }) : fs.writeFileSync(state, before); });
  const db = new Database(path.join(dir, 'b.db'));
  db.exec('CREATE TABLE detections (Date, Com_Name); CREATE INDEX idx_com_name ON detections(Com_Name); CREATE INDEX idx_date_com ON detections(Date, Com_Name)');
  const add = db.prepare('INSERT INTO detections VALUES (?, ?)');
  db.transaction(() => { for (let i = 0; i < 60000; i++) add.run(`2025-${String(1 + i % 12).padStart(2, '0')}-${String(1 + i % 28).padStart(2, '0')}`, 'sp' + (i % 150)); })();
  for (let i = 0; i < 50; i++) add.run('2026-12-20', 'sp' + (i % 5));
  stats.analyze(db);
  assert.ok(db.prepare('SELECT COUNT(*) n FROM sqlite_stat1').get().n > 0);
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT Com_Name, COUNT(*) FROM detections WHERE Date >= '2026-12-14' GROUP BY Com_Name").all().map(r => r.detail).join(' ');
  assert.match(plan, /idx_date_com/);
  assert.ok(stats.lastRun() > Date.now() - 60000);
});

test('the audio card names the microphone', async t => {
  const station = await startStation(17497);
  t.after(() => station.stop());
  const conf = path.join(station.home, 'birdnet.conf');
  fs.appendFileSync(conf, '\nREC_CARD=dsnoop:CARD=TestMic,DEV=0\n');
  const d = await fetch('http://127.0.0.1:17497/api/audio-device').then(r => r.json());
  assert.equal(d.name, 'Test Microphone');
  assert.equal(d.audioFmt.length > 0, true);
});
