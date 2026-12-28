'use strict';
/**
 * Models (1.105.0): the two detectors compared only since they are counted
 * alike, by days a species was heard; clips for the species of one alone;
 * the settings journal; every template function given.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const M = require('../server/lib/models-compare');
const { localDateOffset } = require('../server/lib/local-date');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';
const row = (At, Kind, Changed, Settings = {}) => ({ At, Kind, Changed: JSON.stringify(Changed), Settings: JSON.stringify(Settings) });

test('compared since the last change that favours one detector', () => {
  const start = row('2026-12-01 10:00:00', 'start', []);
  assert.equal(M.since(M.journal([])), null, 'an older engine: nothing vouches for the days before');
  assert.deepEqual(M.since(M.journal([start])), { at: '2026-12-01 10:00:00', why: [] });
  const l = M.journal([row('2026-12-09 08:00:00', 'change', ['pause'], { pause: 60 }), row('2026-12-05 08:00:00', 'change', ['perch_confidence', 'overlap'], { perch_confidence: 0.6, pause: 300 }), start,
    row('2026-12-10 08:00:00', 'change', ['perch_names'], { pause: 60 })]);
  assert.deepEqual(M.since(l), { at: '2026-12-05 08:00:00', why: ['perch_confidence'] }, 'the pause acts on both alike, the names on a few species');
  assert.equal(M.namesAt(l), '2026-12-10 08:00:00');
  assert.deepEqual(l[2].changes, [{ key: 'pause', from: 300, to: 60 }], 'values when both are known');
  assert.deepEqual(l[1].changes[0], { key: 'perch_confidence' });
  assert.deepEqual(M.journal([{ At: 'x', Kind: 'change', Changed: 'nonsense', Settings: '' }])[0].changes, []);
});

test('species by days heard, and what a species of one detector is worth', () => {
  const r = (sci, p, d, n, low = 0) => ({ sci, com: sci, det: p ? 'perch' : 'birdnet', d, n, low });
  const l = M.species([r('merle', 0, 'd1', 1), r('merle', 1, 'd1', 40), r('merle', 1, 'd2', 30), r('merle', 0, 'd3', 1),
    r('corbeau', 1, 'd1', 5), r('corbeau', 1, 'd2', 5), r('tarin', 1, 'd2', 1), r('tarin', 0, 'd2', 0, 2), r('grive', 0, 'd1', 2), r('grive', 0, 'd3', 1), r('pic', 1, 'd1', 0, 3)],
  new Map([['corbeau', { confirmed: 0, rejected: 33 }]]));
  const by = Object.fromEntries(l.map(s => [s.sci, s]));
  assert.deepEqual([by.merle.days, by.merle.daysBoth, by.merle.only.birdnet, by.merle.only.perch, by.merle.kind], [3, 1, 1, 1, 'both']);
  assert.deepEqual([by.corbeau.kind, by.corbeau.checks.rejected, by.corbeau.once], ['perch', 33, false]);
  assert.deepEqual([by.tarin.once, by.tarin.below], [true, true]);
  assert.deepEqual([by.grive.kind, by.grive.once, by.grive.below], ['birdnet', false, false]);
  assert.equal(by.pic, undefined, 'never above the threshold: not kept');
  assert.equal(l[0].sci, 'merle');
});

test('service and confidences', () => {
  const ph = [{ kind: 'birdnet', from: 'a' }, { kind: 'birdnet+perch', from: 'b' }, { kind: 'birdnet', from: 'c' }, { kind: 'birdnet+perch', from: 'd' }];
  assert.equal(M.serviceSince(ph, 'perch'), 'd'); assert.equal(M.serviceSince(ph, 'birdnet'), 'a'); assert.equal(M.serviceSince([], 'perch'), null);
  assert.deepEqual(M.histogram([{ det: 'perch', b: 9, n: 3 }, { det: 'perch', b: 10, n: 1 }, { det: 'perch', b: 5, n: 4 }]).perch, [0, 0, 0, 0, 0, 50, 0, 0, 0, 50]);
});

function station(journal) {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence REAL, Model, File_Name, Audio_Purged_At);
    CREATE TEMP VIEW active_detections AS SELECT d.rowid, d.* FROM detections d;`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)');
  for (let i = 0; i < 20; i++) {
    const d = localDateOffset(-i);
    ins.run(d, '08:00:00', 'Turdus merula', 'Merle noir', 0.9, PERCH, `p${i}.mp3`);
    ins.run(d, '09:00:00', 'Turdus merula', 'Merle noir', 0.8, BN, `b${i}.mp3`);
    ins.run(d, '07:00:00', 'Corvus monedula', 'Choucas des tours', 0.9, BN, `c${i}.mp3`);
    if (i > 5) ins.run(d, '06:00:00', 'Pica pica', 'Pie bavarde', 0.9, BN, `k${i}.mp3`);
    if (i < 2) ins.run(d, '12:00:00', 'Corvus corax', 'Grand Corbeau', 0.95, PERCH, `x${i}.mp3`);
  }
  if (journal) {
    db.exec('CREATE TABLE engine_settings (At TEXT PRIMARY KEY, Kind TEXT, Changed TEXT, Settings TEXT)');
    for (const r of journal) db.prepare('INSERT INTO engine_settings VALUES (@At, @Kind, @Changed, @Settings)').run(r);
  }
  return { db, parseBirdnetConf: async () => ({ RECORDING_LENGTH: '45', MODEL: BN, SECONDARY_MODEL: PERCH, DUAL_MODEL_ENABLED: '1', DUAL_CONFIRM_ENABLED: '1', BIRDNET_CONFIDENCE: '0.55', PERCH_CONFIDENCE: '0.5' }) };
}
function call(ctx, url) {
  process.env.BIRDENGINE_STATUS = '/nonexistent';
  require('../server/lib/result-cache').clearAll();
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    if (!require('../server/routes/models-compare').handle({ method: 'GET', url }, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
  });
}

test('GET /api/models/compare: from the change on, to the minute', async () => {
  const cut = localDateOffset(-4) + ' 08:30:00', names = localDateOffset(-1) + ' 06:30:00';
  const ctx = station([row(cut, 'change', ['perch_range']), row(names, 'change', ['perch_names'])]);
  const { status, body: d } = await call(ctx, '/api/models/compare?conf=0.7');
  assert.equal(status, 200);
  assert.deepEqual(d.engines.map(e => [e.det, e.min, e.seconds, e.since]), [['birdnet', 0.55, null, localDateOffset(-19)], ['perch', 0.5, null, localDateOffset(-19)]]);
  assert.equal(d.alone, 0.85);
  assert.equal(d.compare.at, cut); assert.equal(d.compare.cut, true); assert.equal(d.compare.days, 5); assert.equal(d.compare.names, names);
  const by = Object.fromEntries(d.compare.species.map(s => [s.sci, s]));
  assert.deepEqual([by['Turdus merula'].perch.n, by['Turdus merula'].birdnet.n, by['Turdus merula'].kind], [4, 5, 'both'], 'the 08:00 of the first day is before the change');
  assert.equal(by['Corvus monedula'].birdnet.n, 2, 'counted since Perch knows its name');
  assert.equal(by['Pica pica'], undefined, 'heard only before the change');
  assert.equal(by['Corvus corax'].best.file, 'x0.mp3'); assert.equal(by['Turdus merula'].best, undefined);
  assert.equal(d.settings.length, 2); assert.equal(d.checks, null);
});

test('the end date is honoured; a change after it leaves nothing to compare', async () => {
  const ctx = station([row(localDateOffset(-15) + ' 00:00:00', 'start', [])]);
  const { body: d } = await call(ctx, `/api/models/compare?conf=0.7&from=${localDateOffset(-9)}&to=${localDateOffset(-8)}`);
  assert.equal(d.compare.days, 2); assert.equal(d.compare.cut, false); assert.equal(d.days.list.length, 2);
  assert.equal((await call(ctx, `/api/models/compare?from=${localDateOffset(-19)}&to=${localDateOffset(-17)}`)).body.compare, null);
  assert.equal((await call(station(null), '/api/models/compare')).body.compare, null, 'no journal, no comparison');
});

test('both ways of the agreement, each with the day it starts', async () => {
  const ctx = station([row(localDateOffset(-3) + ' 00:00:00', 'start', [])]);
  ctx.db.exec(`CREATE TABLE quality_agreement (Date TEXT, Sci_Name TEXT, confirmed INTEGER, unconfirmed INTEGER, sure_heard INTEGER, sure_alone INTEGER, bn_heard INTEGER, bn_faint INTEGER, bn_alone INTEGER);
    INSERT INTO quality_agreement VALUES ('${localDateOffset(-2)}', 'Turdus merula', 5, 1, 4, 0, 0, 0, 0), ('${localDateOffset(-1)}', 'Turdus merula', 0, 0, 0, 0, 7, 2, 3), ('${localDateOffset(-1)}', 'Corvus corax', 0, 0, 0, 2, 0, 0, 1)`);
  const { body: { checks: c } } = await call(ctx, '/api/models/compare');
  assert.deepEqual([c.secondBoth, c.secondAlone, c.firstBoth, c.firstAlone], [9, 3, 9, 4]);
  assert.deepEqual([c.sinceSecond, c.sinceFirst], [localDateOffset(-2), localDateOffset(-1)]);
  assert.deepEqual(c.species.map(s => s.com), ['Merle noir']);
});

test('the page: every template function and text given, the old address leads here', () => {
  const html = read('public/models.html');
  assert.doesNotMatch(html, /toISOString|<canvas/);
  assert.match(read('public/stats.html'), /tab'\) === 'models'\) location\.replace\('models\.html'\)/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => !['var', 'encodeURIComponent'].includes(f) && !new RegExp('\\b' + f + '\\b').test(ret)), []);
  const snapshot = read('engine/engine.py').split('def _settings_snapshot')[1].split('def _note_settings')[0];
  const keys = [...snapshot.matchAll(/^ {12}"([a-z_]+)":/gm)].map(m => m[1]);
  assert.ok(keys.length >= 15);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const [, k] of html.matchAll(/'((?:mo|ql|cmp|st)_[a-z0-9_]*[a-z0-9])'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const k of [...keys, 'pause_shared', 'perch_range']) assert.ok(d['mo_k_' + k], `${l} mo_k_${k}`);
    for (const g of ['confirmed', 'refuted', 'once', 'below']) assert.ok(d['mo_tag_' + g] && d[`mo_tag_${g}_tip`], `${l} ${g}`);
    for (const g of ['all', 'both']) assert.ok(d['mo_kind_' + g]);
  }
});
