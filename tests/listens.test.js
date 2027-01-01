'use strict';
/** What the answers given by hand are worth, species by species (1.138.0). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const L = require('../server/lib/listens');
const queue = require('../server/lib/review-queue');
const { localDateOffset, localDateStr } = require('../server/lib/local-date');
const { SETTINGS_VALIDATORS } = require('../server/lib/config');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original', T0 = '2026-05-01 10:00:00';

function station() {
  const db = new Database(':memory:');
  db.exec(`ATTACH ':memory:' AS vdb;
    CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, PRIMARY KEY(date, time, sci_name));
    CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence REAL, Model, File_Name, Audio_Purged_At);
    CREATE TEMP VIEW active_detections AS SELECT * FROM detections;
    CREATE TEMP TABLE aside_rows (id INTEGER PRIMARY KEY);`);
  const d = db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,NULL)'), v = db.prepare('INSERT INTO vdb.validations VALUES (?,?,?,?,?,?)');
  const hour = i => String(4 + Math.floor(i / 6) % 16).padStart(2, '0') + ':' + String(i % 6 * 10).padStart(2, '0') + ':00';
  return { db, hour,
    heard: (sci, date, time, { k = 0.9, m = BN, file = `${sci}-${date}-${time}.mp3` } = {}) => d.run(date, time, sci, sci, k, m, file),
    say: (sci, date, time, status, notes = '', at = T0) => v.run(date, time, sci, status, notes, at) };
}
const call = (ctx, url) => new Promise((resolve, reject) => {
  const res = { writeHead(s) { this.status = s; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
  if (!require('../server/routes/quality').handle({ method: 'GET', url }, res, url.split('?')[0], ctx)) reject(new Error('not handled'));
});
const ctxOf = (s, conf = {}) => ({ db: s.db, JSON_CT: {}, parseBirdnetConf: async () => conf });

test('a batch of rejections is no listen; one song written several times is', () => {
  const s = station();
  for (let i = 0; i < 6; i++) s.say('owl', '2026-04-' + (10 + i), '05:00:00', 'rejected', '', '2026-05-05 14:00:00');
  // One song of a magpie: five rows a few seconds apart, answered together.
  for (let i = 0; i < 5; i++) s.say('magpie', '2026-04-10', `06:00:0${i}`, 'rejected', '', '2026-05-06 09:00:00');
  s.say('crow', '2026-04-10', '07:00:00', 'rejected'); s.say('crow', '2026-04-11', '07:00:00', 'confirmed');
  // Drawn at random: always a listen, even when several are saved at once.
  for (let i = 0; i < 6; i++) s.say('raven', '2026-04-' + (10 + i), '05:30:00', i ? 'rejected' : 'doubtful', 'calibration', '2026-05-05 14:00:00');
  const c = L.checksOf(s.db);
  assert.deepEqual([c.get('owl').rejected, c.get('owl').batch], [0, 6]);
  assert.deepEqual([c.get('magpie').rejected, c.get('magpie').batch], [5, 0]);
  assert.deepEqual([c.get('crow').confirmed, c.get('crow').rejected], [1, 1]);
  assert.deepEqual([c.get('raven').randomWrong, c.get('raven').unsure, c.get('raven').batch], [5, 1, 0]);
  const { trustOf } = require('../server/lib/biodiversity');
  if (trustOf) assert.equal(trustOf(c.get('owl')), 'unheard', 'no doubt is drawn from a batch');
});

test('the levels: the listens decide, or say that they do not', () => {
  const at = (ok, n) => L.levelOf(ok, n);
  assert.deepEqual([at(4, 4), at(5, 5), at(9, 9), at(10, 10), at(9, 10), at(19, 20)], ['none', 'none', 'none', 'sure', 'uncertain', 'sure'], 'no mistake heard: not measured yet, never doubted');
  assert.deepEqual([at(0, 4), at(0, 5), at(1, 6), at(1, 8), at(3, 10)], ['none', 'wrong', 'uncertain', 'wrong', 'uncertain']);
});

test('measured at the threshold shown, from the start date on, one listen per clip', () => {
  const s = station(), put = (date, i, status, k, notes = 'calibration') => { s.heard('robin', date, s.hour(i), { k }); s.say('robin', date, s.hour(i), status, notes); };
  for (let i = 0; i < 6; i++) put('2026-05-01', i, 'rejected', 0.9);
  for (let i = 0; i < 6; i++) put('2027-01-05', i, 'confirmed', i ? 0.8 : 0.6, L.SPECIES_TAG);
  put('2027-01-06', 0, 'doubtful', 0.9);
  s.heard('robin', '2027-01-05', s.hour(1), { k: 0.75, m: PERCH });      // the same clip, kept by the other detector too
  s.say('robin', '2027-01-07', '10:00:00', 'confirmed'); s.heard('robin', '2027-01-07', '10:00:00');      // chosen, not drawn
  const all = L.measures(s.db, 0.7, null).get('robin'), now = L.measures(s.db, 0.7, '2027-01-01').get('robin');
  assert.deepEqual([all.ok, all.n], [5, 11]);
  assert.deepEqual([now.ok, now.n, now.unsure, now.level], [5, 5, 1, 'none']);
  assert.equal(L.measures(s.db, 0.5, '2027-01-01').get('robin').n, 6);
  assert.equal(L.measures(s.db, 0.7, '2027-06-01').size, 0);
});

test('the draw: two species that lack listens, mixed, from different hours, nothing before the start date', async () => {
  require('../server/lib/result-cache').clearAll();
  const s = station(), old = localDateOffset(-20), day = localDateOffset(-2);
  const many = (sci, date, n) => { for (let i = 0; i < n; i++) s.heard(sci, date, s.hour(i)); };
  many('blackbird', old, 90); many('blackbird', day, 60); many('robin', day, 50); many('wren', day, 40); many('rare', day, 2);
  for (let i = 0; i < 10; i++) s.say('blackbird', day, s.hour(i * 6), 'confirmed', L.SPECIES_TAG);
  for (let i = 0; i < 4; i++) s.say('robin', day, s.hour(i), i ? 'confirmed' : 'doubtful', L.SPECIES_TAG);
  const draw = async (q, conf) => (await call(ctxOf(s, conf), '/api/quality/random-sample?by=species&days=30&shape=review' + q)).body;
  const next = await draw(''), n = sci => next.flagged.filter(d => d.sci_name === sci).length;
  assert.deepEqual([n('blackbird'), n('robin'), n('wren'), n('rare')], [0, 7, 10, 0], 'the blackbird has its ten; the robin three of them');
  assert.equal(next.tag, L.SPECIES_TAG);
  assert.ok(next.flagged.every(d => d.validation === 'unreviewed' && d.file_name));
  assert.equal(new Set(next.flagged.filter(d => d.sci_name === 'wren').map(d => d.time.slice(0, 2))).size, 7, 'every hour it was heard in');
  const one = await draw('&sci=blackbird', { LISTEN_SINCE: localDateOffset(-5) });
  assert.equal(one.flagged.length, 10); assert.ok(one.flagged.every(d => d.date === day));
  const wait = await draw('', { LISTEN_SINCE: localDateOffset(3) });
  assert.deepEqual([wait.waiting, wait.flagged.length, wait.since], [true, 0, localDateOffset(3)]);
  const whole = (await call(ctxOf(s, { LISTEN_SINCE: localDateOffset(3) }), '/api/quality/random-sample?balanced=1&days=30&shape=review')).body;
  assert.equal(whole.flagged.length, 0, 'the draw over the whole station waits as well');
});

test('one species, and the marks: only for those to be read with care', async () => {
  require('../server/lib/result-cache').clearAll();
  const s = station(), day = localDateOffset(-1);
  const put = (sci, ok, n) => { for (let i = 0; i < n; i++) { s.heard(sci, day, s.hour(i)); s.say(sci, day, s.hour(i), i < ok ? 'confirmed' : 'rejected', 'calibration'); } };
  put('blackbird', 12, 12); put('raven', 0, 8); put('warbler', 6, 9); put('robin', 2, 2);
  s.heard('raven', localDateStr(), '00:00:01', { k: 0.96, m: PERCH });
  const m = (await call(ctxOf(s), '/api/quality/marks')).body;
  assert.deepEqual(m, { raven: { level: 'wrong', ok: 0, n: 8 }, warbler: { level: 'uncertain', ok: 6, n: 9 } });
  const r = (await call(ctxOf(s), '/api/quality/species?sci=raven')).body;
  assert.deepEqual([r.measure.level, r.measure.n, r.free, r.confirmed, r.batch], ['wrong', 8, 1, 0, 0]);
  assert.deepEqual([r.seen.n, r.seen.high, r.seen.days, r.seen.recorded, r.seen.by.map(x => x.det)], [9, 1, 2, 2, ['birdnet', 'perch']]);
  assert.equal((await call(ctxOf(s), '/api/quality/species')).status, 400);
  assert.equal((await call(ctxOf(s), '/api/quality/species?sci=nobody')).body.measure.level, 'none');
});

test('« I don\'t know » to a random draw is not asked again', async () => {
  const s = station(), day = localDateOffset(-1), at = { date: day, sci_name: 'owl', com_name: 'owl', reason_codes: ['out_of_season'] };
  for (const t of ['05:00:00', '06:00:00', '07:00:00']) s.heard('owl', day, t);
  s.say('owl', day, '05:00:00', 'doubtful', L.SPECIES_TAG); s.say('owl', day, '06:00:00', 'doubtful');
  const { open } = await queue.songs(s.db, ['05:00:00', '06:00:00', '07:00:00'].map(time => ({ ...at, time })), { conf: 0.7 });
  assert.deepEqual(open.map(d => [d.time.slice(0, 2), d.validation]), [['07', 'unreviewed'], ['06', 'doubtful']]);
});

test('the start date is a day, or nothing', () => {
  const ok = SETTINGS_VALIDATORS.LISTEN_SINCE;
  assert.ok(ok('') && ok('2026-12-31'));
  for (const x of ['31/12/2026', '2026-13-01', '2026-12-31; rm', 'yes']) assert.ok(!ok(x), x);
  assert.equal(L.sinceOf({ LISTEN_SINCE: '' }), null); assert.equal(L.sinceOf({ LISTEN_SINCE: '2026-12-31' }), '2026-12-31');
});

test('the pages: a draw is answered one song at a time, and every text exists', () => {
  const rv = read('public/review.html'), core = read('public/js/bird-vue-core.js');
  assert.match(rv, /<div v-if="!calibrationMode && [^"]*" class="rv-row rv-selbar"/);
  assert.match(rv, /<input v-if="!calibrationMode && [^"]*" type="checkbox" class="rv-sel"/);
  assert.match(rv, /k === 'x' && d && !calibrationMode/);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const f of ['public/species.html', 'public/quality.html', 'public/review.html', 'public/analyses.html', 'public/compare.html', 'public/js/bird-blind.js', 'public/js/bird-vue-core.js'])
      for (const [, k] of read(f).matchAll(/'(rl_[a-z0-9_]*[a-z0-9])'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    assert.ok(d.rl_tag_uncertain && d.rl_tag_wrong);
    for (const k of ['sure', 'uncertain', 'wrong', 'none']) assert.ok(d['rl_' + k] && d['rl_' + k + '_tip']);
  }
  for (const c of ['trust-level', 'trust-bar', 'trust-mark']) assert.match(core, new RegExp(`component\\('${c}'`));
  for (const f of ['today', 'overview', 'favorites', 'recordings']) assert.match(read(`public/${f}.html`), /<trust-mark /);
});
