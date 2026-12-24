'use strict';
// Migrations (1.126.0): the year read in two curves, the calendar made from
// public reports, what the page and the header tell, and the season rule.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const M = require('../server/lib/migration'), store = require('../server/lib/migration-data'), R = require('../server/routes/migrations');
const ROOT = path.join(__dirname, '..'), read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const CURVES = JSON.parse(read('tests', 'fixtures', 'migration-curves.json')).species;   // real ones
const LAT = 49.7, LON = 5.8;
const told = sci => { const y = M.yearOf(CURVES[sci]); return y && y.events.map(e => `${e.kind} ${M.dayOf(e.from)}..${M.dayOf(e.to)}`); };

test('weeks: four a month, across the new year', () => {
  assert.equal(M.weekOf('2026-01-01'), 0); assert.equal(M.weekOf('2026-01-31'), 3); assert.equal(M.weekOf('2026-12-24'), 47);
  assert.equal(M.dayOf(5), '02-08'); assert.equal(M.span(46, 1), 4); assert.ok(M.inside(0, 46, 1)); assert.ok(!M.inside(2, 46, 1));
  assert.equal(store.DAYS.length, 48); assert.deepEqual(store.DAYS[0], [1, 7]); assert.deepEqual(store.DAYS[7], [53, 59]); assert.equal(store.DAYS[47][1], 365);
  for (let i = 1; i < 48; i++) assert.equal(store.DAYS[i][0], store.DAYS[i - 1][1] + 1, 'no day left out, none twice');
});

test('a bird that passes twice, one that comes for the summer, one for the winter, one that stays', () => {
  assert.deepEqual(told('Grus grus'), ['passage 02-01..03-01', 'passage 10-08..12-22']);
  assert.deepEqual(told('Hirundo rustica'), ['arrival 03-22..04-08', 'departure 09-08..10-01']);
  assert.deepEqual(told('Apus apus').map(x => x.split(' ')[0]), ['arrival', 'departure']);
  assert.deepEqual(told('Cuculus canorus').map(x => x.split(' ')[0]), ['arrival', 'departure'], 'one curve is enough');
  assert.deepEqual(told('Ficedula hypoleuca').map(x => x.split(' ')[0]), ['passage', 'passage']);
  assert.equal(told('Turdus merula'), null); assert.equal(told('Columba palumbus'), null);
  assert.deepEqual(Object.keys(CURVES).filter(s => !M.migrates(CURVES[s])), ['Columba palumbus', 'Turdus merula']);
  assert.ok(!M.migrates({ seen: Array(48).fill(10).fill(100, 0, 3), model: Array(48).fill(8).fill(14, 0, 24) }), 'a tree sparrow, counted in the gardens in January');
  const quiet = Array.from({ length: 48 }, (_, w) => (w >= 27 && w <= 32 ? 10 : 90));
  assert.equal(M.yearOf({ seen: quiet, model: quiet }), null, 'a dunnock, silent in August');
  const pond = [27, 41, 59, 54, 55, 59, 50, 39, 29, 24, 22, 20, 17, 16, 15, 18, 19, 13, 8, 7, 5, 2, 1, 2, 3, 4, 4, 6, 7, 5, 5, 6, 9, 11, 13, 16, 13, 12, 16, 23, 28, 38, 46, 60, 89, 100, 82, 49];
  assert.equal(M.yearOf({ seen: pond, model: null }), null, 'a mandarin duck, at its most in midwinter, is not passing');
  const season = s => M.staySeason(M.yearOf(CURVES[s]).stay, LAT);
  assert.equal(season('Turdus iliacus'), 'winter'); assert.equal(season('Fringilla montifringilla'), 'winter'); assert.equal(season('Cuculus canorus'), 'summer');
  assert.equal(M.yearOf(CURVES['Grus grus']).stay, null);
  assert.ok(!told('Alauda arvensis').some(x => x.startsWith('departure')), 'a lark silent in July has not left');
});

test('both hemispheres, and the equator', () => {
  const april = M.weekOf('2026-04-10');
  assert.equal(M.seasonOf(april, 50), 'spring'); assert.equal(M.seasonOf(april, -34), 'autumn'); assert.equal(M.seasonOf(april, -3), null);
  const stay = { from: M.weekOf('2026-04-20'), to: M.weekOf('2026-09-01') };
  assert.equal(M.staySeason(stay, 50), 'summer'); assert.equal(M.staySeason(stay, -34), 'winter');
});

test('from year to year; the first sure hearing; the wind only where it was shown to count', () => {
  const e = M.yearOf(CURVES['Grus grus']).events[0], late = CURVES['Grus grus'].seen.map((_, w) => CURVES['Grus grus'].seen[(w + 46) % 48]);
  const y = CURVES['Grus grus'].seen, s = M.spreadOf([y, y, y, late, y], e);
  assert.ok(M.at(s.last - s.first) >= 1); assert.equal(M.spreadOf([y, y, y], e), null, 'three years say nothing');
  const a = M.yearOf(CURVES['Hirundo rustica']).events[0];
  assert.deepEqual(M.firstOf(['2026-03-10', '2026-03-14', '2026-04-20'], a, 2026), { date: '2026-03-10', is: 'early' });
  assert.deepEqual(M.firstOf(['2026-03-05', '2026-03-28', '2026-03-30'], a, 2026), null, 'already there three weeks before');
  assert.deepEqual(M.firstOf(['2026-01-10', '2026-03-28', '2026-03-30'], a, 2026), { date: '2026-03-28', is: 'usual' });
  assert.equal(M.firstOf(['2026-03-28'], a, 2026), null, 'one day alone is not sure');
  assert.equal(M.firstOf(['2026-05-01', '2026-05-03'], a, 2026).is, 'late');
  const days = [{ date: 'a', dir: 220, wind: 20, rain: 0 }, { date: 'b', dir: 45, wind: 20, rain: 0 }, { date: 'c', dir: 225, wind: 20, rain: 9 }, { date: 'd', dir: 225, wind: 70, rain: 0 }];
  assert.deepEqual(M.goodDays('Grus grus', 'spring', LAT, LON, days), ['a']); assert.deepEqual(M.goodDays('Grus grus', 'autumn', LAT, LON, days), ['b']);
  assert.deepEqual(M.goodDays('Alauda arvensis', 'autumn', LAT, LON, days), []); assert.deepEqual(M.goodDays('Grus grus', 'spring', 28, 77, days), []);
});

test('the calendar: one request a week and a year, the position rounded, sums only, a wider circle where few people watch', async () => {
  const asked = [];
  const get = async url => {
    asked.push(url);
    if (url.includes('/species/')) return { canonicalName: { 1: 'Grus grus', 2: 'Passer montanus', 3: 'Coloeus monedula', 4: 'Avis rara' }[url.split('/').pop()] };
    const km = +/,(\d+)km/.exec(url)[1];
    if (!url.includes('facet')) return { count: km >= 200 ? 200000 : 40000 };
    const w = store.DAYS.findIndex(d => url.includes(`startDayOfYear=${d.join()}&`));
    return { count: 400, facets: [{ counts: [{ name: '1', count: CURVES['Grus grus'].seen[w] }, { name: '2', count: 50 }, { name: '3', count: CURVES['Hirundo rustica'].seen[w] }, { name: '4', count: w === 3 ? 1 : 0 }] }] };
  };
  const here = { 'Grus grus': CURVES['Grus grus'].model, 'Passer montanus': Array(48).fill(60), 'Corvus monedula': CURVES['Hirundo rustica'].model };
  const d = await store.build({ lat: 49.6543, lon: 5.7891, now: new Date('2026-12-25T10:00:00'), get, pause: 0, ask: async () => ({ here }) });
  assert.equal(asked.filter(u => u.includes('facet')).length, 480);
  assert.ok(asked.every(u => !u.includes('49.65') && !u.includes('5.78')), 'never the exact place'); assert.ok(asked.some(u => u.includes('geoDistance=49.7,5.8,')));
  assert.deepEqual([d.radius, d.from, d.to], [200, 2016, 2025]);
  assert.deepEqual(Object.keys(d.species).sort(), ['Corvus monedula', 'Grus grus'], 'BirdNET names; without the sparrow, which stays, nor the one hardly seen');
  assert.equal(d.species['Grus grus'].years.length, 10); assert.equal(Math.max(...d.species['Grus grus'].seen), 100);
  const without = await store.build({ lat: 49.7, lon: 5.8, now: new Date('2026-12-25T10:00:00'), get, pause: 0, ask: async () => null });
  assert.deepEqual(Object.keys(without.species).sort(), ['Coloeus monedula', 'Grus grus'], 'without the model: only what is really absent part of the year');
  assert.ok(store.stale(null, { lat: 1, lon: 1 })); assert.ok(!store.stale(d, { lat: 49.65, lon: 5.79 }, Date.parse('2027-06-01'))); assert.ok(store.stale(d, { lat: 49.65, lon: 5.79 }, Date.parse('2028-01-01'))); assert.ok(store.stale(d, { lat: 43, lon: 5.8 }, Date.parse('2027-01-01')));
  assert.equal(store.placeOf({ LATITUDE: '0', LONGITUDE: '0' }), null);
});

const DATA = { v: 1, at: '2026-12-20T10:00:00Z', lat: LAT, lon: LON, radius: 100, from: 2016, to: 2025, reports: 1e6, model: true, species: Object.fromEntries(Object.entries(CURVES).map(([k, v]) => [k, { n: 5000, ...v, years: [] }])) };
const HEARD = new Map([['Grus grus', { com: 'Grue cendrée', days: ['2026-02-07', '2026-02-19', '2026-10-17', '2026-10-18', '2026-12-24'] }], ['Turdus iliacus', { com: 'Grive mauvis', days: ['2026-06-10', '2026-11-01', '2026-12-24'] }]]);

test('what is told: nothing most days, the cranes a week before', () => {
  const at = (d, wind) => R.view(DATA, HEARD, d, wind);
  const dec = at('2026-12-25');
  assert.deepEqual(dec.now.map(e => [e.sci, e.kind, e.towards, e.first && e.first.is]), [['Grus grus', 'passage', 'south', 'usual']]);
  assert.ok(dec.here.some(x => x.sci === 'Turdus iliacus' && x.season === 'winter'));
  assert.deepEqual(R.newsOf(dec), []);
  const jan = at('2027-01-24', [{ date: '2027-01-26', dir: 220, wind: 20, rain: 0 }]);
  assert.deepEqual(R.newsOf(jan).map(e => [e.id, e.inDays, e.towards, e.good]), [['2027|Grus grus|passage|4', 8, 'north', ['2027-01-26']]]);
  assert.deepEqual(R.newsOf(at('2027-02-20')), [], 'told when it begins, not all along');
  const line = dec.calendar.find(x => x.sci === 'Turdus iliacus');
  assert.equal(line.heard[M.weekOf('2026-06-10')], 2, 'a redwing in June is out of season'); assert.equal(line.heard[47], 1);
  assert.ok(!dec.calendar.some(x => x.sci === 'Turdus merula'));
});

test('the season rule: the calendar where it knows the species, the months of the file elsewhere', () => {
  const { flagDetections } = require('../server/lib/flagging');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT, Model TEXT); CREATE VIEW active_detections AS SELECT * FROM detections;');
  const add = (d, s) => db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)').run(d, '12:00:00', s, s, .9, d + s, 'B');
  add('2026-06-10', 'Turdus iliacus'); add('2026-12-10', 'Turdus iliacus'); add('2026-01-05', 'Ficedula hypoleuca'); add('2026-04-02', 'Hirundo rustica'); add('2026-12-10', 'Oriolus oriolus'); add('2026-06-10', 'Oriolus oriolus');
  const rules = { rules: { out_of_season: { enabled: true, species_months: { 'Oriolus oriolus': [5, 6, 7], 'Hirundo rustica': [6], 'Ficedula hypoleuca': [1] } } } }, o = { dateFrom: '2026-01-01', dateTo: '2026-12-31', lat: LAT, lon: LON };
  const flagged = x => flagDetections(db, rules, x).map(d => d.date + ' ' + d.sci_name).sort();
  assert.deepEqual(flagged({ ...o, calendar: DATA }), ['2026-01-05 Ficedula hypoleuca', '2026-06-10 Turdus iliacus', '2026-12-10 Oriolus oriolus']);
  assert.deepEqual(flagged(o), ['2026-04-02 Hirundo rustica', '2026-12-10 Oriolus oriolus'], 'no calendar yet: as before');
  assert.deepEqual(flagged({ ...o, calendar: { ...DATA, model: false } }), flagged(o), 'one curve alone does not decide');
  rules.rules.out_of_season.enabled = false; assert.deepEqual(flagged({ ...o, calendar: DATA }), []);
});

test('the page, the header and the home page in the four languages; no date to the day is promised', () => {
  const html = read('public', 'migrations.html'), core = read('public', 'js', 'bird-vue-core.js'), home = read('public', 'overview.html');
  const keys = new Set(['nav_migrations', 'page_title_migrations', 'task_migrations', 'mg_making', 'mg_waiting', 'mg_no_place', 'mg_here_winter', 'mg_here_summer', ...['early', 'usual', 'late'].map(k => 'mg_first_' + k),
    'mg_passage', 'mg_passage_north', 'mg_passage_south', 'mg_arrival', 'mg_arrival_summer', 'mg_arrival_winter']);
  for (const src of [html, core, home]) for (const m of src.matchAll(/'(mg_[a-z_]+)'/g)) if (!m[1].endsWith('_')) keys.add(m[1]);
  for (const lang of ['fr', 'en', 'de', 'nl']) { const d = JSON.parse(read('public', 'i18n', lang + '.json')); assert.deepEqual([...keys].filter(k => !(k in d)), [], lang); }
  assert.match(core, /href="migrations\.html"[^>]*data-testid="header-migrations"/); assert.match(home, /data-testid="overview-migration"/);
  assert.match(read('.gitignore'), /data\/migrations\.json/);
});
