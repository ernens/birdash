'use strict';
/**
 * Analyses (1.103.0): groups of species. Guilds written once; presence on the
 * days recorded; years compared on the same days; hours as days; the best
 * clip; filters reachable on phones; every template function given.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const G = require('../public/js/bird-guilds.js');
const groups = require('../server/lib/groups');
const trends = require('../server/lib/trends');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';
const add = trends._addDays;
const days = (from, n) => Array.from({ length: n }, (_, i) => add(from, i));
const row = (d, s, m = BN, n = 1) => ({ d, s, c: s, m, n, sc: n * 0.9, mx: 0.9 });

test('guilds: written once, named in the four languages, old links kept', () => {
  assert.equal(G.of('Coraciiformes', 'Alcedinidae'), 'herons_rails', 'kingfisher by the water');
  assert.equal(G.of('Passeriformes', 'Aegithalidae'), 'passerines_forest', 'long-tailed tit with the tits');
  assert.equal(G.of('Passeriformes', 'Passeridae'), 'sparrows_starlings');
  assert.equal(G.of('Charadriiformes', 'Laridae'), 'waders_gulls');
  assert.equal(G.of('Passeriformes', 'Cinclidae'), 'herons_rails', 'a family wins over its order');
  assert.equal(G.of('Cuculiformes', 'Cuculidae'), 'other'); assert.equal(G.of(null, null), 'other');
  assert.equal(G.known('waterbirds'), 'waterfowl'); assert.equal(G.known('x'), '');
  for (const l of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of G.KEYS) assert.ok(d['guild_' + k], `${l} guild_${k}`);
  }
  assert.doesNotMatch(read('public/js/bird-shared.js'), /ECOLOGICAL_GUILDS/);
  for (const f of ['public/analyses.html', 'public/detections.html']) assert.match(read(f), /js\/bird-guilds\.js/);
});

test('a year is compared on the days recorded in both', () => {
  // 40 days in 2025; in 2026 the same days but the last 10 not recorded.
  // The species is heard every day of 2025 and every recorded day of 2026.
  const A = days('2025-05-01', 40), B = days('2026-05-01', 30);
  const idx = trends.index([...A, ...B].map(d => row(d, 'a')));
  const o = groups.overview(idx, new Map([['g', ['a']]]), { from: '2026-05-01', to: '2026-06-09' }, new Map());
  assert.equal(o.recorded, 30); assert.equal(o.pairs, 30); assert.equal(o.sameDetectors, true);
  assert.deepEqual(o.groups[0].change, { days: 30, share0: 100, share1: 100, rich0: 1, rich1: 1 });
  // Perch added in 2026: said, not hidden.
  const p = trends.index([...A.map(d => row(d, 'a')), ...B.flatMap(d => [row(d, 'a'), row(d, 'b', PERCH)])]);
  const q = groups.overview(p, new Map([['g', ['a', 'b']]]), { from: '2026-05-01', to: '2026-06-09' }, new Map());
  assert.equal(q.sameDetectors, false); assert.equal(q.groups[0].change.rich1, 2);
  // Fewer than 20 common days: nothing said.
  const f = groups.overview(idx, new Map([['g', ['a']]]), { from: '2026-05-01', to: '2026-05-19' }, new Map());
  assert.equal(f.groups[0].change, null);
});

test('29 February does not count the 28th twice', () => {
  const idx = trends.index([...days('2023-02-20', 15), ...days('2024-02-20', 15)].map(d => row(d, 'a')));
  const pairs = groups.pairsOf(idx, '2024-02-20', '2024-03-05');
  assert.equal(new Set(pairs.map(p => p[1])).size, pairs.length);
});

test('overview: presence, not counts; confirmed species', () => {
  const D = days('2026-04-01', 10);
  const idx = trends.index([...D.map(d => row(d, 'a')), row(D[0], 'b', BN, 5000), row('2026-01-01', 'c')]);
  const o = groups.overview(idx, new Map([['x', ['b', 'c']], ['y', ['a']]]), { from: '2026-04-01', to: '2026-04-10' }, new Map([['a', { confirmed: 2, rejected: 0 }]]));
  assert.deepEqual(o.groups.map(g => [g.key, g.known, g.heard, g.days, g.confirmed]), [['y', 1, 1, 10, 1], ['x', 2, 1, 1, 0]]);
});

test('years: the same dates as far back as the station goes, detectors said', () => {
  const idx = trends.index([...days('2024-11-01', 30), ...days('2025-11-01', 30)].map(d => row(d, 'a')).concat(days('2026-11-01', 30).map(d => row(d, 'a', PERCH))));
  const y = groups.years(idx, new Set(['a']), '2026-11-01', '2026-11-30', false);
  assert.deepEqual(y.map(x => [x.from, x.recorded, x.by.perch || 0, x.sameDetectors]), [['2026-11-01', 30, 1, false], ['2025-11-01', 30, 0, true], ['2024-11-01', 30, 0, false]]);
  assert.equal(y[2].change, null, 'nothing before');
  const all = groups.years(idx, new Set(['a']), '2024-11-01', '2026-11-30', true);
  assert.deepEqual(all.map(x => x.from), ['2026-01-01', '2025-01-01', '2024-01-01'], 'whole history: from 1 January');
});

test('species: all year first, then by arrival, then the occasional', () => {
  const rows = [];
  for (const d of days('2024-01-01', 1096)) {
    const md = d.slice(5);
    rows.push(row(d, 'resident'));
    if (md >= '05-01' && md <= '08-10') rows.push(row(d, 'swift'));
    if (md >= '03-10' && md <= '10-10') rows.push(row(d, 'chiffchaff'));
  }
  rows.push(row('2025-06-01', 'stray'));
  const { list, rec } = groups.species(trends.index(rows), ['stray', 'swift', 'chiffchaff', 'resident'], '2026-01-01', '2026-12-31', '2026-12-31');
  assert.deepEqual(list.map(s => s.sci), ['resident', 'chiffchaff', 'swift', 'stray']);
  assert.equal(list[0].days, 365); assert.equal(list[3].days, 0);
  assert.equal(rec.length, 3); assert.equal(rec[0].rec.length, 52); assert.equal(list[0].weeks[2026][0], 7);
});

test('a bird passing twice a year has no single arrival and departure', () => {
  const s = (k, n) => Array.from({ length: n }, () => ({ arrival: { unsure: false }, departure: { unsure: false } }));
  const typical = f => Array.from({ length: 52 }, (_, w) => ({ share: f(w) }));
  const once = { seasons: s('', 2), typicalArrival: '04-10', typicalDeparture: '09-10', typical: typical(w => (w >= 14 && w <= 36 ? 0.8 : 0)) };
  assert.equal(groups.dated(once), true);
  assert.equal(groups.dated({ ...once, seasons: s('', 1) }), false);
  const twice = { seasons: s('', 3), typicalArrival: '10-17', typicalDeparture: '10-27', typical: typical(w => ((w >= 41 && w <= 48) || (w >= 3 && w <= 10) ? 0.4 : 0)) };
  assert.equal(groups.dated(twice), false);
});

test('hours count days; the best clip is one that can be played, a confirmed one first', () => {
  const rows = [
    ['2026-05-01', '06:00:00', 0.99, BN, '', null], ['2026-05-01', '06:10:00', 0.98, BN, 'gone.mp3', 1],
    ['2026-05-02', '06:00:00', 0.9, BN, 'a.mp3', null], ['2026-05-02', '07:00:00', 0.8, BN, 'b.mp3', null],
  ];
  const x = groups.scan(rows, new Set());
  assert.equal(x.hours[6], 2); assert.equal(x.hours[7], 1); assert.equal(x.best.file, 'a.mp3');
  assert.equal(groups.scan(rows, new Set(['2026-05-02 07:00:00'])).best.file, 'b.mp3');
  assert.equal(groups.scan([], new Set()).best, null);
  // After a rejection: another moment, not the same song a few seconds later.
  const burst = [['2026-05-02', '06:00:00', 0.9, BN, 'a.mp3', null], ['2026-05-02', '06:00:20', 0.95, BN, 'a2.mp3', null], ['2026-05-03', '06:00:00', 0.7, BN, 'c.mp3', null]];
  const avoid = { date: '2026-05-02', time: '06:00:10' };
  assert.equal(groups.scan(burst, new Set(), avoid).best.file, 'c.mp3');
  assert.equal(groups.scan(burst.slice(0, 2), new Set(), avoid).best.file, 'a2.mp3', 'nothing else: the near one');
});

test('daylight follows the real sun', () => {
  const s = groups.daylight(['x', 'y'], d => (d === 'x' ? { rise: 360, set: 1200 } : { rise: 420, set: 1080 }));
  assert.equal(s.hours[5], 0); assert.equal(s.hours[6], 0.5); assert.equal(s.hours[12], 1); assert.equal(s.hours[19], 0.5);
  assert.deepEqual([s.rise, s.set], [[360, 420], [1080, 1200]]);
  assert.equal(groups.daylight([], () => null), null);
});

function station() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE favorites (com_name TEXT, sci_name TEXT);
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence, Model, File_Name, Audio_Purged_At);
    CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY);
    CREATE TEMP VIEW active_detections AS SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows);`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)');
  days('2026-04-01', 30).forEach((d, i) => {
    ins.run(d, '06:00:00', 'Pica pica', 'Pie bavarde', 0.9 + i / 1000, BN, `p${i}.mp3`);
    if (i < 3) ins.run(d, '22:00:00', 'Strix aluco', 'Chouette hulotte', 0.8 + i / 100, BN, `c${i}.mp3`);
    ins.run(d, '07:00:00', 'Corvus corax', 'Grand Corbeau', 0.6, BN, `k${i}.mp3`);
  });
  db.prepare("INSERT INTO vdb.validations VALUES ('2026-04-02','06:00:00','Pica pica','confirmed','','')").run();
  db.prepare("INSERT INTO favorites VALUES ('Chouette hulotte','Strix aluco')").run();
  const tax = new Database(':memory:');
  tax.exec(`CREATE TABLE species_taxonomy (sci_name, order_name, family_sci);
    INSERT INTO species_taxonomy VALUES ('Pica pica','Passeriformes','Corvidae'),('Corvus corax','Passeriformes','Corvidae'),('Strix aluco','Strigiformes','Strigidae')`);
  return { db, taxonomyDb: tax, JSON_CT: {}, parseBirdnetConf: async () => ({ LATITUDE: '50', LONGITUDE: '5' }) };
}
const R = require('../server/routes/groups');
function call(ctx, url) {
  return new Promise((resolve, reject) => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    if (!R.handle({ method: 'GET', url }, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
  });
}

test('GET /api/groups, /detail and /clip', async () => {
  require('../server/lib/result-cache').clearAll(); R._reset();
  const ctx = station();
  const o = (await call(ctx, '/api/groups?by=guild&conf=0.7')).body;
  assert.deepEqual(o.groups.map(g => [g.key, g.days, g.confirmed]), [['corvids', 30, 1], ['raptors', 3, 0]]);
  assert.equal(o.all, true); assert.equal(o.from, '2026-04-01', 'the first day of the station, not 1900');
  assert.deepEqual((await call(ctx, '/api/groups?by=family&conf=0.7')).body.groups.map(g => g.key), ['Corvidae', 'Strigidae']);

  const d = (await call(ctx, '/api/groups/detail?by=guild&key=corvids&conf=0.7')).body;
  assert.deepEqual(d.species.map(s => s.sci), ['Pica pica'], 'below the threshold: not in the group');
  assert.equal(d.recorded, 30); assert.equal(d.days, 30);
  assert.equal(d.species[0].hours[6], 30); assert.equal(d.species[0].best.file, 'p1.mp3', 'the confirmed clip first');
  assert.equal(d.species[0].best.status, 'confirmed');
  assert.equal(d.sun.hours[12], 1); assert.equal(d.sun.hours[0], 0);
  assert.deepEqual((await call(ctx, '/api/groups/detail?by=favorites&conf=0.7')).body.species.map(s => s.sci), ['Strix aluco']);
  assert.deepEqual((await call(ctx, '/api/groups/detail?by=list&key=Pica%20pica,Nope&conf=0.7')).body.species.map(s => s.sci), ['Pica pica']);
  assert.equal((await call(ctx, '/api/groups/detail?by=zzz')).status, 400);

  // The best clip rejected: the next one.
  ctx.db.exec("INSERT INTO rejected_rows SELECT rowid FROM detections WHERE File_Name='c2.mp3'");
  assert.equal((await call(ctx, '/api/groups/clip?sci=Strix%20aluco&conf=0.7')).body.best.file, 'c1.mp3');
  assert.equal((await call(ctx, '/api/groups/clip')).status, 400);
});

test('the CSV export takes scientific names', () => {
  const { where, params } = require('../server/routes/detections-list').buildWhere({ sci: ['Pica pica'] }, 0.7);
  assert.match(where, /Sci_Name IN \(\?\)/); assert.deepEqual(params, [0.7, 'Pica pica']);
  assert.match(require('../server/routes/detections-list').buildWhere({ sci: [] }, 0.7).where, /1 = 0/);
});

test('filters are hidden on phones only on pages with a button to open them', () => {
  const css = read('public/css/bird-pages.css');
  for (const m of css.matchAll(/([^\n{}]*)\.filter-panel\s*\{\s*display:\s*none/g)) assert.match(m[1], /\.det-filters-toggle ~/);
  assert.doesNotMatch(read('public/biodiversity.html'), /det-filters-toggle/);
});

test('the page: every template function given, nothing drawn from raw counts', () => {
  const html = read('public/analyses.html');
  assert.doesNotMatch(html, /toISOString|echarts|1900/);
  assert.match(html, /blur-fill/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nconst {'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => f !== 'var' && !new RegExp('\\b' + f + '\\b').test(ret)), []);
  assert.doesNotMatch(read('public/js/bird-queries.js'), /analyses[A-Z]/);
  for (const l of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const [, k] of html.matchAll(/'(gp_[a-z0-9_]*[a-z0-9])'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const k of ['guild', 'family', 'order', 'favorites', 'list']) assert.ok(d['gp_by_' + k]);
  }
});
