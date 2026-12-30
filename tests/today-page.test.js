'use strict';
/**
 * Today (1.109.0): moments instead of rows, the same flags as the review
 * page, first times and returns counted on recorded days, a day without
 * recording apart from a day without birds, midnight.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const T = require('../server/lib/today');
const { localDateStr, localDateOffset } = require('../server/lib/local-date');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';
const row = (t, m, k, st = null, x = {}) => ({ s: 'a', c: 'A', t, m, k, f: `${t}.mp3`, gone: null, st, ...x });

test('a song heard by both detectors is one moment', () => {
  const l = T.moments([row('07:00:00', PERCH, 0.9), row('07:00:09', BN, 0.8), row('07:00:20', BN, 0.8), row('07:05:00', PERCH, 0.9), row('07:05:10', PERCH, 0.9)]);
  assert.deepEqual(l.map(m => [m.time, m.rows.length]), [['07:00:00', 2], ['07:00:20', 1], ['07:05:00', 1], ['07:05:10', 1]]);
  assert.equal(T.moments([row('07:00:00', PERCH, 0.9), row('07:00:03', BN, 0.8, 'confirmed')])[0].status, 'confirmed');
  assert.equal(T.moments([row('07:00:00', PERCH, 0.9, 'rejected'), row('07:00:03', BN, 0.8)]).length, 2, 'half rejected: the other half still counts');
  assert.equal(T.moments([row('07:00:00', PERCH, 0.9, null, { gone: 1 })])[0].rows[0].file, null);
});

test('the moment to open first: with a clip, confirmed, both detectors, surest', () => {
  const best = rows => T.bestOf(T.moments(rows)).time;
  assert.equal(best([row('07:00:00', PERCH, 0.8), row('08:00:00', PERCH, 0.99), row('09:00:00', PERCH, 0.85), row('09:00:02', BN, 0.7)]), '09:00:00');
  assert.equal(best([row('07:00:00', PERCH, 0.8, 'confirmed'), row('08:00:00', PERCH, 0.99)]), '07:00:00');
  assert.equal(best([row('07:00:00', PERCH, 0.99, null, { gone: 1 }), row('08:00:00', PERCH, 0.8)]), '08:00:00');
  assert.equal(best([row('07:00:00', PERCH, 0.99, 'rejected'), row('08:00:00', PERCH, 0.8)]), '08:00:00');
});

test('species: rejected detections are counted nowhere', () => {
  const rows = [row('07:00:00', PERCH, 0.9), row('07:30:00', BN, 0.8), row('09:00:00', PERCH, 0.9, 'rejected'), { ...row('10:00:00', PERCH, 0.9, 'rejected'), s: 'b' }];
  const x = { checks: new Map([['a', { confirmed: 0, rejected: 3 }]]), rare: new Set(['a']), flagged: new Map([['a', 2]]), before: () => ({ last: '2026-01-01', away: 30 }) };
  const [a, ...rest] = T.build(rows, x);
  assert.equal(rest.length, 0, 'a species entirely rejected is not there');
  assert.deepEqual([a.n, a.first, a.last, a.by.perch, a.by.birdnet, a.hours[7], a.hours[9]], [2, '07:00:00', '07:30:00', 1, 1, 2, 0]);
  assert.deepEqual([a.trust, a.rare, a.review, a.fresh, a.back], ['doubted', true, 2, false, '2026-01-01']);
  assert.equal(T.build(rows, { ...x, before: () => ({ last: '2026-01-01', away: 29 }) })[0].back, null);
  assert.equal(T.build(rows, { ...x, before: () => null })[0].fresh, true);
});

test('dates: only days of the calendar', () => {
  assert.deepEqual(['2026-02-30', '2026-13-01', '2024-02-29', '2026-2-3', '', 'x'].map(T.realDate), [false, false, true, false, false, false]);
});

function station() {
  const db = new Database(':memory:'), today = localDateStr();
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, heard TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence REAL, Model, File_Name, Audio_Purged_At);
    CREATE TEMP TABLE aside_rows (id INTEGER PRIMARY KEY); CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE NOT EXISTS (SELECT 1 FROM vdb.validations v WHERE v.date = d.Date AND v.time = d.Time AND v.sci_name = d.Sci_Name AND v.status = 'rejected');`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)');
  // Off for 40 days: the blackbird is not "back", the owl is.
  for (let i = 45; i < 90; i++) ins.run(localDateOffset(-i), '07:00:00', 'Turdus merula', 'Merle noir', 0.9, BN, 'm.mp3');
  ins.run(localDateOffset(-85), '05:00:00', 'Strix aluco', 'Chouette hulotte', 0.9, BN, 'c.mp3');
  ins.run(today, '00:00:01', 'Turdus merula', 'Merle noir', 0.9, BN, 'm1.mp3'); ins.run(today, '00:00:03', 'Turdus merula', 'Merle noir', 0.95, PERCH, 'm2.mp3');
  ins.run(today, '00:00:05', 'Strix aluco', 'Chouette hulotte', 0.8, PERCH, 'c1.mp3'); ins.run(today, '00:00:06', 'Upupa epops', 'Huppe fasciée', 0.8, PERCH, 'h.mp3');
  ins.run(today, '00:00:07', 'Pica pica', 'Pie bavarde', 0.5, PERCH, 'p.mp3');
  db.exec(`CREATE TABLE daily_stats (date, sci_name, com_name, count, count_07, max_conf);
    INSERT INTO daily_stats SELECT Date, Sci_Name, Com_Name, COUNT(*), SUM(Confidence >= 0.7), MAX(Confidence) FROM detections GROUP BY Date, Sci_Name`);
  const rules = { auto_flag: true, rules: { non_european: { enabled: false }, diurnal_night: { enabled: true, night_start_hour: 23, night_end_hour: 4, species: ['Turdus merula', 'Upupa epops'] } } };
  return { today, db, ctx: { db, birdashDb: { prepare: q => db.prepare(q.replace('FROM validations', 'FROM vdb.validations')) }, ebirdFreq: null, readJsonFile: () => rules, parseBirdnetConf: async () => ({ LATITUDE: '49.7', LONGITUDE: '5.7' }) } };
}
async function call(ctx, url) {
  require('../server/lib/result-cache').clearAll();
  return new Promise(done => {
    const res = { writeHead(s) { this.status = s; }, end(b) { done({ status: this.status, body: JSON.parse(b) }); } };
    assert.ok(require('../server/routes/today').handle({ method: 'GET', url }, res, url.split('?')[0], ctx));
  });
}

test('GET /api/today', async () => {
  const { ctx, db, today } = station();
  const { status, body: d } = await call(ctx, '/api/today?conf=0.7');
  assert.equal(status, 200); assert.deepEqual([d.date, d.recorded, d.near, d.moments], [today, true, null, 3]);
  const by = Object.fromEntries(d.species.map(s => [s.sci, s]));
  assert.deepEqual(Object.keys(by).sort(), ['Strix aluco', 'Turdus merula', 'Upupa epops'], 'under the threshold: not listed');
  assert.deepEqual([by['Turdus merula'].fresh, by['Turdus merula'].back], [false, null], 'a stopped station makes nobody come back');
  assert.equal(by['Strix aluco'].back, localDateOffset(-85)); assert.equal(by['Upupa epops'].fresh, true);
  // Same songs as the review page: one detector alone is asked, both together are not.
  assert.deepEqual([by['Upupa epops'].review, by['Turdus merula'].review], [1, 0]);
  assert.deepEqual((await call(ctx, '/api/today/moments?sci=Upupa%20epops&conf=0.7')).body.moments.map(x => x.why), [['diurnal_night']]);
  const m = (await call(ctx, '/api/today/moments?sci=Turdus%20merula&conf=0.7')).body;
  assert.equal(m.moments.length, 1); assert.equal(m.moments[0].rows.length, 2); assert.deepEqual(m.moments[0].why, []);
  db.prepare("INSERT INTO vdb.validations VALUES (?,?,?,'rejected','','',NULL)").run(today, '00:00:01', 'Turdus merula'); db.prepare("INSERT INTO vdb.validations VALUES (?,?,?,'rejected','','',NULL)").run(today, '00:00:03', 'Turdus merula');
  assert.equal((await call(ctx, '/api/today?conf=0.7')).body.species.length, 2);
  const after = (await call(ctx, '/api/today/moments?sci=Turdus%20merula&conf=0.7')).body;
  assert.deepEqual([after.moments[0].status, after.moments[0].why, after.best], ['rejected', [], null], 'kept to be undone');
});

test('GET /api/today: the sun of that day, the clock of the station', async () => {
  const { ctx } = station();
  const d = (await call(ctx, `/api/today?date=2026-06-21`)).body, w = (await call(ctx, `/api/today?date=2025-12-21`)).body;
  for (const x of [d, w]) for (const k of ['sunrise', 'sunset', 'now']) assert.match(x[k], /^\d\d:\d\d$/, k);
  assert.ok(d.sunrise < w.sunrise && d.sunset > w.sunset, 'the date asked, not today');
  const nowhere = (await call({ ...ctx, parseBirdnetConf: async () => ({}) }, '/api/today')).body;
  assert.equal(nowhere.sunrise, undefined, 'no place set: no night drawn');
});

test('GET /api/today/usual: the days before that one, whole once it is over', async () => {
  const { ctx, db } = station();
  assert.equal((await call(ctx, '/api/today/usual')).body.usual, null, 'off for the last month');
  const date = localDateOffset(-50), ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)');
  for (const t of ['22:10:00', '22:20:00', '22:30:00']) ins.run(date, t, 'Strix aluco', 'Chouette hulotte', 0.9, BN, 's.mp3');
  const { usual: u } = (await call(ctx, '/api/today/usual?date=' + date)).body;
  assert.deepEqual([u.days, u.species, u.moments, u.speciesLevel, u.momentsLevel, u.hours[7], u.hours[22]], [30, 1, 1, 'more', 'more', 1, 0]);
  assert.equal((await call(ctx, '/api/today/usual?date=2999-01-01')).status, 400);
});

test('GET /api/today: a day off, days refused', async () => {
  const { ctx } = station();
  const off = (await call(ctx, `/api/today?date=${localDateOffset(-10)}`)).body;
  assert.deepEqual([off.recorded, off.near.before, off.near.after, off.species], [false, localDateOffset(-45), localDateOffset(0), []]);
  for (const q of ['date=2026-02-30', 'date=2999-01-01', "date=x'"]) assert.equal((await call(ctx, '/api/today?' + q)).status, 400, q);
  assert.equal((await call(ctx, '/api/today/moments')).status, 400);
});

test('the page: no SQL, no day fixed at opening, every function and text given', () => {
  const html = read('public/today.html');
  assert.doesNotMatch(html, /birdQuery|SELECT |v-html|const today = |toISOString|avg_conf/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => !['var', 'rgba', 'scale'].includes(f) && !new RegExp('\\b' + f + '\\b').test(ret)), []);
  // The keyboard leaves a focused button its own Space.
  assert.match(html, /if \(\/\^\(BUTTON\|A\|SUMMARY\)\$\/\.test\(tag\)\) return;/);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const [, k] of html.matchAll(/'((?:td|gp|ql|sn|ph|fav|audio|spectro|freq|review|validation|ll|display|today|nav|home|jd|bd)_[a-z0-9A-Z_]*[a-z0-9A-Z])'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const k of ['all', 'new', 'rare', 'review', 'unsure']) assert.ok(d['td_f_' + k] && d[`td_f_${k}_tip`]);
    for (const k of ['news', 'count', 'last', 'first', 'conf', 'name']) assert.ok(d['td_s_' + k]);
    for (const k of require('../server/lib/flagging').CODES || []) assert.ok(d['rv_reason_' + k], k);
  }
});
