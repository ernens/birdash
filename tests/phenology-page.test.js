'use strict';
/**
 * Phenology (1.100.0): weeks on the calendar (week 1 = 1–7 January), days
 * heard over days recorded, weeks not recorded apart from absences, settled
 * arrivals and departures (a stray detection is not an arrival), seasons over
 * the new year, typical year, status, by scientific name.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const trends = require('../server/lib/trends');
const ph = require('../server/lib/phenology');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const add = trends._addDays;
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';

/** A station recording from 2024-03-10 to 2026-12-20, off from 2026-08-04 to
 *  2026-09-17, with Perch from 2026-03-20. */
function station() {
  const rows = [];
  for (let d = '2024-03-10'; d <= '2026-12-20'; d = add(d, 1)) {
    if (d >= '2026-08-04' && d <= '2026-09-17') continue;
    rows.push({ d, s: 'Turdus merula', c: 'Merle noir', m: BN, n: 5, sc: 4, mx: 0.9 });
    if (d >= '2026-03-20') rows.push({ d, s: 'Turdus merula', c: 'Merle noir', m: PERCH, n: 5, sc: 4, mx: 0.9 });
  }
  return trends.index(rows);
}
const recorded = idx => d => idx.days.has(d);

/** A summer visitor: every day from 1 April to 15 September, plus a stray
 *  detection on 2 March 2025. */
function blackcap(idx) {
  const out = [], rec = recorded(idx);
  for (let d = '2024-01-01'; d <= '2026-12-20'; d = add(d, 1)) {
    const md = d.slice(5);
    if (rec(d) && md >= '04-01' && md <= '09-15') out.push({ d, h: 6, m: BN, n: 3 });
  }
  out.push({ d: '2025-03-02', h: 9, m: BN, n: 1 });
  return out;
}

test('weeks follow the calendar', () => {
  assert.equal(ph.weekOf('2025-01-07'), 0);
  assert.equal(ph.weekOf('2025-01-08'), 1);
  assert.equal(ph.weekOf('2024-12-31'), 51, 'the last days go to week 52');
  assert.deepEqual(ph.weekRange(2025, 51), { from: '2025-12-24', to: '2025-12-31' });
  assert.equal(ph.WEEKS, 52);
});

test('days heard over days recorded; not recorded is not absent', () => {
  const idx = station();
  const o = ph.build(idx, blackcap(idx), '2026-12-20');
  const y24 = o.years.find(y => y.year === 2024), y26 = o.years.find(y => y.year === 2026);
  assert.equal(y24.weeks.length, 52);
  assert.equal(y24.weeks[0].state, 'na', 'before the station');
  const aug = y26.weeks[ph.weekOf('2026-08-20')];
  assert.equal(aug.state, 'na', 'the outage');
  const mar25 = o.years.find(y => y.year === 2025).weeks[ph.weekOf('2025-03-02')];
  assert.equal(mar25.heard, 1); assert.equal(mar25.rec, 7);
  const may = y26.weeks[ph.weekOf('2026-05-12')];
  assert.equal(may.heard, 7); assert.equal(may.perch, true);
  assert.equal(o.years.find(y => y.year === 2025).weeks[20].perch, false);
  assert.equal(y26.weeks[51].state, 'future');
});

test('a summer visitor: status, settled arrivals, typical dates', () => {
  const idx = station();
  const o = ph.build(idx, blackcap(idx), '2026-12-20');
  assert.equal(o.status, 'seasonal');
  const s25 = o.seasons.find(s => s.label === '2025');
  assert.equal(s25.arrival.date, '2025-04-01', 'the stray detection of 2 March is not an arrival');
  assert.equal(s25.departure.date, '2025-09-15');
  assert.equal(s25.arrival.unsure, false);
  const s24 = o.seasons.find(s => s.label === '2024');
  assert.equal(s24.arrival.date, '2024-04-01');
  assert.equal(s24.arrival.unsure, false, 'three weeks recorded without it before');
  const s26 = o.seasons.find(s => s.label === '2026');
  assert.equal(s26.departure.date, '2026-08-03', 'the last day before the outage');
  assert.equal(s26.departure.unsure, true, 'the outage follows: the true departure is unknown');
  assert.equal(o.typicalArrival, '04-01'); assert.equal(o.typicalDeparture, '09-15');
  // An early arrival stays early in the median (it once wrapped to the end of the year).
  const early = blackcap(idx).filter(r => !(r.d.startsWith('2026-04') || r.d.startsWith('2026-05')));
  for (let d = '2026-03-12'; d <= '2026-05-31'; d = add(d, 1)) if (idx.days.has(d)) early.push({ d, h: 6, m: BN, n: 3 });
  const e = ph.build(idx, early, '2026-12-20');
  assert.equal(e.seasons.find(s => s.label === '2026').arrival.date, '2026-03-12');
  assert.equal(e.typicalArrival, '04-01', 'median of 1 April, 1 April and 12 March');
  assert.equal(o.slots.indexOf(Math.max(...o.slots)), 1, 'at dawn');
  assert.ok(o.typical[ph.weekOf('2025-06-10')].share > 0.9);
  assert.ok(o.peak);
});

test('the typical year says when in the day, each year counting alike', () => {
  const days = new Map(); for (const y of [2025, 2026]) for (let d = `${y}-01-01`; d <= `${y}-01-07`; d = add(d, 1)) days.set(d, { fam: new Set(['birdnet']) });
  // 2025: ten detections at dusk. 2026: a hundred, by day.
  const rows = [{ d: '2025-01-02', h: 19, m: BN, n: 10 }, { d: '2026-01-02', h: 12, m: BN, n: 60 }, { d: '2026-01-03', h: 5, m: BN, n: 40 }];
  const o = ph.build({ days, first: '2025-01-01', lists: [] }, rows, '2026-12-20');
  assert.deepEqual(o.typical[0].slots, [0, 0.2, 0.3, 0.5], 'the noisy year does not decide alone');
  assert.equal(o.typical[1], null);
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'phenology.html'), 'utf8');
  assert.match(html, /function typColor\(c\) \{[^]*?'hourly'\) return c\.slots \? timeColor\(c\.slots\)/, 'and not the colour of the presence');
});

test('a winter visitor: seasons over the new year', () => {
  const idx = station(), rec = recorded(idx);
  const rows = [];
  for (let d = '2024-03-10'; d <= '2026-12-20'; d = add(d, 1)) {
    const md = d.slice(5);
    if (rec(d) && (md >= '10-20' || md <= '03-15')) rows.push({ d, h: 10, m: BN, n: 2 });
  }
  const o = ph.build(idx, rows, '2026-12-20');
  assert.equal(o.status, 'seasonal');
  const s = o.seasons.find(x => x.label === '2024–25');
  assert.ok(s, o.seasons.map(x => x.label).join(','));
  assert.equal(s.arrival.date, '2024-10-20');
  assert.equal(s.departure.date, '2025-03-15');
  assert.equal(o.typicalArrival, '10-20');
});

test('resident and occasional species', () => {
  const idx = station(), rec = recorded(idx);
  const all = [];
  for (let d = '2024-03-10'; d <= '2026-12-20'; d = add(d, 1)) if (rec(d)) all.push({ d, h: 7, m: BN, n: 4 });
  const r = ph.build(idx, all, '2026-12-20');
  assert.equal(r.status, 'resident', 'the outage is not a gap');
  assert.equal(r.seasons.length, 0);
  const rare = ph.build(idx, [{ d: '2025-05-01', h: 12, m: BN, n: 1 }, { d: '2025-05-09', h: 12, m: BN, n: 1 }], '2026-12-20');
  assert.equal(rare.status, 'rare');
});

function db() {
  const d = new Database(':memory:');
  d.exec(`CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name);
          CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
          CREATE TEMP VIEW active_detections AS SELECT x.* FROM detections x WHERE x.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const ins = d.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  ins.run('2026-12-01', '07:10:00', 'Erithacus rubecula', 'Rougegorge familier', 0.9, BN, 'a.mp3');
  ins.run('2026-12-01', '08:20:00', 'Pica pica', 'Pie bavarde', 0.8, BN, 'b.mp3');
  ins.run('2026-12-02', '08:20:00', 'Pica pica', 'Pie bavarde', 0.8, BN, 'c.mp3');
  return d;
}
function call(d, url) {
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(body) { resolve({ status: this.status, body: JSON.parse(body) }); } };
    try {
      if (!require('../server/routes/trends').handle({ method: 'GET', url }, res, url.split('?')[0], { db: d, JSON_CT: {} })) reject(new Error('not handled'));
    } catch (e) { reject(e); }
  });
}

test('GET /api/phenology: by scientific name, sci required', async () => {
  require('../server/lib/result-cache').clearAll();
  const d = db();
  const bad = await call(d, '/api/phenology');
  assert.equal(bad.status, 400);
  const { status, body } = await call(d, '/api/phenology?sci=Pica%20pica&conf=0.7');
  assert.equal(status, 200);
  assert.equal(body.com, 'Pie bavarde');
  assert.equal(body.total, 2);
  const wk = body.years.find(y => y.year === 2026).weeks[ph.weekOf('2026-12-01')];
  assert.equal(wk.heard, 2); assert.equal(wk.rec, 2);
});

test('the page: calendar weeks from /api/phenology, scientific names, no old queries', () => {
  const html = read('public/phenology.html');
  // Every function the template calls is handed to it by setup().
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nBIRDASH.ready'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  const builtins = new Set(['var', 'if', 'map', 'join', 'filter', 'some', 'slice', 'substring', 'toLowerCase']);
  const missing = [...called].filter(f => !builtins.has(f) && !new RegExp('\\b' + f + '\\b').test(ret));
  assert.deepEqual(missing, [], 'functions the template calls but setup() does not return');
  assert.match(html, /\/phenology\?/);
  assert.match(html, /phenologyRangeTop\(currentSci/);
  assert.match(html, /blur-fill/);
  assert.doesNotMatch(html, /%W|ph-cell|Sem\. /);
  const q = read('public/js/bird-queries.js');
  assert.doesNotMatch(q, /phenologyWeeklyAllYears|phenologyWeekPrevYear/);
  assert.match(read('public/species.html'), /phenology\.html\?species=.*&sci=/);
});
