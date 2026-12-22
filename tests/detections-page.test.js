'use strict';
// Detections page (1.91.0): server groups and exports, and the page fixes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { buildWhere, groupsPage, handle } = require('../server/routes/detections-list');
const resultCache = require('../server/lib/result-cache');

function stationDb() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT, Confidence FLOAT, File_Name TEXT, Model TEXT);
           CREATE VIEW active_detections AS SELECT * FROM detections;`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  const det = (d, t, sci, com, c, m = 'perch_v2_original') => ins.run(d, t, sci, com, c, `${com}-${Math.round(c * 100)}-${d}-birdnet-${t}.mp3`, m);
  // 22/12: Geai ×3 (best 12:09), Merle, Geai ×2 ; 21/12: Geai (other day = other group)
  det('2026-12-22', '12:11:00', 'Garrulus glandarius', 'Geai des chênes', 0.80);
  det('2026-12-22', '12:09:00', 'Garrulus glandarius', 'Geai des chênes', 0.99);
  det('2026-12-22', '12:07:00', 'Garrulus glandarius', 'Geai des chênes', 0.90);
  det('2026-12-22', '12:05:00', 'Turdus merula', 'Merle noir', 0.95, 'BirdNET_GLOBAL_6K_V2.4_Model_FP16');
  det('2026-12-22', '12:04:00', 'Garrulus glandarius', 'Geai des chênes', 0.75);
  det('2026-12-22', '00:01:00', 'Garrulus glandarius', 'Geai des chênes', 0.72);
  det('2026-12-21', '23:59:00', 'Garrulus glandarius', 'Geai des chênes', 0.88);
  det('2026-12-21', '10:00:00', 'Pica pica', 'Pie, "bavarde"', 0.71);
  return db;
}

test('groups: consecutive same species on the same day; time, confidence and clip from the best row', () => {
  resultCache.clearAll();
  const db = stationDb();
  const { where, params } = buildWhere({ conf: 0.7 }, 0.7);
  const r = groupsPage(db, where, params, 1, 50, 'k1');
  assert.deepEqual(r.groups.map(g => [g.Date, g.Com_Name, g.count]), [
    ['2026-12-22', 'Geai des chênes', 3], ['2026-12-22', 'Merle noir', 1], ['2026-12-22', 'Geai des chênes', 2],
    ['2026-12-21', 'Geai des chênes', 1], ['2026-12-21', 'Pie, "bavarde"', 1]]);
  const g = r.groups[0];
  assert.deepEqual([g.firstTime, g.lastTime, g.Time, g.Confidence], ['12:07:00', '12:11:00', '12:09:00', 0.99]);
  assert.ok(g.File_Name.endsWith(`-birdnet-${g.Time}.mp3`), 'clip of the best detection, same row as its time');
  assert.equal(r.total, 5);
});

test('groups: page 2, total cached, species filter, nothing selected', () => {
  resultCache.clearAll();
  const db = stationDb();
  const { where, params } = buildWhere({ conf: 0.7 }, 0.7);
  assert.deepEqual(groupsPage(db, where, params, 2, 2, 'k2').groups.map(g => g.count), [2, 1]);
  assert.equal(groupsPage(db, where, params, 3, 2, 'k2').total, 5);
  const only = buildWhere({ conf: 0.7, species: ['Merle noir'] }, 0.7);
  assert.equal(groupsPage(db, only.where, only.params, 1, 50, 'k3').total, 1);
  assert.match(buildWhere({ species: [] }, 0.7).where, /1 = 0/);
  assert.match(buildWhere({ from: "2026-01-01'; DROP", conf: 0.8 }, 0.7).where, /^Confidence >= \?$/, 'a malformed date is ignored, not pasted');
});

function call(pathname, body, ctx) {
  return new Promise(done => {
    const chunks = [];
    const res = { writeHead: (c, h) => { res.code = c; res.headers = h; }, write: c => chunks.push(c), end: c => { if (c) chunks.push(c); done({ code: res.code, headers: res.headers, body: chunks.join('') }); } };
    const req = new (require('events'))();
    handle(Object.assign(req, { method: 'POST' }), res, pathname, ctx);
    req.emit('data', JSON.stringify(body)); req.emit('end');
  });
}

test('CSV export: every filtered detection, with model and file, quoted names', async () => {
  const r = await call('/api/export/detections', { conf: 0.7 }, { db: stationDb() });
  const lines = r.body.replace(/\n$/, '').split('\n');
  assert.equal(lines[0], '\ufeffDate,Time,Species,Scientific_Name,Confidence,Model,Audio_File');
  assert.equal(lines.length, 9);
  assert.ok(lines.some(l => l.includes('"Pie, ""bavarde"""')));
});

test('eBird export follows the species filter and reports "X", not a number of detections', async () => {
  const r = await call('/api/export/ebird', { conf: 0.7, species: ['Geai des chênes'] }, { db: stationDb(), parseBirdnetConf: async () => ({ LATITUDE: '49.7', LONGITUDE: '5.7' }) });
  const lines = r.body.trim().split('\n').slice(1);
  assert.equal(lines.length, 2, 'one line per day for the chosen species');
  assert.ok(lines.every(l => l.split(',')[3] === 'X'));
  assert.ok(lines.every(l => l.startsWith('Geai des chênes,')));
});

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'detections.html'), 'utf8');
const script = html.slice(html.lastIndexOf('<script>'));

test('page: new-species filter by stored name, Perch colour, groups from the server, address kept', () => {
  assert.match(script, /newComSet\.value = new Set\(ns\.map\(r => r\.com_name\)\)/);
  assert.match(script, /const ns = newComSet\.value; eff = eff \? eff\.filter\(s => ns\.has\(s\)\) : \[\.\.\.ns\]/);
  assert.match(script, /if \(\/\^perch\/i\.test\(s\)\) return 'perch';/);
  assert.match(script, /postJson\('\/detections\/groups'/);
  assert.doesNotMatch(script, /LIMIT 5000/);
  assert.match(script, /history\.replaceState\(null, '', url\)/);
  assert.match(script, /postJson\('\/export\/detections', currentFilters\(\)\)/);
});

test('page: no emoji, translated species picker, accents kept in downloads', () => {
  assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
  assert.match(html, /\{\{s\.label\}\}/);
  assert.match(script, /replace\(\/\[\\\\\/:\*\?"<>\|\]\/g, ''\)/);
  for (const lang of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n', lang + '.json'), 'utf8'));
    for (const k of ['det_filters', 'det_groups', 'det_sort', 'det_sort_conf', 'det_group_best']) assert.ok(d[k], `${lang}: ${k}`);
  }
});
