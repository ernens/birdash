'use strict';
/**
 * Biodiversity (1.106.0): diversity on hours heard, not on detections;
 * classes by share of the recorded days; months hardly recorded left empty;
 * turnover of settled species, silent when the detectors differ.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const B = require('../server/lib/biodiversity');
const trends = require('../server/lib/trends');
const { localDateOffset } = require('../server/lib/local-date');
const { familyNames } = require('../server/lib/family-names');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const add = trends._addDays;
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';

/** Days from `from`, species -> (day index) => [hours, by BirdNET]; */
function world(from, n, sp, perchFrom = Infinity) {
  const idxRows = [], rows = [];
  for (let i = 0; i < n; i++) for (const [s, f] of Object.entries(sp)) {
    const x = f(i); if (!x) continue;
    const d = add(from, i), [h, hb] = [].concat(x, x).slice(0, 2);
    rows.push({ d, s, h, hb });
    idxRows.push({ d, s, c: s, m: BN, n: h, sc: h, mx: 1 });
    if (i >= perchFrom) idxRows.push({ d, s, c: s, m: PERCH, n: h, sc: h, mx: 1 });
  }
  return { rows, idx: trends.index(idxRows) };
}

test('diversity: equally heard species count fully, a chatty one does not drown them', () => {
  assert.equal(B.diversity([5, 5, 5, 5]).effective, 4);
  assert.equal(B.diversity([5, 5, 5, 5]).evenness, 1);
  const x = B.diversity([97, 1, 1, 1]);
  assert.ok(x.effective < 1.3); assert.equal(x.species, 4);
  assert.deepEqual([B.diversity([]).species, B.diversity([]).effective], [0, null]);
  assert.equal(B.diversity([3]).evenness, null);
});

test('months: outages stay empty, BirdNET next to Perch is flagged until vouched for', () => {
  const { rows, idx } = world('2026-01-01', 90, { a: i => (i < 31 || i > 52) && [10, 5], b: i => (i < 31 || i > 52) && [5, 5] }, 59);
  const m = B.months(idx, rows, '2026-01-01', '2026-03-31', null);
  assert.deepEqual(m.map(x => [x.m, x.days, x.perDay]), [['2026-01', 31, 2], ['2026-02', 6, null], ['2026-03', 31, 2]]);
  assert.deepEqual(m.map(x => x.birdnetLow), [false, false, true]);
  assert.equal(m[0].birdnet, 2); assert.ok(m[0].effective < 2);
  assert.equal(B.months(idx, rows, '2026-01-01', '2026-03-31', '2026-02-10 08:00:00')[2].birdnetLow, false);
  assert.equal(m[1].effective, null);
});

test('species: classes, best months, trust', () => {
  const { rows, idx } = world('2026-01-01', 60, { regular: () => 3, frequent: i => i % 5 === 0 && 1, occasional: i => i % 15 === 0 && 1, brief: i => i === 40 && 1 });
  const l = B.species(idx, rows, '2026-01-01', '2026-03-01', new Map([['regular', { confirmed: 1, rejected: 50 }], ['frequent', { confirmed: 0, rejected: 3 }], ['occasional', { confirmed: 0, rejected: 1 }]]));
  assert.deepEqual(l.map(s => [s.sci, s.kind, s.trust]), [['regular', 'regular', 'confirmed'], ['frequent', 'frequent', 'doubted'], ['occasional', 'occasional', 'few'], ['brief', 'brief', 'unheard']]);
  assert.deepEqual(l[0].md.slice(0, 3), [31, 28, 1]);
  assert.deepEqual(B.recordedMonths(idx, '2026-01-01', '2026-03-01').slice(0, 4), [31, 28, 1, 0]);
  assert.equal(B.species(idx, rows, '2026-01-01', '2026-01-05')[0].kind, null, 'five days sort nobody');
});

test('turnover: settled species only, nothing said across a detector change', () => {
  const { rows, idx } = world('2026-01-01', 90, { always: () => 1, leaves: i => i < 31 && 1, arrives: i => i >= 31 && 1, passes: i => (i === 35 || i === 36) && 1 }, 59);
  const t = B.turnover(idx, rows, '2026-01-01', '2026-03-31');
  assert.deepEqual(t.map(x => [x.prev, x.m, x.same]), [['2026-02', '2026-03', false], ['2026-01', '2026-02', true]]);
  assert.deepEqual(B.turnover(idx, rows, '2026-01-01', '2026-03-31', ['2026-02-20']).map(x => x.settings), ['2026-02-20', '2026-02-20']);
  assert.equal(t[1].settings, null);
  assert.deepEqual([t[1].gained.map(s => s.sci), t[1].lost.map(s => s.sci), t[1].both, t[1].similar], [['arrives'], ['leaves'], 1, 50]);
});

test('tree: largest first, unclassified last', () => {
  const tax = { a: { o: 'P', f: 'x' }, b: { o: 'P', f: 'y' }, c: { o: 'P', f: 'y' }, d: { o: 'Q', f: 'z' }, e: {} };
  const t = B.tree(Object.keys(tax).map(sci => ({ sci })), s => tax[s], f => f.toUpperCase());
  assert.deepEqual(t.map(o => [o.key, o.species]), [['P', 3], ['Q', 1], ['', 1]]);
  assert.deepEqual(t[0].families.map(f => [f.name, f.species]), [['Y', ['b', 'c']], ['X', ['a']]]);
});

function station() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence REAL, Model, File_Name, Audio_Purged_At);
    CREATE TEMP VIEW active_detections AS SELECT * FROM detections;`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)');
  for (let i = 0; i < 40; i++) {
    const d = localDateOffset(-i);
    // One hour of 30 rows weighs one hour.
    for (let k = 0; k < 30; k++) ins.run(d, `06:${String(k).padStart(2, '0')}:00`, 'Passer domesticus', 'Moineau domestique', 0.9, PERCH, 'm.mp3');
    for (const h of ['07', '08', '09']) ins.run(d, h + ':00:00', 'Turdus merula', 'Merle noir', 0.9, BN, 'x.mp3');
    ins.run(d, '10:00:00', 'Oriolus oriolus', i % 2 ? 'Loriot dEurope' : "Loriot d'Europe", 0.5, BN, 'l.mp3');
    if (i % 2) ins.run(d, '11:00:00', 'Oriolus oriolus', i % 4 === 1 ? 'Loriot dEurope' : "Loriot d'Europe", 0.8, BN, 'l.mp3');
  }
  const taxonomyDb = new Database(':memory:');
  taxonomyDb.exec(`CREATE TABLE species_taxonomy (sci_name, order_name, family_sci, family_com, ebird_code, taxon_order);
    CREATE TABLE family_translations (family_sci, locale, family_com);
    INSERT INTO species_taxonomy VALUES ('Passer domesticus','Passeriformes','Passeridae','Old World Sparrows','',1),('Turdus merula','Passeriformes','Turdidae','Thrushes','',2),('Oriolus oriolus','Passeriformes','Oriolidae','Orioles','',3);
    INSERT INTO family_translations VALUES ('Passeridae','fr','Moineaux'),('Phylloscopidae','nl','Bladkoning')`);
  return { db, taxonomyDb };
}
function call(ctx, url) {
  require('../server/lib/result-cache').clearAll();
  const res = { writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
  assert.ok(require('../server/routes/biodiversity').handle({ method: 'GET', url }, res, url.split('?')[0], ctx));
  return res;
}

test('GET /api/biodiversity', () => {
  require('../server/routes/groups')._reset();
  const ctx = station(), { status, body: d } = call(ctx, '/api/biodiversity?conf=0.7&lang=fr');
  assert.equal(status, 200);
  assert.equal(d.days, 40); assert.equal(d.species.length, 3, 'a name written two ways is one species');
  assert.equal(d.diversity.total, 40 + 120 + 20, 'hours, not rows');
  assert.equal(d.tree[0].families.find(f => f.key === 'Passeridae').name, 'Moineaux');
  assert.equal(d.tree[0].families.find(f => f.key === 'Turdidae').name, 'Thrushes', 'English when no translation');
  assert.equal(call(ctx, `/api/biodiversity?from=${localDateOffset(-9)}&to=${localDateOffset(-5)}`).body.days, 5);
  assert.equal(call(ctx, '/api/biodiversity?lang=<x>').status, 200);
  assert.equal(familyNames(ctx.taxonomyDb, 'nl').Phylloscopidae, 'Boszangers');
  assert.deepEqual(familyNames(ctx.taxonomyDb, 'en'), {}); assert.deepEqual(familyNames(null, 'fr'), {});
});

test('the page: no SQL, no 1900, every function and text given', () => {
  const html = read('public/biodiversity.html');
  assert.doesNotMatch(html, /toISOString|echarts|birdQuery|SELECT |1900|v-html/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => !['var', 'encodeURIComponent', 'rgba'].includes(f) && !new RegExp('\\b' + f + '\\b').test(ret)), []);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const [, k] of html.matchAll(/'((?:bd|ql|gp|cmp|st)_[a-z0-9A-Z_]*[a-z0-9A-Z])'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const k of ['regular', 'frequent', 'occasional', 'brief']) assert.ok(d['bd_k_' + k] && d[`bd_k_${k}_sub`]);
    for (const k of ['confirmed', 'doubted', 'few', 'unheard']) assert.ok(d['bd_t_' + k]);
    for (const k of ['effective', 'perDay']) assert.ok(d['bd_m_' + k] && d[`bd_m_${k}_hint`]);
    for (const k of ['share', 'month', 'name']) assert.ok(d['bd_sort_' + k]);
    for (const k of ['gained', 'lost']) assert.ok(d['bd_' + k] && d[`bd_${k}_one`]);
    assert.match(d.bd_eff, /§/); assert.ok(d.order_Passeriformes);
  }
});
