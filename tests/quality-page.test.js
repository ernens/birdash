'use strict';
/**
 * Quality (1.104.0): reliability from random listens, weighted by what the
 * station keeps; what a threshold loses; species to review; counters given
 * since they exist; a balanced, blind draw; every template function given.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const Q = require('../server/lib/quality');
const { localDateOffset, localDateStr } = require('../server/lib/local-date');
const { _addDays: add } = require('../server/lib/trends');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';
const many = (n, right, det, k, at = 0) => Array.from({ length: n }, (_, i) => ({ det, k, ok: i < right, date: '2026-05-01', at: at + i }));

test('the interval widens when there are few listens', () => {
  const few = Q.wilson(0.7, 10), lot = Q.wilson(0.7, 1000);
  assert.ok(few.hi - few.lo > 45); assert.ok(lot.hi - lot.lo < 7);
  assert.equal(Q.wilson(1, 8).hi, 100); assert.ok(Q.wilson(1, 8).lo < 70, '8 out of 8 is not certainty');
  assert.equal(Q.wilson(0.5, 0), null);
});

test('each cell weighs what the station keeps, not what was listened to', () => {
  // As many listens of each; the station keeps nine times more Perch.
  const l = [...many(40, 20, 'birdnet', 0.75), ...many(40, 40, 'perch', 0.95)];
  const counts = new Map([['birdnet:2', 100], ['perch:3', 900]]);
  const s = Q.atThreshold(l, counts, 0.7);
  assert.equal(s.both.p, 95); assert.equal(s.birdnet.p, 50); assert.equal(s.perch.p, 100);
  const m = Q.measure(l, counts);
  const at = th => m.by.both.thresholds.find(x => x.th === th);
  assert.equal(at(0.5).kept, 100); assert.equal(at(0.85).p, 100);
  assert.equal(at(0.85).kept, 90); assert.equal(at(0.85).rightKept, 94.7, 'the good BirdNET ones are lost');
  assert.equal(m.cells.find(c => c.det === 'birdnet' && c.slice === 2).ok, 20);
  assert.equal(m.by.birdnet.covered, 100);
});

test('rounds of listens are split by a break of two weeks; quotas go down', () => {
  const day = 86400, r = Q.rounds([...many(5, 5, 'perch', 0.9, 0), ...many(3, 3, 'perch', 0.9, 20 * day), ...many(2, 2, 'perch', 0.9, 25 * day)]);
  assert.deepEqual(r.map(x => x.length), [5, 5]);
  const counts = new Map([['birdnet:1', 100], ['perch:3', 900]]), sum = m => [...m.values()].reduce((a, b) => a + b, 0);
  const q = Q.quotas([], counts);
  assert.equal(sum(q), Q.DRAW); assert.equal(q.get('perch:0'), Q.PER_CELL, 'a few everywhere');
  assert.ok(q.get('perch:3') > 20, 'most where the station keeps most');
  assert.equal(Q.quotas(many(3, 3, 'perch', 0.55), counts).get('perch:0'), Q.PER_CELL - 3);
  assert.equal(Q.quotas(many(30, 3, 'birdnet', 0.65), counts).get('birdnet:1'), 0);
});

test('species: rejected more often than not, or never listened to', () => {
  const sp = [['raven', 300], ['blackbird', 900], ['crow', 50], ['rare', 5], ['once', 40]].map(([sci, n]) => ({ sci, n }));
  const c = (confirmed, rejected, randomRight = 0, randomWrong = 0) => ({ confirmed, rejected, randomRight, randomWrong });
  sp.push({ sci: 'whitethroat', n: 420 }, { sci: 'magpie', n: 700 });
  const r = Q.toReview(sp, new Map([['raven', c(0, 33, 0, 8)], ['blackbird', c(65, 93, 65, 1)], ['once', c(0, 2)], ['whitethroat', c(4, 104, 4, 8)], ['magpie', c(3, 24, 3, 0)]]));
  assert.deepEqual(r.doubted.map(s => s.sci), ['raven', 'whitethroat'], 'suspicious clips rejected do not make the Blackbird doubtful; most likely wrong first');
  assert.deepEqual(r.doubted.map(s => s.wrong), [300, 280]);
  assert.deepEqual(r.never.map(s => s.sci), ['crow'], 'two listens are too few to doubt, but it was listened to');
});

test('days and weeks: an outage is empty, the first partial count is left out', () => {
  const days = new Map([['2026-05-01', { birdnet: 1, perch: 3 }], ['2026-05-03', { birdnet: 2, perch: 0 }]]);
  const files = { by: new Map([['2026-05-01', 960], ['2026-05-03', 1920]]), first: '2026-05-01', today: '2026-05-04' };
  const b = Q.buckets('2026-05-01', '2026-05-04', days, files, 1920, add);
  assert.equal(b.step, 1);
  assert.deepEqual(b.list.map(x => [x.days, x.recorded]), [[1, 50], [0, 0], [1, 100], [0, null]], 'today is not over');
  files.by.delete('2026-05-01');
  assert.equal(Q.buckets('2026-05-01', '2026-05-04', days, files, 1920, add).list[0].recorded, null, 'detections without a count: unknown, not zero');
  assert.equal(Q.buckets('2025-01-01', '2026-01-01', days, files, 1920, add).step, 7);
});

function station(withAgreement = true) {
  const db = new Database(':memory:'), today = localDateStr();
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence REAL, Model, File_Name, Audio_Purged_At);
    CREATE TABLE quality_events (Date TEXT, Hour INTEGER, cross_confirm_rejected INTEGER, privacy_dropped INTEGER, dog_dropped INTEGER, dog_cooldown_skipped INTEGER, throttle_dropped INTEGER, files_processed INTEGER);
    CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
    CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)');
  const val = db.prepare("INSERT INTO vdb.validations VALUES (?,?,?,?,?,datetime('now','-1 day'))");
  for (let i = 0; i < 40; i++) {
    const d = localDateOffset(-(i % 10)), t = `06:${String(i).padStart(2, '0')}:00`;
    ins.run(d, t, 'Turdus merula', 'Merle noir', [0.55, 0.65, 0.75, 0.95][i % 4], i % 8 < 4 ? BN : PERCH, `m${i}.mp3`);
    ins.run(d, t, 'Corvus corax', 'Grand Corbeau', 0.9, PERCH, `k${i}.mp3`);
    if (i < 24) val.run(d, t, 'Turdus merula', i < 20 ? 'confirmed' : 'rejected', 'calibration');
    if (i < 3) val.run(d, t, 'Corvus corax', 'rejected', '');
  }
  const ev = db.prepare('INSERT INTO quality_events VALUES (?,?,?,0,0,0,?,?)');
  for (let i = 0; i < 9; i++) ev.run(localDateOffset(-i), 6, i < 2 ? 5 : 0, 10, 1920);
  if (withAgreement) db.exec(`CREATE TABLE quality_agreement (Date TEXT, Sci_Name TEXT, confirmed INTEGER, unconfirmed INTEGER, sure_heard INTEGER, sure_alone INTEGER);
    INSERT INTO quality_agreement VALUES ('${today}', 'Corvus corax', 2, 18, 1, 9), ('${today}', 'Pica pica', 1, 1, 0, 0)`);
  return { db, JSON_CT: {}, parseBirdnetConf: async () => ({ RECORDING_LENGTH: '45', NOISY_THROTTLE_ENABLED: '1', THROTTLE_COOLDOWN_SECONDS: '300' }) };
}
function call(ctx, url) {
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    if (!require('../server/routes/quality').handle({ method: 'GET', url }, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
  });
}

test('GET /api/quality', async () => {
  require('../server/lib/result-cache').clearAll();
  const { status, body: q } = await call(station(), '/api/quality?conf=0.7');
  assert.equal(status, 200);
  assert.equal(q.reliability.rounds.length, 1); assert.equal(q.reliability.rounds[0].n, 24);
  assert.equal(q.reliability.target, 64); assert.ok(q.reliability.done > 15 && q.reliability.done <= 24);
  assert.deepEqual(q.species.doubted.map(s => s.sci), ['Corvus corax']);
  assert.ok(q.species.doubted[0].best.file);
  assert.equal(q.agreement.unconfirmed, 19); assert.deepEqual(q.agreement.species.map(s => s.com), ['Grand Corbeau']);
  assert.equal(q.chain.counters.files.since, null);
  assert.equal(q.chain.counters.unconfirmed.since, localDateOffset(-1), 'a later counter says since when');
  assert.equal(q.chain.counters.paused.perDay, 10); assert.equal(q.rules.pause, 300);
  assert.equal(q.days.list.length, 10);
});

test('without the engine counters the page still answers', async () => {
  require('../server/lib/result-cache').clearAll();
  const ctx = station(false); ctx.db.exec('DROP TABLE quality_events; DELETE FROM vdb.validations');
  const { status, body: q } = await call(ctx, '/api/quality');
  assert.equal(status, 200); assert.equal(q.chain, null); assert.equal(q.agreement.since, null); assert.deepEqual(q.reliability.rounds, []);
});

test('the draw: balanced, playable, never one already listened to', async () => {
  const ctx = station();
  ctx.db.exec("UPDATE detections SET Audio_Purged_At = 1 WHERE File_Name = 'm39.mp3'");
  const { body } = await call(ctx, '/api/quality/random-sample?balanced=1&days=30&shape=review');
  const done = new Set(ctx.db.prepare("SELECT date || time || sci_name FROM vdb.validations").pluck().all());
  assert.ok(body.flagged.length > 8);
  assert.ok(body.flagged.every(d => !done.has(d.date + d.time + d.sci_name) && d.file_name !== 'm39.mp3' && d.validation === 'unreviewed'));
  const cells = {}; for (const d of body.flagged) { const c = Q.cellOf(/^perch/.test(d.model) ? 'perch' : 'birdnet', d.confidence); cells[c] = (cells[c] || 0) + 1; }
  assert.ok(Object.values(cells).every(n => n <= Q.DRAW - 7 * Q.PER_CELL));
  assert.equal((await call(ctx, '/api/quality/random-sample?n=3')).body.sample.length, 3);
});

test('the pages: blind draw, no English jargon, every template function given', () => {
  const html = read('public/quality.html'), rv = read('public/review.html');
  assert.match(rv, /balanced=1/); assert.match(rv, /confidence: calibrationMode \? null/);
  assert.match(rv, /<span v-if="!calibrationMode" class="conf-badge rv-conf"/);
  assert.doesNotMatch(html, /toISOString|<canvas|🎤|🤫/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => !['var', 'encodeURIComponent'].includes(f) && !new RegExp('\\b' + f + '\\b').test(ret)), []);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    assert.match(d.ql_head, /§/);
    for (const [, k] of html.matchAll(/'(ql_[a-z0-9_]*[a-z0-9])'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const k of ['files', 'voice', 'dog', 'unconfirmed', 'paused']) assert.ok(d['ql_ch_' + k]);
    for (const k of ['doubted', 'never', 'doubted_hint', 'never_hint']) assert.ok(d['ql_sp_' + k]);
  }
  assert.doesNotMatch(JSON.stringify(Object.entries(JSON.parse(read('public/i18n/fr.json'))).filter(([k]) => k.startsWith('ql_'))), /baseline|backlog|proxy|throttle|timeline|\bhits\b/i);
});
