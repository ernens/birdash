'use strict';
/**
 * Seasons (1.107.0): the season under way, winters named by the year they
 * start in, comparisons at the same date, settled arrivals and departures,
 * dates set by a change of the species list kept apart.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const S = require('../server/lib/seasons');
const lists = require('../server/lib/species-list');
const trends = require('../server/lib/trends');
const phenology = require('../server/lib/phenology');
const models = require('../server/lib/models-compare');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const add = trends._addDays;
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';
const TODAY = '2026-12-20', RESIDENT = 'Turdus merula', SUMMER = 'Sylvia atricapilla', WINTER = 'Turdus iliacus';

/** 2023-11-01 to 2026-12-20. A summer visitor from 1 April (10 April in 2025)
 *  to 15 September, a winter visitor from 20 October to 15 March, back on
 *  1 December in 2026. */
function world(opt = {}) {
  const rows = [], put = (d, s, m) => rows.push({ d, s, c: s, m: m || BN, n: 3, sc: 2, mx: 0.9 });
  for (let d = '2023-11-01'; d <= TODAY; d = add(d, 1)) {
    const md = d.slice(5), y = d.slice(0, 4);
    if (opt.skip && opt.skip(d)) continue;
    put(d, RESIDENT);
    if (opt.perchFrom && d >= opt.perchFrom) put(d, RESIDENT, PERCH);
    if (md >= (y === '2025' ? '04-10' : '04-01') && md <= '09-15' && !(opt.mute && opt.mute(d))) put(d, SUMMER);
    if ((md >= (y === '2026' ? '12-01' : '10-20') || md <= '03-15') && !(opt.noWinter && y === '2026' && md > '06-01')) put(d, WINTER);
  }
  if (opt.extra) opt.extra(put);
  const idx = trends.index(rows);
  idx.lists = opt.lists || [];
  return idx;
}
function phen(idx) {
  const by = {};
  for (const r of idx.rows) (by[r.s] = by[r.s] || []).push({ d: r.d, h: 12, m: r.m, n: r.n });
  return new Map(Object.entries(by).map(([s, l]) => [s, phenology.build(idx, l, TODAY)]));
}
const report = (idx, key, today = TODAY, checks = new Map()) => S.report(idx, phen(idx), checks, S.parse(key), today);

test('seasons: under way, order over the years, 29 February', () => {
  const key = d => S.keyOf(S.current(d));
  assert.deepEqual(['2026-12-23', '2027-01-05', '2027-02-28', '2027-03-01', '2026-08-31', '2026-09-01'].map(key),
    ['winter-2026', 'winter-2026', 'winter-2026', 'spring-2027', 'summer-2026', 'autumn-2026']);
  assert.equal(S.keyOf(S.shift(S.parse('winter-2025'), 1)), 'spring-2026');
  assert.equal(S.keyOf(S.shift(S.parse('spring-2026'), -1)), 'winter-2025');
  assert.deepEqual(S.range(S.parse('winter-2023')), { from: '2023-12-01', to: '2024-02-29' });
  assert.equal(S.range(S.parse('winter-2026')).to, '2027-02-28');
  assert.deepEqual([S.parse('winter'), S.parse('mars-2026'), S.parse('')], [null, null, null]);
});

test('a season under way is compared with the same dates', () => {
  const r = report(world(), 'winter-2026');
  assert.equal(r.running, true); assert.equal(r.next, null); assert.equal(r.prev, 'autumn-2026');
  assert.deepEqual([r.me.from, r.me.to, r.me.days, r.me.possible], ['2026-12-01', TODAY, 20, 20]);
  assert.deepEqual([r.before.from, r.before.to, r.before.days], ['2025-12-01', '2025-12-20', 20]);
  assert.deepEqual(r.why, []); assert.equal(r.me.perDay, 2);
  assert.deepEqual(r.years.map(y => [y.key, y.days]), [['winter-2023', 20], ['winter-2024', 20], ['winter-2025', 20], ['winter-2026', 20]]);
  assert.equal(r.seasons[0], 'autumn-2023'); assert.equal(r.seasons.at(-1), 'winter-2026');
});

test('what prevents a comparison is told', () => {
  assert.deepEqual(report(world(), 'autumn-2023').why, ['none']);
  assert.deepEqual(report(world({ perchFrom: '2026-01-01' }), 'summer-2026').why, ['detectors']);
  assert.deepEqual(report(world({ skip: d => d >= '2026-07-01' && d <= '2026-08-20' }), 'summer-2026').why, ['days']);
  const l = report(world({ lists: ['2025-08-08'] }), 'summer-2026');
  assert.deepEqual(l.why, ['list'], 'the summer of 2025 began on a still list');
  assert.deepEqual(report(world({ lists: ['2025-05-08'] }), 'summer-2026').why, []);
});

test('arrivals are settled ones, earlier or later than the sure years', () => {
  // A stray detection in winter is no arrival.
  const idx = world({ extra: put => put('2026-01-15', SUMMER) });
  assert.deepEqual(report(idx, 'winter-2025').arrivals.map(a => a.sci), []);
  const a = report(idx, 'spring-2025').arrivals;
  assert.deepEqual(a.map(x => [x.sci, x.date, x.unsure, x.shift]), [[SUMMER, '2025-04-10', false, 9]]);
  assert.deepEqual(a[0].years.map(y => y.off), [-9, -9]);
  const w = report(idx, 'winter-2026').arrivals;
  assert.deepEqual(w.map(x => [x.sci, x.date]), [[WINTER, '2026-12-01']], 'winter visitors too');
  assert.equal(w[0].shift, 42);
  assert.equal(report(world({ mute: d => d < '2024-06-15' && d > '2024-01-01' }), 'spring-2026').arrivals[0].shift, null, 'the other years do not agree');
});

test('departures: at their date, not for a species still heard two weeks ago', () => {
  const idx = world();
  assert.deepEqual(report(idx, 'autumn-2026').departures.map(x => [x.sci, x.date]), [[SUMMER, '2026-09-15']]);
  assert.deepEqual(report(idx, 'spring-2026').departures.map(x => [x.sci, x.date]), [[WINTER, '2026-03-15']]);
  assert.deepEqual(report(idx, 'winter-2026').departures, []);
  assert.deepEqual(report(idx, 'spring-2026').departures[0].years.filter(y => y.date > '2026-06-01'), [], 'nor among the other years: it is still there');
});

test('expected: usual date passed, not settled yet', () => {
  const r = report(world({ noWinter: true }), 'winter-2026').expected;
  assert.deepEqual(r.map(x => x.sci), []);   // 61 days late: no longer expected
  const idx = world({ noWinter: true }), e = S.expected(idx, phen(idx), '2026-11-15', new Map());
  assert.deepEqual(e.map(x => [x.sci, x.date, x.late]), [[WINTER, '2026-10-20', true]]);
  assert.deepEqual(S.expected(idx, phen(idx), '2026-11-15', new Map([[WINTER, { confirmed: 0, rejected: 3 }]])), [], 'never right when listened to');
  assert.deepEqual(S.expected(world(), phen(world()), TODAY, new Map()), [], 'already there');
});

test('a renewed list makes nobody arrive', () => {
  // Muted by a still list until 31 May 2025.
  const mute = d => d >= '2025-04-01' && d < '2025-05-31';
  const a = report(world({ mute, lists: ['2025-05-31', '2025-08-08'] }), 'spring-2025').arrivals[0];
  assert.deepEqual([a.date, a.list, a.unsure, a.shift], ['2025-05-31', true, true, null]);
  const b = report(world({ mute, lists: ['2025-05-31', '2025-08-08'] }), 'spring-2026').arrivals[0];
  assert.equal(b.date, '2026-04-01'); assert.equal(b.years.find(y => y.label === '2025').list, true);
  assert.equal(b.sure, 1, 'the doubtful year does not count'); assert.equal(b.shift, null);
  assert.equal(report(world({ mute }), 'spring-2025').arrivals[0].list, false, 'nothing said when no date is known');
});

test('list changes: read from the journal, apart from the detector settings', () => {
  const db = new Database(':memory:');
  assert.deepEqual(lists.listChanges(db), []);
  db.exec(`CREATE TABLE engine_settings (At TEXT, Kind TEXT, Changed TEXT, Settings TEXT);
    INSERT INTO engine_settings VALUES ('2025-08-08 00:00:00','list','[]','{}'),('2025-05-31 00:00:00','list','[]','{}'),('2026-12-19 22:48:00','change','["pause_shared"]','{}')`);
  assert.deepEqual(lists.listChanges(db), ['2025-05-31', '2025-08-08']);
  assert.ok(lists.afterChange(['2025-05-31'], '2025-06-02')); assert.ok(!lists.afterChange(['2025-05-31'], '2025-05-30'));
  assert.ok(lists.beforeChange(['2025-05-31'], '2025-05-30')); assert.ok(!lists.beforeChange(['2025-05-31'], '2025-05-31'));
  assert.ok(lists.frozenAt(['2025-05-31'], '2025-05-30')); assert.ok(!lists.frozenAt([], '2025-05-30'));
  const rows = db.prepare('SELECT * FROM engine_settings ORDER BY At').all();
  assert.doesNotMatch(JSON.stringify(models.journal(rows)), /2025/);
});

test('species: share of the days; first times after the first month only', () => {
  const r = report(world({ extra: put => { put('2026-07-10', 'Upupa epops'); put('2026-07-12', 'Upupa epops'); } }), 'summer-2026');
  assert.deepEqual(r.fresh.map(x => [x.sci, x.date, x.days, x.trust]), [['Upupa epops', '2026-07-10', 2, 'unheard']]);
  assert.deepEqual(r.species.slice(0, 2).map(x => [x.share, x.before]), [[100, 100], [100, 100]]);
  assert.equal(r.best[0].date, '2026-07-10'); assert.equal(r.best.length, 5);
  assert.deepEqual(report(world(), 'autumn-2023').fresh, []);
});

test('GET /api/seasons/report: keys, older addresses, refusals', () => {
  const { localDateStr } = require('../server/lib/local-date');
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence REAL, Model, File_Name, Audio_Purged_At);
    CREATE TEMP VIEW active_detections AS SELECT * FROM detections;`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)');
  for (let i = 0; i < 400; i++) ins.run(add(localDateStr(), -i), '07:00:00', RESIDENT, 'Merle noir', 0.9, BN, 'x.mp3');
  const call = url => {
    require('../server/lib/result-cache').clearAll();
    const res = { writeHead(s, h) { this.status = s; this.headers = h; }, end(b) { this.body = b && JSON.parse(b); } };
    assert.ok(require('../server/routes/comparison').handle({ method: 'GET', url }, res, url.split('?')[0], { db }));
    return res;
  };
  const now = S.current(localDateStr());
  assert.equal(call('/api/seasons/report').body.key, S.keyOf(now));
  const past = S.shift(now, -4);
  assert.equal(call('/api/seasons/report?s=' + S.keyOf(past)).body.key, S.keyOf(past));
  assert.equal(call('/api/seasons/report?season=winter&year=2026').body.key, 'winter-2025', 'older links named a winter by its end');
  assert.equal(call('/api/seasons/report?season=autumn&year=2025').body.key, 'autumn-2025');
  for (const q of ['s=mars-2026', 's=winter-9999', 'season=winter&year=x', 's=']) assert.equal(call('/api/seasons/report?' + q).status, 400, q);
  assert.equal(call('/api/comparison/weekly').status, 301);
});

test('the page: no SQL, every function and text given, in every language', () => {
  const html = read('public/comparison.html');
  assert.doesNotMatch(html, /toISOString|birdQuery|SELECT |v-html|Bird Flow/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => !new RegExp('\\b' + f + '\\b').test(ret)), []);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const src of [html, read('public/phenology.html')]) for (const [, k] of src.matchAll(/'((?:sn|bd|ql|gp|cmp|ll|rr|ph)_[a-z0-9A-Z_]*[a-z0-9A-Z])'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const s of S.ORDER) assert.ok(d['ssn_' + s]);
    for (const k of ['arrivals', 'departures']) for (const x of ['', '_hint', '_none']) assert.ok(d['sn_' + k + x]);
    for (const k of ['detectors', 'days', 'list']) assert.ok(d['sn_y_' + k] && d['sn_why_' + k]);
    for (const k of ['confirmed', 'doubted', 'few', 'unheard']) assert.ok(d['sn_t_' + k]);
    assert.notEqual(d.page_title_comparison, 'Bird Flow');
  }
});
