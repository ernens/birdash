'use strict';
/**
 * Regression tests for the December 2026 audit. Each block names the fault it
 * guards against. No server, no /etc: modules are driven directly.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

function makeDb() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT,
    Confidence REAL, Model TEXT, File_Name TEXT);
    CREATE TABLE favorites (com_name TEXT);
    CREATE INDEX idx_date_sci ON detections(Date, Sci_Name);
    ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT);`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  db.add = (date, time, sci, conf = 0.9) => ins.run(date, time, sci, sci, conf, 'BirdNET', 'f.mp3');
  return db;
}
const at = (t, iso) => t.mock.timers.setTime(new Date(iso).getTime());

// ── Secrets ───────────────────────────────────────────────────────────────
const secrets = require('../server/lib/secrets');

test('settings answer: no secret leaves the server', () => {
  const out = JSON.stringify(secrets.redactSettings({
    SITE_NAME: 'Nid', AUTH_SECRET: 's3cr3t', AUTH_PASSWORD_HASH: 's3cr3t', MQTT_PASSWORD: 's3cr3t',
    EBIRD_API_KEY: 's3cr3t', CADDY_PWD: 's3cr3t', ICE_PWD: 's3cr3t', FLICKR_API_KEY: 's3cr3t',
    RTSP_STREAM: 'rtsp://cam:s3cr3t@10.0.0.9/live',
  }));
  assert.doesNotMatch(out, /s3cr3t/);
  assert.match(out, /Nid/);
});

test('settings save: an untouched mask keeps the stored value, an edited one is refused', () => {
  const stored = { MQTT_PASSWORD: 'pw', RTSP_STREAM: 'rtsp://u:pw@host/a' };
  const shown = secrets.redactSettings(stored);
  assert.deepEqual(secrets.resolveMasked(shown, stored), { write: {}, broken: [] });
  assert.deepEqual(secrets.resolveMasked({ MQTT_PASSWORD: 'new' }, stored).write, { MQTT_PASSWORD: 'new' });
  const moved = { RTSP_STREAM: shown.RTSP_STREAM.replace('host', 'other') };
  assert.deepEqual(secrets.resolveMasked(moved, stored).broken, ['RTSP_STREAM']);
});

test('visitor in public-read: position is rounded, accounts are absent', () => {
  const out = secrets.publicSettings({ LATITUDE: '49.69704', SITE_NAME: 'Nid', AUTH_USERNAME: 'b', MQTT_BROKER: 'x' });
  assert.deepEqual(out, { SITE_NAME: 'Nid', LATITUDE: '49.70' });
});

test('notification addresses: hidden, and still movable', () => {
  const stored = 'tgram://111:abc/222\n# phone\nmailto://u:p@x.org';
  const shown = secrets.redactApprise(stored, 'k');
  assert.doesNotMatch(shown, /abc|u:p/);
  const moved = shown.split('\n').reverse().join('\n') + '\nntfy://new';
  assert.equal(secrets.restoreApprise(moved, stored, 'k'), stored.split('\n').reverse().join('\n') + '\nntfy://new');
  assert.throws(() => secrets.restoreApprise(shown.replace('tgram', 'ntfy'), stored, 'k'));
});

// ── Requests from other sites ─────────────────────────────────────────────
const auth = require('../server/lib/auth');

test('a write sent by another site is refused, scripts and own pages are not', () => {
  const req = (method, headers) => ({ method, headers: { host: 'bird.local', ...headers } });
  const bad = (m, h) => auth.isCrossSiteWrite(req(m, h), null);
  assert.equal(bad('POST', { origin: 'http://evil.example' }), true);
  assert.equal(bad('POST', { origin: 'null' }), true);
  assert.equal(bad('DELETE', { 'sec-fetch-site': 'cross-site' }), true);
  assert.equal(bad('POST', { origin: 'http://bird.local' }), false);
  assert.equal(bad('POST', { origin: 'https://bird.local' }), false);
  assert.equal(bad('POST', {}), false);
  assert.equal(bad('GET', { origin: 'http://evil.example' }), false);
});

test('public-read lets pages read data, and nothing else', async () => {
  await auth.init({
    parseBirdnetConf: async () => ({ AUTH_MODE: 'public-read', AUTH_USERNAME: 'b', AUTH_PASSWORD_HASH: 'x', AUTH_SECRET: 'a'.repeat(64) }),
    writeBirdnetConf: async () => {},
  });
  const res = () => ({ writeHead() {}, end() {} });
  const pass = (method, p) => auth.gate({ method, headers: {} }, res(), p);
  assert.equal(pass('POST', '/api/query'), true);
  assert.equal(pass('GET', '/api/settings'), true);
  assert.equal(pass('POST', '/api/settings'), false);
  assert.equal(pass('GET', '/api/apprise'), false);
  assert.equal(pass('GET', '/api/backup-config'), false);
});

// ── Midnight ──────────────────────────────────────────────────────────────
test('rows are read once each, late ones and those after midnight included', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  at(t, '2026-06-01T23:59:00');
  const db = makeDb();
  db.add('2026-06-01', '23:58:00', 'old');
  const next = require('../server/lib/new-rows').createReader(db);
  assert.deepEqual(next(), []);
  db.add('2026-06-01', '23:58:30', 'A');
  db.add('2026-06-01', '23:57:50', 'B');                  // second model, earlier time
  assert.deepEqual(next().map(r => r.Sci_Name), ['A', 'B']);
  at(t, '2026-06-02T00:01:00');
  db.add('2026-06-01', '23:59:40', 'C');
  db.add('2026-06-02', '00:00:20', 'D');
  db.add('2025-01-01', '10:00:00', 'restored');
  assert.deepEqual(next().map(r => r.Sci_Name), ['C', 'D']);
  db.exec("DELETE FROM detections WHERE Sci_Name IN ('D','restored')");
  assert.deepEqual(next(), []);
  db.add('2026-06-02', '00:05:00', 'E');                  // reuses a freed rowid
  assert.deepEqual(next().map(r => r.Sci_Name), ['E']);
});

test('daily totals: the last minutes of a day are not lost', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  at(t, '2026-06-01T23:56:00');
  const agg = require('../server/lib/aggregates');
  const db = makeDb();
  db.exec('CREATE TEMP VIEW active_detections AS SELECT * FROM detections');
  agg.createTables(db);
  db.add('2026-06-01', '23:50:00', 'A');
  agg.refreshRecent(db);
  db.add('2026-06-01', '23:58:00', 'A');
  at(t, '2026-06-02T00:01:00');
  agg.refreshRecent(db);
  assert.equal(db.prepare("SELECT count FROM daily_stats WHERE date='2026-06-01'").get().count, 2);
});

// ── Notification rules ────────────────────────────────────────────────────
test('each notification rule works whatever the others are set to', () => {
  const { pickReason } = require('../server/lib/notification-watcher');
  const msgs = { rare: s => 'rare:' + s, season: d => 'season:' + d, new_species: 'new', daily: 'daily', favorite: 'fav' };
  const on = { rareSpecies: true, newSpecies: true, firstSeason: true, seasonDays: 30, favorites: true, newDaily: true };
  const common = { isRare: false, source: 'ebird' };
  const base = { conf: on, msgs, isNewToday: true, totalCount: 50, daysAbsent: 1, isFavorite: false, rarity: common };
  assert.equal(pickReason({ ...base, totalCount: 1, daysAbsent: null }), 'new');
  assert.equal(pickReason({ ...base, rarity: { isRare: true, source: 'ebird' } }), 'rare:ebird');
  assert.equal(pickReason({ ...base, daysAbsent: 40 }), 'season:40');
  assert.equal(pickReason({ ...base, isFavorite: true }), 'fav');
  assert.equal(pickReason(base), 'daily');
  assert.equal(pickReason({ ...base, isNewToday: false }), null);
});

// ── Rejected detections ───────────────────────────────────────────────────
test('active_detections follows the validations', () => {
  const view = require('../server/lib/active-view');
  const db = makeDb();
  db.add('2026-06-01', '05:00:00', 'A');
  db.add('2026-06-01', '05:01:00', 'A');
  view.create(db);
  const n = () => db.prepare('SELECT COUNT(*) AS n FROM active_detections').get().n;
  assert.equal(n(), 2);
  db.exec("INSERT INTO vdb.validations VALUES ('2026-06-01','05:00:00','A','rejected')");
  view.refresh(db);
  assert.equal(n(), 1);
  db.exec("UPDATE vdb.validations SET status='confirmed'");
  view.refresh(db);
  assert.equal(n(), 2);
});

// ── Same names on both sides ──────────────────────────────────────────────
test('every detection setting the engine reads can be saved from the dashboard', () => {
  const { SETTINGS_VALIDATORS } = require('../server/lib/config');
  const engine = read('engine', 'engine.py');
  const used = new Set([...engine.matchAll(/"((?:PRIVACY|DOG)_FILTER_[A-Z_]+|NOISY_THROTTLE_ENABLED|THROTTLE_[A-Z_]+|DETECTION_[A-Z_]+|DUAL_[A-Z_]+|PERCH_[A-Z_]+|BIRDNET_[A-Z_]*CONFIDENCE|BIRDWEATHER_ID|LATITUDE|LONGITUDE)"/g)].map(m => m[1]));
  assert.ok(used.size > 12, `only ${used.size} keys found`);
  assert.deepEqual([...used].filter(k => !SETTINGS_VALIDATORS[k]), []);
});

test('the setup wizard writes keys the engine reads, and recommends a model that exists', () => {
  const setup = read('server', 'routes', 'setup.js');
  const engine = read('engine', 'engine.py');
  for (const [, key] of setup.matchAll(/updates\.([A-Z_]+FILTER[A-Z_]*)\s*=/g)) {
    assert.ok(engine.includes(`"${key}"`), `${key} is not read by the engine`);
  }
  const installer = read('install.sh');
  for (const [, model] of setup.matchAll(/secondary: '(perch[^']+)'/g)) {
    assert.ok(installer.includes(`${model}.tflite`), `${model} is never downloaded`);
  }
});

test('BirdNET calendar: same week in the engine and in the preview', () => {
  const { birdnetWeek } = require('../server/routes/range-filter');
  assert.equal(birdnetWeek(new Date(2026, 0, 1)), 1);
  assert.equal(birdnetWeek(new Date(2026, 8, 26)), 36);
  assert.equal(birdnetWeek(new Date(2026, 11, 31)), 48);
});

test('eBird list: BirdNET names are added', () => {
  const { withBirdnetNames } = require('../server/lib/taxonomy-synonyms');
  const out = withBirdnetNames({ 'Coloeus monedula': 1, 'Turdus merula': 1 });
  assert.equal(out['Corvus monedula'], 1);
  assert.equal(Object.keys(out).length, 3);
});

// ── Migrations ────────────────────────────────────────────────────────────
const CADDY = `{\n\tlocal_certs\n}\n\n(site) {\n\thandle /birds/terminal/* {\n\t\treverse_proxy localhost:7681\n\t}\n}\n`;

test('migration 015 puts the terminal behind the sign-in, once', () => {
  const f = path.join(os.tmpdir(), `Caddyfile.015.${process.pid}`);
  fs.writeFileSync(f, CADDY);
  const run = () => spawnSync('bash', [path.join(__dirname, 'migrations-sandbox.sh'),
    path.join(ROOT, 'scripts/migrations/015-terminal-sign-in.sh'), f], { encoding: 'utf8' });
  try {
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    const once = fs.readFileSync(f, 'utf8');
    assert.match(once, /terminal\/\* \{\n\t\tforward_auth localhost:7474 \{\n\t\t\turi \/api\/auth\/terminal\n\t\t\}\n\t\treverse_proxy localhost:7681/);
    assert.match(run().stdout, /already applied/);
    assert.equal(fs.readFileSync(f, 'utf8'), once);
  } finally {
    fs.rmSync(f, { force: true });
    fs.rmSync(`${f}.before-015-terminal-sign-in`, { force: true });
  }
});

test('migration 016 carries the wizard filters over without overriding a later choice', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm016-'));
  const conf = path.join(dir, 'birdnet.conf');
  fs.mkdirSync(path.join(dir, 'config'));
  fs.writeFileSync(conf, 'YAMNET_PRIVACY_FILTER=1\nYAMNET_DOG_FILTER=1\nDOG_FILTER_ENABLED=0');
  const env = { ...process.env, REPO_DIR: dir, BIRDNET_CONF: conf };
  // The sandbox stubs sudo and systemctl; its second argument is unused here.
  const run = () => spawnSync('bash', [path.join(__dirname, 'migrations-sandbox.sh'),
    path.join(ROOT, 'scripts/migrations/016-audit-fixes.sh'), '/nonexistent'], { encoding: 'utf8', env });
  try {
    assert.equal(run().status, 0);
    assert.equal(fs.readFileSync(conf, 'utf8'), 'DOG_FILTER_ENABLED=0\nPRIVACY_FILTER_ENABLED=1\n');
    const sentinel = path.join(dir, 'config', '.rebuild-aggregates');
    assert.ok(fs.existsSync(sentinel));
    fs.rmSync(sentinel);
    assert.equal(run().status, 0);
    assert.ok(!fs.existsSync(sentinel), 'the rebuild must be asked for once');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
