'use strict';
/**
 * Compare (1.102.0): two species heard within 5 seconds, against chance;
 * moments to listen to; hours as days; confidence per detector; the
 * station's own pairs; one call; every template function given.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const cmp = require('../server/lib/compare');
const { _addDays: add } = require('../server/lib/trends');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';
const day = d => cmp.secs(d, '00:00:00') / cmp.DAY;
const days = (from, n) => Array.from({ length: n }, (_, i) => add(from, i));

test('one song with two names is far more than chance', () => {
  const D = days('2026-05-01', 30), rec = new Set(D.map(day));
  // The common one at a different minute each day; the rare one 2 s after it.
  const A = D.map((d, i) => cmp.secs(d, `06:${String(i).padStart(2, '0')}:00`));
  const B = A.map(t => t + 2).concat(D.map(d => cmp.secs(d, '12:00:00'))).sort((x, y) => x - y);
  const g = cmp.together(A, B, rec);
  assert.equal(g.verdict, 'more');
  assert.equal(g.rarer, 'a');
  assert.equal(g.observed, 30); assert.equal(g.days, 30); assert.equal(g.expected, 0);
  assert.equal(g.share, 100); assert.equal(g.sameSecond, 0);
  assert.equal(cmp.together(A, A.concat([A[29] + 90]), rec).sameSecond, 30, 'both names on the same clip');
  assert.equal(cmp.together(B, A, rec).rarer, 'b', 'measured on the rarer, whichever side');
});

test('two species busy at the same time every day are together by chance', () => {
  const D = days('2026-05-01', 30), rec = new Set(D.map(day));
  const A = D.map(d => cmp.secs(d, '06:00:00')), B = D.map(d => cmp.secs(d, '06:00:03'));
  const g = cmp.together(A, B, rec);
  assert.equal(g.observed, 30); assert.equal(g.expected, 30);
  assert.equal(g.verdict, 'chance');
});

test('days not recorded do not lower what chance gives', () => {
  const D = days('2026-05-01', 30).filter((d, i) => i % 2 === 0), rec = new Set(D.map(day));
  const A = D.map(d => cmp.secs(d, '06:00:00')).concat(D.map(d => cmp.secs(d, '07:00:00'))).sort((x, y) => x - y);
  const g = cmp.together(A, A.map(t => t + 1).concat([A[A.length - 1] + 50]), rec);
  assert.equal(g.expected, 30, 'only the neighbouring days recorded count');
});

test('almost never, and too little data', () => {
  const D = days('2026-05-01', 30), rec = new Set(D.map(day));
  const A = D.map(d => cmp.secs(d, '06:00:00')), B = D.map(d => cmp.secs(d, '18:00:00'));
  assert.equal(cmp.together(A, B, rec).verdict, 'rarely');
  assert.equal(cmp.together(A.slice(0, 19), B, rec).verdict, 'few');
  assert.equal(cmp.together([], B, rec).verdict, 'few');
  // A burst on one day is not a habit.
  const burst = Array.from({ length: 25 }, (_, i) => cmp.secs('2026-05-03', '09:00:00') + i * 60);
  assert.equal(cmp.together(burst, burst.map(t => t + 1).concat([burst[24] + 500]), rec).verdict, 'rarely');
});

const row = (d, t, k, m = BN) => ({ d, t, k, m, f: 'x.mp3', T: cmp.secs(d, t) });

test('moments: the surest, one per 10 minutes, latest first', () => {
  const a = [row('2026-05-01', '06:00:00', .9), row('2026-05-01', '06:04:00', .95), row('2026-05-02', '06:00:00', .7)];
  const b = [row('2026-05-01', '06:00:03', .8), row('2026-05-01', '06:04:02', .9), row('2026-05-02', '06:00:04', .6), row('2026-05-02', '06:00:06', .9)];
  const m = cmp.moments(a, b);
  assert.deepEqual(m.map(x => [x.a.d, x.a.t, x.b.t, x.gap]), [['2026-05-02', '06:00:00', '06:00:04', 4], ['2026-05-01', '06:04:00', '06:04:02', 2]]);
});

test('hours count days, confidence is per detector from 50 %', () => {
  const h = cmp.hours([row('2026-05-01', '06:00:00', .9), row('2026-05-01', '06:30:00', .9), row('2026-05-02', '07:00:00', .9)]);
  assert.equal(h.days, 2); assert.equal(h.share[6], 50); assert.equal(h.share[7], 50);
  const c = cmp.confidence([row('2026-05-01', '06:00:00', .55), row('2026-05-01', '06:00:00', 1), row('2026-05-01', '06:00:00', .5, PERCH)], m => (/^perch/.test(m) ? 'perch' : 'birdnet'));
  assert.deepEqual([c.birdnet.bins[1], c.birdnet.bins[9], c.birdnet.n], [50, 50, 2]);
  assert.equal(c.perch.bins[0], 100);
});

function station() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
    CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
    CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  days('2026-04-01', 30).forEach((d, i) => {
    const m = String(i).padStart(2, '0');
    ins.run(d, `06:${m}:00`, 'Phylloscopus collybita', 'Pouillot véloce', 0.95, BN, `v${i}.mp3`);
    ins.run(d, `12:00:00`, 'Phylloscopus collybita', 'Pouillot véloce', 0.9, BN, `w${i}.mp3`);
    ins.run(d, `06:${m}:03`, 'Phylloscopus trochilus', 'Pouillot fitis', i % 2 ? 0.8 : 0.6, PERCH, `f${i}.mp3`);
    ins.run(d, `22:00:00`, 'Strix aluco', 'Chouette hulotte', 0.9, BN, `c${i}.mp3`);
  });
  db.prepare("INSERT INTO vdb.validations VALUES ('2026-04-02','06:01:03','Phylloscopus trochilus','rejected','','')").run();
  db.exec("INSERT INTO rejected_rows SELECT rowid FROM detections WHERE Date='2026-04-02' AND Sci_Name='Phylloscopus trochilus'");
  return db;
}
function call(db, url) {
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    try {
      if (!require('../server/routes/compare').handle({ method: 'GET', url }, res, url.split('?')[0], { db, JSON_CT: {} })) reject(new Error('not handled'));
    } catch (e) { reject(e); }
  });
}

test('GET /api/compare: low confidences count for being together, not in the figures', async () => {
  require('../server/lib/result-cache').clearAll();
  const db = station();
  const { status, body } = await call(db, '/api/compare?a=Phylloscopus%20collybita&b=Phylloscopus%20trochilus&conf=0.7');
  assert.equal(status, 200);
  assert.equal(body.together.verdict, 'more');
  assert.equal(body.together.n, 29, 'the rejected one is left out');
  assert.equal(body.b.stored, 29); assert.equal(body.b.detections, 14, '15 above the threshold, one rejected');
  assert.deepEqual(body.b.validations, { confirmed: 0, rejected: 1, doubtful: 0 });
  assert.equal(body.recorded, 30);
  assert.equal(body.moments.length, 12);
  assert.ok(body.moments.every(m => m.a.file && m.b.file && Math.abs(m.gap) <= 5));
  assert.equal(body.a.weeks.years[0].weeks.length, 52);
  const may = await call(db, '/api/compare?a=Phylloscopus%20collybita&b=Phylloscopus%20trochilus&from=2026-04-20&to=2026-04-25');
  assert.equal(may.body.together.verdict, 'few');
  assert.equal((await call(db, '/api/compare?a=Pica%20pica&b=Pica%20pica')).status, 400);
  assert.equal((await call(db, '/api/compare?a=Pica%20pica')).status, 400);
});

test('GET /api/compare/pairs: the pairs of this station', async () => {
  require('../server/routes/compare')._reset();
  const { body } = await call(station(), '/api/compare/pairs');
  assert.deepEqual(body.pairs.map(p => [p.a, p.b]), [['Phylloscopus collybita', 'Phylloscopus trochilus']]);
  assert.equal(body.pairs[0].comB, 'Pouillot fitis');
});

test('the page: one call, readable charts, every template function given', () => {
  const html = read('public/compare.html');
  assert.match(html, /\/compare\?\$\{qs\}/);
  assert.match(html, /chartDefaults\(\)/);
  assert.doesNotMatch(html, /color: 'var\(--/, 'a canvas does not read CSS variables');
  assert.doesNotMatch(html, /pearson|toISOString|%W/);
  assert.match(html, /blur-fill/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  const missing = [...called].filter(f => f !== 'var' && !new RegExp('\\b' + f + '\\b').test(ret));
  assert.deepEqual(missing, []);
  assert.doesNotMatch(read('public/js/bird-queries.js'), /compareIdentity|compareConfidenceHist/);
  assert.match(read('public/weather.html'), /wx_fc_note_rain_one/);
});
