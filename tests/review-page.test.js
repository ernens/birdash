'use strict';
// Review page (1.93.0): flagging rules (sun-based day and night, a read
// limited to what a rule can flag, one item per second), the route's
// filters and keys, undo through bulk-validate, and the page's texts.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { flagDetections, timeRules, sunMinutes, CODES } = require('../server/lib/flagging');

const LAT = 49.7, LON = 5.75;
const RULES = {
  auto_flag: true,
  rules: {
    nocturnal_day: { enabled: true, species: ['Strix aluco'], day_start_hour: 8, day_end_hour: 20 },
    diurnal_night: { enabled: true, species: ['Pica pica', 'Corvus corone'], night_start_hour: 23, night_end_hour: 4 },
    out_of_season: { enabled: true, species_months: { 'Apus apus': [5, 6, 7] } },
    isolated_low_confidence: { enabled: true, max_confidence: 0.75, max_daily_count: 1 },
    non_european: { enabled: true, excluded_keywords: ['Américain'] },
    recentering_unstable: { enabled: true },
  },
};

function station(rows) {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date DATE, Time TIME, Sci_Name TEXT, Com_Name TEXT, Confidence FLOAT, File_Name TEXT, Model TEXT);
           CREATE VIEW active_detections AS SELECT * FROM detections;
           CREATE TABLE detection_stability_v1 (file_name TEXT PRIMARY KEY, stability_status TEXT, algorithm_version TEXT DEFAULT 'stability_v2');`);
  const ins = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?)');
  for (const r of rows) ins.run(r[0], r[1], r[2], r[3], r[4], r[5] || `${r[3]}-${Math.round(r[4] * 100)}-${r[0]}-birdnet-${r[1]}.mp3`, r[6] || 'BirdNET_GLOBAL_6K_V2.4_Model_FP16');
  return db;
}
const flag = (db, from, to, rules = RULES) => flagDetections(db, rules, { dateFrom: from, dateTo: to || from, lat: LAT, lon: LON });
const codes = (list, time, sci) => (list.find(d => d.time === time && (!sci || d.sci_name === sci)) || {}).reason_codes;

test('sun times of the station: December and June', () => {
  const dec = sunMinutes('2026-12-22', LAT, LON), jun = sunMinutes('2026-06-21', LAT, LON);
  assert.ok(dec.rise > 8 * 60 + 30 && dec.rise < 8 * 60 + 50, 'December sunrise about 8:40');
  assert.ok(dec.set > 16 * 60 + 30 && dec.set < 16 * 60 + 50, 'December sunset about 16:40');
  assert.ok(jun.rise > 5 * 60 + 15 && jun.rise < 5 * 60 + 40, 'June sunrise about 5:25');
  assert.ok(jun.set > 21 * 60 + 45 && jun.set < 22 * 60 + 5, 'June sunset about 21:55');
});

test('day and night follow the sun; "hours" keeps the fixed hours', () => {
  const db = station([
    ['2026-12-22', '12:00:00', 'Strix aluco', 'Chouette hulotte', 0.9],
    ['2026-12-22', '17:30:00', 'Strix aluco', 'Chouette hulotte', 0.9],   // dark in December
    ['2026-12-22', '19:00:00', 'Pica pica', 'Pie bavarde', 0.9],         // night in December
    ['2026-12-22', '08:00:00', 'Pica pica', 'Pie bavarde', 0.91],        // 44 min before sunrise: dawn
    ['2026-12-22', '07:00:00', 'Pica pica', 'Pie bavarde', 0.92],        // night
    ['2026-06-21', '22:30:00', 'Pica pica', 'Pie bavarde', 0.9],         // dusk in June
    ['2026-06-21', '23:30:00', 'Pica pica', 'Pie bavarde', 0.93],
  ]);
  const dec = flag(db, '2026-12-22'), jun = flag(db, '2026-06-21');
  assert.deepEqual(codes(dec, '12:00:00'), ['nocturnal_day']);
  assert.equal(codes(dec, '17:30:00'), undefined);
  assert.deepEqual(codes(dec, '19:00:00'), ['diurnal_night']);
  assert.equal(codes(dec, '08:00:00'), undefined);
  assert.deepEqual(codes(dec, '07:00:00'), ['diurnal_night']);
  assert.equal(codes(jun, '22:30:00'), undefined);
  assert.deepEqual(codes(jun, '23:30:00'), ['diurnal_night']);

  const hours = JSON.parse(JSON.stringify(RULES));
  hours.rules.nocturnal_day.mode = 'hours'; hours.rules.diurnal_night.mode = 'hours';
  const h = flag(db, '2026-12-22', '2026-12-22', hours);
  assert.deepEqual(codes(h, '17:30:00'), ['nocturnal_day'], 'fixed hours: 8 h to 20 h');
  assert.equal(codes(h, '19:00:00'), undefined, 'fixed hours: night from 23 h');
  // No coordinates: fixed hours too.
  assert.deepEqual(codes(flagDetections(db, RULES, { dateFrom: '2026-12-22', dateTo: '2026-12-22', lat: 0, lon: 0 }), '17:30:00'), ['nocturnal_day']);
});

test('isolated, out of season, non-European, unstable; the two models of one second give one item', () => {
  const db = station([
    ['2026-12-20', '10:00:00', 'Regulus regulus', 'Roitelet huppé', 0.6],                       // alone, low
    ['2026-12-20', '10:05:00', 'Sitta europaea', 'Sittelle torchepot', 0.6],                     // twice that day
    ['2026-12-20', '11:05:00', 'Sitta europaea', 'Sittelle torchepot', 0.9],
    ['2026-12-20', '12:00:00', 'Apus apus', 'Martinet noir', 0.95],                              // December
    ['2026-12-20', '13:00:00', 'Turdus migratorius', 'Merle d\'Amérique', 0.95],                 // keyword
    ['2026-12-20', '14:00:00', 'Parus major', 'Mésange charbonnière', 0.95, 'instable.mp3'],
    ['2026-12-20', '14:30:00', 'Parus major', 'Mésange charbonnière', 0.95, 'Mésange_charbonnière-95-2026-12-20-birdnet-14:29:40_2.mp3'],
    ['2026-12-20', '15:00:00', 'Strix aluco', 'Chouette hulotte', 0.8, 'a.mp3', 'BirdNET_GLOBAL_6K_V2.4_Model_FP16'],
    ['2026-12-20', '15:00:00', 'Strix aluco', 'Chouette hulotte', 0.95, 'b.mp3', 'perch_v2_original'],
  ]);
  db.prepare("INSERT INTO detection_stability_v1 (file_name, stability_status) VALUES ('instable.mp3', 'unstable'), ('Mésange_charbonnière-95-2026-12-20-birdnet-14:29:40_2.mp3', 'unstable')").run();
  const out = flag(db, '2026-12-20');
  assert.deepEqual(codes(out, '10:00:00'), ['isolated_low_confidence']);
  assert.equal(codes(out, '10:05:00'), undefined);
  assert.deepEqual(codes(out, '12:00:00'), ['out_of_season']);
  assert.equal(codes(out, '13:00:00'), undefined, 'the keyword is « Américain », not « Amérique »');
  assert.deepEqual(codes(out, '14:00:00'), ['recentering_unstable']);
  assert.deepEqual(codes(out, '14:30:00'), ['recentering_unstable'], 'found through the date in its name');
  const owl = out.filter(d => d.time === '15:00:00');
  assert.equal(owl.length, 1, 'one item for the two models');
  assert.equal(owl[0].confidence, 0.95);
  assert.equal(owl[0].model, 'perch_v2_original');
  assert.deepEqual(owl[0].models.map(m => m.model), ['perch_v2_original', 'BirdNET_GLOBAL_6K_V2.4_Model_FP16']);
  assert.deepEqual(out.map(d => d.time), ['15:00:00', '14:30:00', '14:00:00', '12:00:00', '10:00:00'], 'newest first');
});

test('reading only what a rule can flag finds the same as reading everything', () => {
  const sp = [['Strix aluco', 'Chouette hulotte'], ['Pica pica', 'Pie bavarde'], ['Corvus corone', 'Corneille noire'], ['Apus apus', 'Martinet noir'],
    ['Turdus merula', 'Merle noir'], ['Sitta europaea', 'Sittelle torchepot'], ['Turdus migratorius', 'Merle Américain']];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rows = [];
  for (let i = 0; i < 3000; i++) {
    const day = new Date(2025, 0, 1 + Math.floor(rnd() * 540));
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const s = Math.floor(rnd() * 86400);
    const time = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
    const [sci, com] = sp[Math.floor(rnd() * sp.length)];
    rows.push([date, time, sci, com, Math.round(rnd() * 100) / 100, `f${i}.mp3`]);
  }
  const db = station(rows);
  db.prepare("INSERT INTO detection_stability_v1 (file_name, stability_status) SELECT File_Name, 'unstable' FROM detections WHERE rowid % 37 = 0").run();
  const got = flag(db, '2025-01-01', '2026-06-30');

  // Every row, every rule, no shortcut.
  const r = RULES.rules, forDate = timeRules(r, LAT, LON);
  const perDay = new Map();
  for (const x of rows) perDay.set(x[0] + '|' + x[2], (perDay.get(x[0] + '|' + x[2]) || 0) + 1);
  const unstable = new Set(db.prepare("SELECT file_name FROM detection_stability_v1").all().map(x => x.file_name));
  const want = [];
  for (const [date, time, sci, com, conf, file] of rows) {
    const m = +time.slice(0, 2) * 60 + +time.slice(3, 5) + +time.slice(6, 8) / 60, w = forDate(date), c = [];
    if (r.nocturnal_day.species.includes(sci) && w.isDay(m)) c.push('nocturnal_day');
    if (r.diurnal_night.species.includes(sci) && w.isNight(m)) c.push('diurnal_night');
    if (r.out_of_season.species_months[sci] && !r.out_of_season.species_months[sci].includes(+date.slice(5, 7))) c.push('out_of_season');
    if (conf < 0.75 && perDay.get(date + '|' + sci) <= 1) c.push('isolated_low_confidence');
    if (com.includes('Américain')) c.push('non_european');
    if (unstable.has(file)) c.push('recentering_unstable');
    if (c.length) want.push(`${date}|${time}|${sci}|${c.join(',')}`);
  }
  const have = got.map(d => `${d.date}|${d.time}|${d.sci_name}|${d.reason_codes.join(',')}`);
  assert.ok(want.length > 300, 'enough flagged rows to mean something: ' + want.length);
  assert.deepEqual(have.sort(), want.sort());
});

// ── Route ───────────────────────────────────────────────────────────────
test('GET /api/flagged-detections: filters, summary, keys, paging; bulk-validate « unreviewed » undoes', async t => {
  const { startStation } = require('./helpers/station');
  const station = await startStation(17511, { before: s => {
    fs.writeFileSync(path.join(s.repo, 'config', 'detection_rules.json'), JSON.stringify(RULES));
  } });
  t.after(() => station.stop());
  const db = new Database(path.join(station.home, 'birds.db'));
  const ins = db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?,?,?,?,?,?,?)");
  for (let i = 0; i < 60; i++) ins.run('2026-12-18', `23:${String(i).padStart(2, '0')}:00`, 'Pica pica', 'Pie bavarde', 0.5 + i / 200, `p${i}.mp3`, 'BirdNET_GLOBAL_6K_V2.4_Model_FP16');
  ins.run('2026-12-18', '12:00:00', 'Strix aluco', 'Chouette hulotte', 0.9, 'o.mp3', 'BirdNET_GLOBAL_6K_V2.4_Model_FP16');
  ins.run('2026-12-18', '12:00:00', 'Strix aluco', 'Chouette hulotte', 0.65, 'o2.mp3', 'perch_v2_original');
  db.close();
  const api = 'http://127.0.0.1:17511/api';
  const get = async q => (await fetch(`${api}/flagged-detections?dateFrom=2026-12-18&dateTo=2026-12-18&all=1&${q}`)).json();
  const post = async (detections, status) => (await fetch(`${api}/bulk-validate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ detections, status }) })).json();

  let d = await get('limit=50');
  assert.equal(d.total, 61);
  assert.equal(d.returned, 50);
  assert.equal(d.unreviewed, 61);
  assert.deepEqual(d.summary.reasons, { diurnal_night: 60, nocturnal_day: 1 });
  assert.deepEqual(d.summary.groups.map(g => [g.sci_name, g.reason, g.count, g.samples.length]), [['Pica pica', 'diurnal_night', 60, 3], ['Strix aluco', 'nocturnal_day', 1, 1]]);
  assert.equal(d.summary.groups[0].samples[0].time, '23:59:00', 'newest first');
  assert.equal((await get('limit=50&offset=50')).returned, 11);
  const owl = (await get('species=Strix%20aluco')).flagged;
  assert.equal(owl.length, 1);
  assert.equal(owl[0].models.length, 2);
  assert.equal((await get('species=Chouette%20hulotte')).total, 1, 'common name too (Today page)');
  assert.equal((await get('reason=nocturnal_day')).total, 1);
  assert.equal((await get('maxConf=0.6')).total, 20);
  assert.equal((await get('reason=diurnal_night')).summary.below[60], 20);
  const k = await get('keys=1&reason=diurnal_night&maxConf=0.55');
  assert.equal(k.total, 10);
  assert.deepEqual(Object.keys(k.keys[0]).sort(), ['com_name', 'confidence', 'date', 'sci_name', 'time', 'times', 'validation']);
  assert.equal((await get('sort=conf&limit=1')).flagged[0].confidence, 0.5);
  assert.equal((await fetch(`${api}/flagged-detections?dateFrom=x`)).status, 400);

  // Reject 10, one doubtful; then undo. Daily totals follow in the background.
  const daily = () => { const x = new Database(path.join(station.home, 'birds.db'), { readonly: true }); try { return (x.prepare("SELECT count FROM daily_stats WHERE date = '2026-12-18' AND sci_name = 'Pica pica'").get() || {}).count; } finally { x.close(); } };
  const until = async (f, want) => { for (let i = 0; i < 40 && f() !== want; i++) await new Promise(r => setTimeout(r, 100)); return f(); };
  assert.ok((await post(k.keys, 'rejected')).ok);
  assert.equal(await until(daily, 50), 50, 'daily totals without the 10 rejected');
  assert.ok((await post([owl[0]], 'doubtful')).ok);
  d = await get('limit=1');
  assert.equal(d.total, 51);
  assert.deepEqual([d.summary.unreviewed, d.summary.doubtful], [50, 1]);
  assert.equal((await get('status=doubtful')).total, 1);
  assert.equal((await get('status=unreviewed')).total, 50);
  assert.ok((await post(k.keys, 'unreviewed')).ok);
  assert.equal((await get('limit=1')).total, 61, 'undo brings the rejected back');
  assert.equal(await until(daily, 60), 60);
  assert.equal((await post(k.keys, 'evil')).error !== undefined, true);
});

// ── Page ────────────────────────────────────────────────────────────────
test('review page: every text key in every language, no raw symbols as buttons, rules filter instead of reject', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'review.html'), 'utf8');
  const keys = new Set([...html.matchAll(/\bt\('([a-z0-9_]+)'/g)].map(m => m[1]).filter(k => !k.endsWith('_')));
  for (const c of [...CODES, 'calibration']) { keys.add('rv_reason_' + c); keys.add('rv_tip_' + c); }
  for (const s of ['confirmed', 'rejected', 'doubtful', 'unreviewed']) keys.add('rv_state_' + s);
  for (const lang of require('./helpers/langs')) {
    const dict = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n', lang + '.json'), 'utf8'));
    const missing = [...keys].filter(k => !(k in dict));
    assert.deepEqual(missing, [], lang);
  }
  assert.doesNotMatch(html, />\s*[✓✗⏹▶]\s*</, 'symbols as button text');
  assert.doesNotMatch(html, /confirm\(/, 'no browser confirm(): a preview dialog instead');
  assert.doesNotMatch(html, /Mode calibration|Tes choix|suspectes'/, 'French written in the page');
  assert.match(html, /t\('review_selected', \{n:/, 'the selection count is filled in');
  assert.match(html, /<filter-period v-if="!calibrationMode" :f="fp">/);
});

test('the frame is on the row last used, since the keys answer for it; the photo before each song', () => {
  const pub = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8'), html = pub('review.html');
  const row = html.slice(html.indexOf('data-testid="review-row"'), html.indexOf('review-action-reject'));
  // Before the buttons, which stop the click; an answer then moves the frame on.
  assert.match(row, /@click\.capture="focusRow\(i, false\)" @keyup\.tab="focusRow\(i, false\)"/);
  assert.match(html, /const go = heard === detKey\(det\);\s*stopAudio\(\);\s*if \(next\) \{ focusRow\(/);
  assert.equal((html.match(/clearSelection\(\); frameFirst\(\); reload\(\);/g) || []).length, 2, 'another page, another filter');
  assert.match(row, /<div class="bird-ph"><bird-img :src="photoUrl\(det\.sci_name, 160\)" alt="" blur-fill>/);
  assert.equal((pub('share.html').match(/class="shr-what"/g) || []).length, (pub('share.html').match(/class="bird-ph"/g) || []).length);
});
