'use strict';
// Timeline (1.90.0): one event per species, time and recording from the
// same detection, home-page rarity rule, no clusters, translated astro.
// Sun times are computed in the server's time zone (the station's); pin it
// so the test gives the same answer on CI (UTC) and on the Pi.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { buildTimeline, handle } = require('../server/routes/timeline');

const DAY = '2026-12-21';
function stationDb() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT, Confidence FLOAT, File_Name TEXT);
           CREATE VIEW active_detections AS SELECT * FROM detections;
           CREATE TABLE daily_stats (date TEXT, sci_name TEXT, com_name TEXT, count INTEGER, count_07 INTEGER);`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?)');
  const det = (time, sci, com, conf, date = DAY) =>
    ins.run(date, time, sci, com, conf, `${com.replace(/ /g, '_')}-${Math.round(conf * 100)}-${date}-birdnet-${time}.mp3`);
  det('01:28:57', 'Pica pica', 'Pie bavarde', 0.91);      // a night detection…
  det('09:03:10', 'Pica pica', 'Pie bavarde', 0.99);      // …and its best one
  det('09:40:00', 'Pica pica', 'Pie bavarde', 0.80);
  det('08:40:00', 'Erithacus rubecula', 'Rougegorge familier', 0.85);
  det('08:45:12', 'Erithacus rubecula', 'Rougegorge familier', 0.97);
  det('09:25:00', 'Calidris alpina', 'Bécasseau variable', 0.90);
  // before sunrise in any time zone the tests may run in (07:32 UTC, 08:32 Brussels)
  det('06:30:00', 'Emberiza citrinella', 'Bruant jaune', 1.0);
  det('21:22:05', 'Strix aluco', 'Chouette hulotte', 0.98);
  det('03:10:00', 'Strix aluco', 'Chouette hulotte', 0.75);
  // history: Bruant jaune heard on 120 days of the past year, Pie bavarde everywhere
  const ds = db.prepare('INSERT INTO daily_stats VALUES (?,?,?,?,?)');
  for (let i = 1; i <= 120; i++) {
    const d = new Date(Date.UTC(2026, 11, 21 - i)).toISOString().slice(0, 10);
    ds.run(d, 'Emberiza citrinella', 'Bruant jaune', 3, 3);
    ds.run(d, 'Pica pica', 'Pie bavarde', 20, 20);
  }
  return db;
}
// eBird would call both rare; only the Dunlin is rare at this station.
const ebirdFreq = { checkRarity: (sci) => ({ isRare: ['Calidris alpina', 'Emberiza citrinella'].includes(sci), source: 'ebird' }) };
const opts = { minConf: 0.7, maxEvents: 8, lat: 50.8, lon: 4.45, ebirdFreq,
  rules: { rules: { nocturnal_day: { species: ['Strix aluco'] } } }, now: new Date('2026-12-22T10:00:00') };

test('one event per species; time and recording come from the same detection', () => {
  const r = buildTimeline(stationDb(), DAY, opts);
  const birds = r.events.filter(e => !e.isAstro);
  assert.equal(new Set(birds.map(e => e.commonName)).size, birds.length, 'no species twice');
  for (const e of birds) assert.ok(e.audioFile.endsWith(`-birdnet-${e.timeFull}.mp3`), `${e.commonName}: ${e.timeFull} vs ${e.audioFile}`);
  const pie = birds.find(e => e.commonName === 'Pie bavarde');
  assert.equal(pie.time, '09:03', 'best detection, not the 01:28 night one');
});

test('first kinds use the first detection: nocturnal at night, first diurnal after sunrise', () => {
  const r = buildTimeline(stationDb(), DAY, opts);
  const owl = r.events.find(e => e.commonName === 'Chouette hulotte');
  assert.equal(owl.type, 'nocturnal');
  assert.equal(owl.timeFull, '03:10:00');
  const robin = r.events.find(e => e.commonName === 'Rougegorge familier');
  assert.ok(robin.tags.includes('firstday'));
  assert.equal(robin.timeFull, '08:45:12', 'after sunrise (08:43), not its song of 08:40');
  for (const e of r.events.filter(x => x.tags && x.tags.includes('dawn_chorus'))) assert.ok(e.timeFull >= '08:43', e.commonName + ' at dawn, ' + e.timeFull);
});

test('a tag that speaks of an hour stays only where that hour is', () => {
  const db = stationDb();
  db.prepare("INSERT INTO detections VALUES (?, '01:34:00', 'Passer montanus', 'Moineau friquet', .94, 'a.mp3'), (?, '09:00:00', 'Passer montanus', 'Moineau friquet', .8, 'b.mp3')").run(DAY, DAY);
  const e = buildTimeline(db, DAY, opts).events.find(x => x.commonName === 'Moineau friquet');
  assert.deepEqual([e.timeFull, e.tags], ['01:34:00', ['firstyear']], 'heard again at dawn: no dawn chorus at 01:34');
});

test('rarity follows the home page rule: eBird rare AND heard on < 10 days of the year', () => {
  const r = buildTimeline(stationDb(), DAY, opts);
  assert.ok(r.events.find(e => e.commonName === 'Bécasseau variable').tags.includes('rare'));
  assert.ok(!r.events.find(e => e.commonName === 'Bruant jaune').tags.includes('rare'));
});

test('no clusters; sunrise and sunset come with a kind, not a French label', () => {
  const r = buildTimeline(stationDb(), DAY, opts);
  assert.equal(r.events.filter(e => e.type === 'cluster').length, 0);
  const astro = r.events.filter(e => e.isAstro);
  assert.deepEqual(astro.map(e => e.astroKind), ['sunrise', 'sunset']);
  assert.ok(astro.every(e => e.commonName === ''));
  assert.equal(r.meta.momentCount, r.events.filter(e => !e.isAstro).length);
});

test('a malformed date is refused', async () => {
  const out = {};
  const res = { writeHead: (c) => { out.code = c; }, end: (b) => { out.body = b; out.done(); } };
  await new Promise(done => { out.done = done;
    handle({ method: 'GET', url: '/api/timeline?date=not-a-date' }, res, '/api/timeline',
      { db: stationDb(), parseBirdnetConf: async () => ({}), readJsonFile: () => ({}), ebirdFreq }); });
  assert.equal(out.code, 400);
});
