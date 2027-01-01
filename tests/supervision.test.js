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

const checks = require('../public/js/sup-checks.js');
const NOW = new Date('2026-12-21T12:00:00').getTime();
const healthy = {
  services: [{ name: 'birdengine', state: 'active' }, { name: 'ttyd', state: 'active' }],
  lag: 2, lastDetection: NOW - 5 * 60000, diskPct: 61, ramPct: 40, temp: 47,
  internet: true, nasHost: '192.168.2.249', nasReachable: true,
  backup: { status: 'success', schedule: 'daily', lastRun: '2026-12-20T21:39:00' },
};
const keys = s => checks.evaluate(s, NOW).map(c => c.level + ':' + c.key);

test('a healthy station gives nothing to look at', () => {
  assert.deepEqual(keys(healthy), []);
  // A winter night without birds is not a problem; a whole day is.
  assert.deepEqual(keys({ ...healthy, lastDetection: NOW - 16 * 3600000 }), []);
});

test('each check speaks at its own threshold, errors first', () => {
  assert.deepEqual(keys({ ...healthy, lastDetection: NOW - 25 * 3600000 }), ['warn:sup_chk_no_det']);
  assert.deepEqual(keys({ ...healthy, lastDetection: null }), ['err:sup_chk_no_det_week']);
  assert.deepEqual(keys({ ...healthy, services: [{ name: 'birdengine', state: 'failed' }, { name: 'ttyd', state: 'inactive' }] }),
    ['err:sup_chk_svc_failed', 'warn:sup_chk_svc_stopped']);
  assert.deepEqual(keys({ ...healthy, lag: 45, temp: 81, diskPct: 86 }), ['err:sup_chk_temp', 'warn:sup_chk_lag', 'warn:sup_chk_disk']);
  assert.deepEqual(keys({ ...healthy, nasReachable: false, internet: false }), ['warn:sup_chk_internet', 'warn:sup_chk_nas']);
  assert.deepEqual(keys({ ...healthy, backup: { status: 'failed', schedule: 'daily', lastRun: '2026-12-21T01:00:00' } }), ['err:sup_chk_backup_failed']);
  assert.deepEqual(keys({ ...healthy, backup: { status: 'success', schedule: 'daily', lastRun: '2026-12-17T21:00:00' } }), ['warn:sup_chk_backup_old']);
  // On demand: never "too old".
  assert.deepEqual(keys({ ...healthy, backup: { status: 'success', schedule: 'manual', lastRun: '2026-01-01T21:00:00' } }), []);
  // Not yet known is not a problem.
  assert.deepEqual(keys({ services: [], lastDetection: undefined, internet: undefined }), []);
});

test('every text of the page exists in every language, without emoji', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'system.html'), 'utf8');
  const used = new Set([...html.matchAll(/t\('([a-z0-9_]+)'/g)].map(m => m[1]));
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'i18n', l + '.json'), 'utf8'));
    for (const k of used) if (!k.endsWith('_')) assert.ok(k in d, `${l}: ${k}`);
    // Built from two pieces: taken for unused, they were removed in 1.102.0.
    for (const k of ['cmp_species_gained', 'cmp_species_lost', 'cmp_before', 'cmp_after']) assert.ok(k in d, `${l}: ${k}`);
    for (const k of Object.keys(d).filter(k => k.startsWith('sup_'))) assert.doesNotMatch(d[k], /\p{Extended_Pictographic}/u, `${l}: ${k}`);
  }
  assert.doesNotMatch(html, /&#1(27|28|29)\d\d\d;|[\u{1F300}-\u{1FAFF}]/u);
});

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

test('/api/health?light=1 answers without counting the detections', async t => {
  const station = await startStation(17498);
  t.after(() => station.stop());
  const light = await fetch('http://127.0.0.1:17498/api/health?light=1').then(r => r.json());
  assert.deepEqual(light, { status: 'ok', version: require('../package.json').version });
  const full = await fetch('http://127.0.0.1:17498/api/health').then(r => r.json());
  assert.equal(typeof full.total_detections, 'number');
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

test('the Station menu: each page once, the terminal in Settings only', () => {
  const ctx = { window: {} };
  const cfg = require('vm').runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'js', 'bird-config.js'), 'utf8') + '\nBIRD_CONFIG;', ctx);
  const station = cfg.nav.find(s => s.section === 'nav_sec_system').items.map(i => i.file);
  assert.deepEqual([...station], ['system.html', 'log.html', 'dashboard.html', 'recorders.html', 'settings.html', 'purge.html']);
  const sys = fs.readFileSync(path.join(ROOT, 'public', 'system.html'), 'utf8');
  const set = fs.readFileSync(path.join(ROOT, 'public', 'settings.html'), 'utf8');
  assert.doesNotMatch(sys, /settings\.html#terminal|tabLinks/);
  assert.doesNotMatch(set, /href: 'system\.html'/);
  assert.match(fs.readFileSync(path.join(ROOT, 'public', 'log.html'), 'utf8'), /<birdash-shell page="log"/);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'i18n', l + '.json'), 'utf8'));
    for (const p of ['system', 'log', 'dashboard', 'settings', 'purge']) assert.equal(d['nav_' + p], d['page_title_' + p], `${l}: ${p}`);
  }
});

test('birds are named in the language of the site, not of the database', () => {
  const sys = fs.readFileSync(path.join(ROOT, 'public', 'system.html'), 'utf8');
  for (const shown of ['fresh.species, fresh.sci', 'd.species, d.sci', 'sp.name, sp.sci']) assert.ok(sys.includes(`spName(${shown})`), shown);
  assert.doesNotMatch(sys, /\{\{ *(fresh\.species|d\.species|sp\.name)\b/);
  // Each query that brings a name brings the scientific one: spName needs it.
  for (const q of sys.match(/SELECT[^`]*Com_Name[^`]*/g)) if (!/COUNT\(DISTINCT Com_Name\)/.test(q)) assert.match(q, /Sci_Name/, q.slice(0, 80));
  const det = fs.readFileSync(path.join(ROOT, 'public', 'settings', 'detection.html'), 'utf8');
  assert.match(det, /spName\(sp\.com, sp\.sci\)/);
});
