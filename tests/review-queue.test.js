'use strict';
// One count for the menu, the bell, the review page and Today (1.123.0):
// songs at the display threshold, without what both detectors agree on at
// an unusual hour nor the species set aside; and a query that writes is refused.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { cleanQuiet, agreed } = require('../server/lib/review-queue');

const B = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', P = 'perch_v2_original', D = '2026-12-18';
const RULES = { auto_flag: true, rules: {
  nocturnal_day: { enabled: true, species: ['Strix aluco'] },
  diurnal_night: { enabled: true, species: ['Pica pica', 'Corvus corone'] },
  recentering_unstable: { enabled: true },
} };

test('agreement needs the two detectors, each at 70 %', () => {
  assert.equal(agreed([{ model: P, conf: 0.99 }]), false, 'one detector alone, however sure');
  assert.equal(agreed([{ model: P, conf: 0.99 }, { model: B, conf: 0.69 }]), false);
  assert.equal(agreed([{ model: P, conf: 0.7 }, { model: B, conf: 0.7 }]), true);
  assert.equal(agreed([{ model: P, conf: 0.9 }, { model: P, conf: 0.9 }]), false);
});

test('the file of species set aside: only the two hour rules, only names', () => {
  assert.deepEqual(cleanQuiet(null), { nocturnal_day: [], diurnal_night: [] });
  assert.deepEqual(cleanQuiet({ diurnal_night: ['Pica pica', 'Pica pica', '../x', 3, 'Corvus corone'], out_of_season: ['Apus apus'] }), { nocturnal_day: [], diurnal_night: ['Corvus corone', 'Pica pica'] });
});

test('one song, one question, the same number everywhere', async t => {
  const { startStation } = require('./helpers/station');
  const station = await startStation(17523, { before: s => fs.writeFileSync(path.join(s.repo, 'config', 'detection_rules.json'), JSON.stringify(RULES)) });
  t.after(() => station.stop());
  const db = new Database(path.join(station.home, 'birds.db'));
  const ins = db.prepare('INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?,?,?,?,?,?,?)');
  const pie = (time, conf, model, f) => ins.run(D, time, 'Pica pica', 'Pie bavarde', conf, f || `${time}${model[0]}.mp3`, model);
  pie('20:00:00', 0.99, P);                                 // Perch alone, very sure: asked
  pie('21:00:00', 0.95, P); pie('21:00:03', 0.6, B);        // the other is not sure enough: asked, once
  pie('22:00:00', 0.95, P); pie('22:00:02', 0.8, B);        // both: not asked
  pie('23:00:00', 0.75, B); pie('23:00:09', 0.91, P, 'instable.mp3');   // both, but unstable: asked for that
  pie('23:30:00', 0.55, B);                                 // under the threshold
  pie('12:00:00', 0.9, B);                                  // by day
  ins.run(D, '19:00:00', 'Corvus corone', 'Corneille noire', 0.8, 'c.mp3', B);
  db.exec("CREATE TABLE IF NOT EXISTS detection_stability_v1 (file_name TEXT PRIMARY KEY, stability_status TEXT, algorithm_version TEXT)");
  db.prepare("INSERT INTO detection_stability_v1 (file_name, stability_status, algorithm_version) VALUES ('instable.mp3', 'unstable', ?)").run(require('../server/lib/call-location').STABILITY);
  db.close();
  const api = 'http://127.0.0.1:17523/api';
  const get = async p => (await fetch(api + p)).json();
  const post = async (p, b) => { const r = await fetch(api + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
  const queue = (q = '') => get(`/flagged-detections?dateFrom=${D}&dateTo=${D}&conf=0.7${q}`);
  const onToday = async () => (await get(`/today?date=${D}&conf=0.7`)).species.reduce((n, s) => n + s.review, 0);

  let q = await queue();
  assert.deepEqual(q.flagged.map(d => [d.time, d.reason_codes.join()]), [['23:00:00', 'recentering_unstable'], ['21:00:00', 'diurnal_night'], ['20:00:00', 'diurnal_night'], ['19:00:00', 'diurnal_night']]);
  assert.equal(q.below, 1, 'the song under the threshold is counted apart');
  assert.equal((await queue('&all=1')).total, 5);
  assert.equal(await onToday(), 4, 'Today gives the number of the review page');
  const moments = (await get(`/today/moments?date=${D}&conf=0.7&sci=Pica%20pica`)).moments;
  assert.equal(moments.filter(m => m.why.length).length, 3);

  // Two detectors, one of them under the threshold: seen whole when everything is asked for.
  const both = (await queue('&all=1')).flagged.find(d => d.time === '23:00:00');
  assert.deepEqual(both.times, ['23:00:00', '23:00:09']);
  assert.equal(both.models.length, 2);
  assert.equal(both.confidence, 0.91);
  assert.equal(both.clip_time, '23:00:09', 'the clip of the surest detector');

  // The answer goes to every row of the song, and the number follows.
  assert.equal((await post('/bulk-validate', { status: 'confirmed', detections: both.times.map(time => ({ date: D, time, sci_name: 'Pica pica' })) })).ok, true);
  assert.equal((await queue()).unreviewed, 3);
  assert.equal(await onToday(), 3);

  // Rejected as a whole: the weak half too, so that nothing of it comes back.
  const weak = (await queue()).flagged.find(d => d.time === '21:00:00');
  assert.deepEqual([weak.times, weak.models.length], [['21:00:00', '21:00:03'], 2]);
  assert.deepEqual((await get(`/today/moments?date=${D}&conf=0.7&sci=Pica%20pica`)).moments.find(m => m.time === '21:00:00').times, weak.times);

  // Set aside, by night only; then asked again.
  assert.equal((await post('/review-quiet', { sci: 'Pica pica', rule: 'recentering_unstable', quiet: true })).status, 400);
  assert.equal((await post('/review-quiet', { sci: '<b>', rule: 'diurnal_night', quiet: true })).status, 400);
  const quiet = await post('/review-quiet', { sci: 'Pica pica', rule: 'diurnal_night', quiet: true });
  assert.deepEqual(quiet.quiet, [{ rule: 'diurnal_night', sci_name: 'Pica pica', com_name: 'Pie bavarde' }]);
  q = await queue();
  assert.deepEqual([q.flagged.map(d => d.sci_name), q.quiet.length], [['Corvus corone'], 1]);
  assert.equal(await onToday(), 1);
  await post('/review-quiet', { sci: 'Pica pica', rule: 'diurnal_night', quiet: false });
  assert.equal((await queue()).unreviewed, 3);
});

test('a query that writes is refused by what SQLite says of it, whatever its words', async t => {
  const { startStation } = require('./helpers/station');
  const station = await startStation(17524);
  t.after(() => station.stop());
  const q = async sql => { const r = await fetch('http://127.0.0.1:17524/api/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql }) }); return [r.status, (await r.json()).error || '']; };
  assert.deepEqual(await q('WITH a AS (SELECT 1) REPLACE INTO temp.rejected_rows VALUES (1) RETURNING 1'), [400, 'Query not allowed']);
  assert.deepEqual(await q('WITH a AS (SELECT 1) DELETE/**/FROM temp.rejected_rows RETURNING 1'), [400, 'Query not allowed']);
  assert.equal((await q('WITH a AS (SELECT 1 AS x) SELECT x FROM a'))[0], 200);
  assert.equal((await q('PRAGMA table_info(detections)'))[0], 200);
});

// ── Pages ───────────────────────────────────────────────────────────────
const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('every page answers through BIRDASH.judge, so that the menu and the bell count again', () => {
  const pages = ['today', 'overview', 'dashboard', 'review', 'compare', 'models', 'quality', 'analyses', 'biodiversity', 'comparison'].map(p => p + '.html');
  for (const f of [...pages, 'js/bird-species-check.js']) { assert.match(read(f), /BIRDASH\.judge\(/, f); assert.doesNotMatch(read(f), /bulk-validate/, f); }
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html'))) assert.doesNotMatch(read(f), /bulk-validate/, f);
  assert.match(read('js/bird-vue-core.js'), /dispatchEvent\(new Event\('birdash:review-changed'\)\)/);
});

test('bell: the number is what waits to be checked, the news only light the dot', () => {
  const core = read('js/bird-vue-core.js');
  assert.match(core, /class="bell-badge"[^>]*>\{\{reviewCount > 99/);
  assert.match(core, /v-if="bellUnseen > 0" class="bell-dot"/);
  assert.doesNotMatch(core, /bell_review_pending/);
});

test('species alike by ear: two different names, once each, with a source', () => {
  const w = {}; new Function('window', read('js/bird-lookalikes.js'))(w);
  const l = w.BIRDASH_LOOKALIKES, seen = new Set();
  assert.ok(l.length >= 40);
  for (const [a, b, how, src] of l) {
    for (const s of [a, b]) assert.match(s, /^[A-Z][a-z]+ [a-z]+$/);
    assert.notEqual(a, b); assert.ok(['song', 'call', 'mimic'].includes(how)); assert.ok(src.length > 5, a + b);
    const k = [a, b].sort().join(); assert.ok(!seen.has(k), k); seen.add(k);
  }
});

test('texts of this version in the four languages', () => {
  for (const lang of ['fr', 'en', 'de', 'nl']) {
    const d = JSON.parse(read(`i18n/${lang}.json`));
    for (const k of ['jd_confirmed', 'jd_rejected', 'jd_left', 'jd_left_one', 'jd_none', 'bell_review', 'bell_review_one', 'bell_unseen', 'home_day_link', 'rv_low', 'rv_low_tip', 'rv_quiet_tip', 'rv_quiet_list', 'rv_quiet_again',
      ...['diurnal_night', 'nocturnal_day'].flatMap(r => ['rv_quiet_' + r, 'rv_quiet_item_' + r, 'rv_quiet_done_' + r]), 'cmp_pair_pick', 'cmp_pair_none', 'cmp_classics_tip', 'cmp_like_song', 'cmp_like_call', 'cmp_like_mimic']) assert.ok(d[k], lang + ' ' + k);
  }
});
