'use strict';
/**
 * Statistics (1.99.0): one call to /api/trends; the days recorded are the
 * days the station recorded; figures by scientific name; model phases and
 * outages shown with the activity; year by year, species per month, year
 * lists and species rising or falling on presence; the confidence
 * histogram per model in the Models tab.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const trends = require('../server/lib/trends');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const add = trends._addDays;

const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';

/** Two years: BirdNET alone, then BirdNET + Perch from 2026-03-20 (a one-day
 *  trial on 2026-03-10), a 10-day outage in August 2026. */
function rows() {
  const out = [];
  const push = (d, s, c, m, n, conf = 0.8) => out.push({ d, s, c, m, n, sc: conf * n, mx: conf });
  for (let d = '2025-01-01'; d <= '2026-12-20'; d = add(d, 1)) {
    if (d >= '2026-08-05' && d <= '2026-08-14') continue;
    const perch = d >= '2026-03-20' || d === '2026-03-10';
    push(d, 'Turdus merula', 'Merle noir', BN, 10);
    if (perch) push(d, 'Turdus merula', 'Merle noir', PERCH, 30);
    // An owl heard on few days before Perch, on most days after.
    const k = Number(d.slice(8, 10));
    if (perch ? k % 2 === 0 : k === 1) push(d, 'Strix aluco', 'Chouette hulotte', perch ? PERCH : BN, 2);
    // The same oriole under two spellings, the newer one right.
    if (d.slice(5, 7) === '05') push(d, 'Oriolus oriolus', d < '2026-01-01' ? 'Loriot dEurope' : 'Loriot d\'Europe', BN, 1, 0.9);
  }
  push('2026-11-03', 'Bombycilla garrulus', 'Jaseur boréal', BN, 3, 0.99);
  return out;
}

test('phases and outages: a short trial does not make a phase', () => {
  const h = trends.history(trends.index(rows()));
  assert.deepEqual(h.phases.map(p => [p.kind, p.from]), [['birdnet', '2025-01-01'], ['birdnet+perch', '2026-03-20']]);
  assert.deepEqual(h.phases[0].models, [BN], 'the one-day trial does not name the first phase');
  assert.deepEqual(h.outages, [{ from: '2026-08-05', to: '2026-08-14', days: 10 }]);
  assert.equal(h.changes.length, 1);
  assert.equal(h.cleanFrom, undefined, 'no promised date');
});

test('the period: days recorded are real days, species by scientific name', () => {
  const idx = trends.index(rows());
  const h = trends.history(idx);
  const p = trends.period(idx, h, '2026-07-01', '2026-08-31', { today: '2026-12-20' });
  assert.equal(p.kpis.days, 62 - 10, 'the outage is not counted');
  assert.equal(p.resolution, 'daily');
  assert.equal(p.kpis.perDay, Math.round(p.kpis.total / p.kpis.days));
  assert.deepEqual(p.notes.outages.map(o => o.days), [10]);
  assert.equal(p.notes.changes.length, 0);

  const all = trends.period(idx, h, '1900-01-01', '2026-12-20', { today: '2026-12-20' });
  assert.equal(all.from, '2025-01-01', 'the period starts with the station');
  assert.equal(all.resolution, 'monthly');
  const oriole = all.species.filter(s => s.sci === 'Oriolus oriolus');
  assert.equal(oriole.length, 1, 'two spellings, one species');
  assert.equal(oriole[0].com, 'Loriot d\'Europe', 'the newest name wins');
  assert.equal(all.kpis.species, 4);
  const aug = all.series.find(b => b.key === '2026-08');
  assert.equal(aug.cal, 31); assert.equal(aug.days, 21);
  assert.equal(aug.perch, 1);
  assert.equal(all.series.find(b => b.key === '2025-06').perch, 0);
  assert.deepEqual(all.notes.changes.map(c => c.date), ['2026-03-20']);
});

test('records and new species stay inside the period', () => {
  const idx = trends.index(rows());
  const h = trends.history(idx);
  const p = trends.period(idx, h, '2026-06-01', '2026-06-30', { today: '2026-12-20' });
  assert.ok(p.records.maxConf.conf < 99, 'the waxwing of November is not a record of June');
  assert.equal(p.kpis.newSpecies, 0);
  const nov = trends.period(idx, h, '2026-11-01', '2026-11-30', { today: '2026-12-20' });
  assert.equal(nov.records.maxConf.sci, 'Bombycilla garrulus');
  assert.deepEqual(nov.newSpecies.map(s => s.sci), ['Bombycilla garrulus']);
});

test('weeks start on the chosen day', () => {
  const idx = trends.index(rows());
  const h = trends.history(idx);
  const p = trends.period(idx, h, '2026-01-01', '2026-06-30', { today: '2026-12-20', fdow: 1 });
  assert.equal(p.resolution, 'weekly');
  assert.equal(new Date(p.series[1].key + 'T12:00:00Z').getUTCDay(), 1);
  assert.equal(p.series[0].from, '2026-01-01');
});

test('long term: year by year, months, year lists, species trends', () => {
  const idx = trends.index(rows());
  const h = trends.history(idx);
  const L = trends.longTerm(idx, h, '2026-12-20');
  assert.deepEqual(L.yoy.map(y => y.year), ['2025', '2026']);
  const y26 = L.yoy[1];
  assert.equal(y26.perDay.length, 53);
  // Week of 5–11 August 2026 (week 32): only 1 day recorded → empty.
  assert.equal(y26.perDay[31], null);
  assert.equal(y26.perch[40], true); assert.equal(L.yoy[0].perch[40], false);

  const m = L.months.find(x => x.ym === '2026-08');
  assert.equal(m.days, 21); assert.equal(m.cal, 31);

  const yl = L.yearLists.find(x => x.year === '2026');
  assert.equal(yl.total, 4); assert.equal(yl.newForStation, 1);
  assert.equal(yl.steps[yl.steps.length - 1][1], 4);

  const tr = L.trends;
  assert.equal(tr.enough, true);
  assert.equal(tr.crossesModelChange, true);
  assert.deepEqual(tr.changes.map(c => c.date), ['2026-03-20'], 'the warning names the change');
  assert.equal(tr.rising[0].sci, 'Strix aluco');
  assert.ok(tr.rising[0].r1 > tr.rising[0].r0);
  assert.equal(tr.rising[0].spark.length, 36);
  assert.equal(tr.months.length, 36);
  assert.ok(!tr.rising.concat(tr.falling).some(s => s.sci === 'Turdus merula'), 'heard every day: no trend');
});

test('same season a year earlier: only with the same detectors', () => {
  const idx = trends.index(rows());
  const h = trends.history(idx);
  const se = trends.longTerm(idx, h, '2026-12-20').season;
  assert.equal(se.from1, '2026-09-21'); assert.equal(se.from0, '2025-09-21'); assert.equal(se.to0, '2025-12-20');
  assert.equal(se.comparable, false);
  assert.equal(se.reason, 'models');
  assert.deepEqual(se.kinds0, ['birdnet']); assert.deepEqual(se.kinds1, ['birdnet+perch']);
  assert.deepEqual(se.rising, []);

  // BirdNET alone throughout: the season compares, the owl heard more in autumn 2026.
  const bn = rows().filter(r => !/^perch/.test(r.m));
  for (let d = '2026-09-21'; d <= '2026-12-20'; d = add(d, 1)) bn.push({ d, s: 'Bubo bubo', c: 'Grand-duc d\'Europe', m: BN, n: 1, sc: 0.8, mx: 0.8 });
  const i2 = trends.index(bn);
  const s2 = trends.longTerm(i2, trends.history(i2), '2026-12-20').season;
  assert.equal(s2.comparable, true);
  assert.equal(s2.rising[0].sci, 'Bubo bubo');
  assert.equal(s2.rising[0].r0, 0); assert.equal(s2.rising[0].r1, 100);

  assert.equal(trends._yearBefore('2028-02-29'), '2027-02-28');
  assert.equal(trends._yearBefore('2027-03-01'), '2026-03-01');
});

test('not enough history: no species trends', () => {
  const short = rows().filter(r => r.d >= '2026-10-01');
  const idx = trends.index(short);
  const L = trends.longTerm(idx, trends.history(idx), '2026-12-20');
  assert.equal(L.trends.enough, false);
  assert.equal(L.season.comparable, false);
  assert.equal(L.season.reason, 'effort');
});

function station() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
           CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
           CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  ins.run('2026-12-01', '07:10:00', 'Erithacus rubecula', 'Rougegorge familier', 0.9, BN, 'a.mp3');
  ins.run('2026-12-01', '08:20:00', 'Erithacus rubecula', 'Rougegorge familier', 0.8, BN, 'b.mp3');
  ins.run('2026-12-01', '08:25:00', 'Pica pica', 'Pie bavarde', 0.75, BN, 'c.mp3');
  ins.run('2026-12-01', '09:00:00', 'Pica pica', 'Pie bavarde', 0.6, BN, 'd.mp3');
  const r = ins.run('2026-12-02', '09:00:00', 'Grus grus', 'Grue cendrée', 0.95, BN, 'e.mp3');
  db.prepare('INSERT INTO rejected_rows VALUES (?)').run(r.lastInsertRowid);
  return db;
}

function call(db, url) {
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(body) { resolve({ status: this.status, body: JSON.parse(body) }); } };
    const ctx = { db, JSON_CT: { 'Content-Type': 'application/json' } };
    try {
      if (!require('../server/routes/trends').handle({ method: 'GET', url }, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
    } catch (e) { reject(e); }
  });
}

test('GET /api/trends: threshold, rejected detections left out, hours for one day', async () => {
  require('../server/lib/result-cache').clearAll();
  const db = station();
  const { status, body } = await call(db, '/api/trends?from=2026-11-01&to=2026-12-10&conf=0.7');
  assert.equal(status, 200);
  assert.equal(body.period.kpis.total, 3);
  assert.equal(body.period.kpis.species, 2, 'the rejected crane is not counted');
  assert.equal(body.period.kpis.days, 1);
  assert.ok(body.history && body.long);

  const day = await call(db, '/api/trends?from=2026-12-01&to=2026-12-01&conf=0.7');
  assert.equal(day.body.period.resolution, 'hourly');
  assert.deepEqual(day.body.period.series.map(h => [h.key, h.det]), [[7, 1], [8, 2]]);

  const bad = await call(db, '/api/trends?from=x&to=y');
  assert.equal(bad.status, 200, 'bad dates fall back to the last 12 months');
});

test('the page uses /api/trends, opens on 12 months, shows its filters on phones, no emoji', () => {
  const html = read('public/stats.html');
  assert.match(html, /\/trends\?/);
  assert.match(html, /default:'1y'/);
  assert.match(html, /class="det-layout filters-open"/);
  assert.doesNotMatch(html, /&#x1F50A;|🔊|⬇|🏆/u);
  assert.doesNotMatch(html, /FROM active_detections/, 'no SQL from the page any more');
  assert.match(html, /ref="mHistChart"/, 'the confidence histogram is in the Models tab');
  assert.match(html, /data-mode="season"/);
  assert.doesNotMatch(html, /cleanFrom|st_trends_clean/, 'the warning promises no date');
  for (const l of ['fr', 'en', 'de', 'nl']) {
    assert.doesNotMatch(JSON.parse(read(`public/i18n/${l}.json`)).stats_daily_records, /\p{Extended_Pictographic}/u);
  }
  assert.match(read('server/routes/detections.js'), /histogram/);
  assert.match(read('server/server.js'), /routes\/trends/);
});
