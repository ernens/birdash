'use strict';
// BirdNET V2.4, BirdNET V3 and Perch told apart on every page (1.128.0).
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const Database = require('better-sqlite3');
const D = require('../server/lib/detectors'), trends = require('../server/lib/trends'), groups = require('../server/lib/groups');
const today = require('../server/lib/today'), Q = require('../server/lib/quality'), M = require('../server/lib/models-compare');
const { Tracker } = require('../server/lib/live-engine');
const ROOT = path.join(__dirname, '..'), read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', V3 = 'BirdNET_V3.0_Global_12K_FP16_pruned', PERCH = 'perch_v2_original';
const NAMES = [BN, V3, PERCH, 'BirdNET+_V3.0_Global_12K_FP16', 'BirdNET_6K_GLOBAL_MODEL', 'Perch_v2', 'perch_v2_fp16', 'BirdNET', ''];

test('the rule in SQL, on the server and in the pages, says the same as the rule in code', () => {
  const db = new Database(':memory:'), src = read('public', 'js', 'bird-shared.js');
  const pageSql = vm.runInNewContext(src.slice(src.indexOf('  function familySql(col)'), src.indexOf('  // ── Wall displays')) + '; familySql');
  for (const m of NAMES) for (const sql of [D.familySql('m'), pageSql('m')]) assert.equal(db.prepare(`SELECT ${sql} FROM (SELECT ? AS m)`).pluck().get(m), D.family(m), m);
  assert.equal(pageSql('Model'), D.familySql('Model'));
  assert.equal(db.prepare(`SELECT ${D.only('birdnet3', 'm')} FROM (SELECT ? AS m)`).pluck().get(V3), 1);
  assert.equal(D.only("x' OR 1 --"), '1', 'an unknown name filters nothing');
});

test('the pair at work and the rules between its two models', () => {
  const m = (...d) => d.map(det => ({ det }));
  assert.deepEqual(D.pairOf(m('perch', 'birdnet')), ['birdnet', 'perch']); assert.deepEqual(D.pairOf(m('birdnet3', 'birdnet')), ['birdnet', 'birdnet3']);
  assert.equal(D.pairOf(m('birdnet3')), null); assert.equal(D.pairOf([]), null);
  assert.deepEqual(D.rulesOf(['birdnet', 'perch'], {}), { dual: false, echo: .15, alone: .85 });
  assert.deepEqual(D.rulesOf(['birdnet3', 'perch'], { DUAL_CONFIRM_ENABLED: '1', BIRDNET3_ECHO_CONFIDENCE: '0.4' }), { dual: true, echo: .4, alone: .85 });
  assert.deepEqual(D.rulesOf(['birdnet', 'birdnet3'], { BIRDNET3_STANDALONE_CONFIDENCE: '0.9' }), { dual: false, echo: .15, alone: .9 });
  assert.equal(D.agreementTable(['birdnet', 'birdnet3']), 'quality_agreement_v3'); assert.equal(D.agreementTable(['birdnet3', 'perch']), 'quality_agreement');
  // The same figures as the engine's.
  const py = read('engine', 'engine.py');
  for (const [a, b, echo, alone] of [['birdnet', 'perch', '0.15', '0.85'], ['birdnet3', 'perch', '0.50', '0.85'], ['birdnet', 'birdnet3', '0.15', '0.85']])
    assert.match(py, new RegExp(`\\("${a}", "${b}"\\): \\(\\("${a}_echo_confidence", ${echo}\\), \\("${b}_standalone_confidence", ${alone}\\)\\)`));
});

const DAY = 86400000, date = (from, i) => new Date(Date.parse(from + 'T12:00:00Z') + i * DAY).toISOString().slice(0, 10);
const rowsOf = (from, n, models) => Array.from({ length: n }, (_, i) => models.map(m => ({ d: date(from, i), s: 'Turdus merula', c: 'Merle noir', m, n: 3, sc: 2.4, mx: .9 }))).flat();

test('trends: another model is a change, whichever comes', () => {
  const idx = trends.index([...rowsOf('2026-03-01', 20, [BN]), ...rowsOf('2026-03-21', 20, [BN, PERCH]), ...rowsOf('2026-04-10', 20, [V3, PERCH]), ...rowsOf('2026-04-30', 20, [V3])]);
  const h = trends.history(idx);
  assert.deepEqual(h.phases.map(p => p.kind), ['birdnet', 'birdnet+perch', 'birdnet3+perch', 'birdnet3']);
  assert.deepEqual(h.changes.map(c => c.date), ['2026-03-21', '2026-04-10', '2026-04-30']);
  assert.equal(D.signature(idx.days.get('2026-03-05').fam), ''); assert.equal(D.signature(idx.days.get('2026-04-15').fam), 'birdnet3+perch');
  const months = trends.longTerm(idx, h, '2026-05-19').months;
  assert.deepEqual(months.map(m => m.sig), ['', 'birdnet3+perch', 'birdnet3']); assert.ok(months.every(m => typeof m.days === 'number' && m.perch >= 0));
});

test('analyses: V2.4 and V3 are not the same detector a year apart', () => {
  const day = (y, m) => rowsOf(`${y}-06-01`, 30, m), at = l => groups.overview(trends.index(l), new Map([['g', ['Turdus merula']]]), { from: '2026-06-01', to: '2026-06-30' }, new Map()).sameDetectors;
  assert.equal(at([...day(2025, [BN]), ...day(2026, [V3])]), false);
  assert.equal(at([...day(2025, [V3, PERCH]), ...day(2026, [V3, PERCH])]), true);
  assert.equal(at([...day(2025, [BN, V3]), ...day(2026, [V3])]), true, 'V2.4 next to V3 changes little');
});

test('today: a song heard by V2.4 and V3 is one song, and two of V3 are two', () => {
  const r = (t, m, k = .9) => ({ s: 'Turdus merula', c: 'Merle noir', t, m, k, f: 'x.mp3', gone: null, st: '' });
  const m = today.moments([r('08:00:00', BN), r('08:00:02', V3), r('08:00:10', V3), r('08:00:12', V3)]);
  assert.deepEqual(m.map(x => x.rows.length), [2, 1, 1]);
  const [s] = today.build([r('08:00:00', BN), r('08:00:02', V3), r('08:05:00', PERCH)], { checks: new Map(), rare: new Set(), flagged: new Map(), before: () => null });
  assert.deepEqual([s.n, s.by, s.together], [2, { birdnet: 1, birdnet3: 1, perch: 1 }, 1]);
});

test('the draw asks only for the models the station has', () => {
  const sum = m => [...m.values()].reduce((a, b) => a + b, 0), q = Q.quotas([], new Map([['birdnet3:1', 10], ['birdnet3:3', 90]]));
  assert.equal(sum(q), Q.DRAW); assert.deepEqual([...new Set([...q.keys()].map(c => c.split(':')[0]))], ['birdnet3']);
  assert.equal(Q.atThreshold([{ k: .9, det: 'birdnet3', ok: true }], new Map([['birdnet3:3', 5]]), .7).birdnet3.n, 1);
});

test('models: the pair compared, and only since the first one is the same', () => {
  const r = (sci, det, d) => ({ sci, com: sci, det, d, n: 1, low: 0 });
  const [a, b] = M.species([r('A', 'birdnet3', 'd1'), r('A', 'perch', 'd1'), r('A', 'perch', 'd2'), r('B', 'birdnet3', 'd1'), r('B', 'birdnet', 'd1')], new Map(), ['birdnet3', 'perch']);
  assert.deepEqual([a.kind, a.daysBoth, a.only], ['both', 1, { birdnet3: 0, perch: 1 }]); assert.equal(b.kind, 'birdnet3', 'V2.4 is no longer at work');
  const ch = (at, from, to) => ({ at, kind: 'change', changes: [{ key: 'primary', from, to }] });
  assert.equal(M.pairStart([ch('2026-12-26 10:00:00', BN, V3)]), '2026-12-27'); assert.equal(M.pairStart([ch('2026-12-26 10:00:00', BN, 'BirdNET_6K_GLOBAL_MODEL')]), ''); assert.equal(M.pairStart([]), '');
});

test('live: what the engine writes when V3 is the second model', () => {
  const k = new Tracker(), at = Date.now(), f = '2026-12-26-birdnet-08:00:00.wav';
  k.line('Loading primary model: ' + BN, at); k.line('Loading secondary model: ' + V3, at);
  k.line('Analyzing: ' + f, at); k.line(`[${BN}] Done: 0 detections in 1.0s`, at + 1000);
  assert.equal(k.list[0].stage, 'second');
  k.line('  [birdnet v3] Merle noir — Turdus merula (0.700) REJECTED (not confirmed)', at + 2000);
  assert.deepEqual([k.list[0].items[0].v, k.list[0].items[0].second], ['aside', .7]);
});

test('the pages name the models one way, in four languages', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'public')).filter(x => x.endsWith('.html'))) {
    const s = read('public', f);
    assert.doesNotMatch(s, /st_kind_|LIKE 'perch%'\) <>|\^perch\/i/, f);
  }
  const core = read('public', 'js', 'bird-vue-core.js'), src = core.slice(core.indexOf('  const detectorName ='), core.indexOf('  const _detectorsLoaded'));
  const run = (lang, v3) => {
    const dict = JSON.parse(read('public', 'i18n', lang + '.json')), t = (k, v = {}) => { assert.ok(dict[k], `${lang} ${k}`); return Object.entries(v).reduce((s, [a, b]) => s.replaceAll('{' + a + '}', b), dict[k]); };
    return vm.runInNewContext(`(t, detectors) => { ${src}; return { detectorName, ...detectorTexts(t) }; }`)(t, { birdnet3: v3 });
  };
  const fr = run('fr', true), old = run('fr', false);
  assert.equal(old.kindName('birdnet'), 'BirdNET seul'); assert.equal(old.kindName('birdnet+perch'), 'BirdNET + Perch'); assert.equal(fr.kindName('birdnet'), 'BirdNET V2.4 seul');
  assert.equal(fr.withName('birdnet3+perch'), 'avec BirdNET V3 + Perch'); assert.equal(fr.withName(''), 'BirdNET V2.4 seul');
  assert.equal(fr.dashText(['']), ''); assert.match(fr.dashText(['', 'perch', 'birdnet3']), /^Tirets : avec Perch ; points : avec BirdNET V3\. /);
  for (const l of ['en', 'de', 'nl']) assert.ok(run(l, true).dashText(['perch', 'birdnet3', 'birdnet3+perch']).includes('BirdNET V3 + Perch'), l);
});
