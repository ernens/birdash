'use strict';
/** Home page: the day against the same hour, the news, the sound of the day. */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const home = require('../server/lib/home'), { choose, candidates } = require('../server/lib/day-sound'), { clarity, SR } = require('../server/lib/clip-clarity');
const ROOT = path.join(__dirname, '..');

const row = (s, t, o = {}) => ({ s, c: s.toUpperCase(), t, m: 'BirdNET', k: .9, f: `${s}-90-2026-12-24-birdnet-${t}.mp3`, gone: null, st: null, ...o });
const past = (...days) => days.map(d => new Map(Object.entries(d).map(([s, times]) => [s, { com: s.toUpperCase(), times }])));

test('a morning is compared with the same hour, not with whole days', () => {
  const full = { a: ['07:00:00', '12:00:00'], b: ['08:00:00'], c: ['15:00:00'], d: ['16:00:00'] };
  const usual = past(...Array(10).fill(full));
  const today = home.bySpecies([row('a', '07:30:00'), row('b', '08:10:00')]);
  const r = home.reading(today, usual, '08:24:00');
  assert.deepStrictEqual([r.species, r.usual.species, r.usual.speciesLevel], [2, 2, 'same']);
  assert.equal(home.reading(today, usual, '23:00:00').usual.speciesLevel, 'less');
  assert.equal(home.reading(home.bySpecies([]), usual, '08:24:00').usual.speciesLevel, 'less');
  assert.equal(r.usual.hours[12], 1); assert.equal(r.hours[7], 1);
  assert.equal(home.reading(today, usual.slice(0, 3), '08:24:00').usual, null, 'three days say nothing about the usual');
});

test('level: the middle of the days is "as usual"', () => {
  const v = [4, 5, 5, 7, 8, 9, 10, 11, 12, 18];
  assert.deepStrictEqual([3, 9, 13].map(x => home.level(x, v)), ['less', 'same', 'more']);
  assert.equal(home.level(0, [0, 0, 0, 0, 1]), 'same');
});

test('both detectors make one song; a rejected one counts nowhere', () => {
  const d = home.bySpecies([row('a', '08:00:00'), row('a', '08:00:03', { m: 'perch_v2' }), row('b', '09:00:00', { st: 'rejected' })]);
  assert.deepStrictEqual([...d].map(([s, x]) => [s, x.list.length]), [['a', 1]]);
});

const days = l => l.map(([date, rows]) => ({ date, sp: home.bySpecies(rows) }));
const before = m => (sci, date) => (typeof m[sci] === 'function' ? m[sci](date) : m[sci] === undefined ? { last: '2026-12-01', away: 0 } : m[sci]);

test('news: first, back, rare, record; a common bird is none', () => {
  const l = days([['2026-12-23', [row('first', '10:00:00'), row('back', '11:00:00'), row('common', '12:00:00')]], ['2026-12-24', [row('rare', '07:00:00'), row('common', '07:10:00'), ...Array.from({ length: 16 }, (_, i) => row('many', `0${i % 10}:${10 + i}:00`)).sort((a, b) => (a.t < b.t ? -1 : 1))]]]);
  const usual = past(...Array(8).fill({ many: Array(10).fill('08:00:00'), common: ['08:00:00'] }));
  const n = home.news(l, { before: before({ first: null, back: { last: '2026-11-01', away: 40 } }), rare: new Set(['rare']), past: usual });
  assert.deepStrictEqual(n.map(x => [x.sci, x.kind]), [['first', 'first'], ['rare', 'rare'], ['many', 'record'], ['back', 'back']]);
  const b = n.find(x => x.sci === 'back');
  assert.deepStrictEqual([b.away, b.since, b.latest, b.time, b.times, b.confirmed], [40, '2026-12-23', '2026-12-23', '11:00:00', ['11:00'], false]);
  assert.deepStrictEqual(b.moment, { date: '2026-12-23', times: ['11:00:00'], status: '' });
  assert.ok(b.clip.file.startsWith('back'));
});

test('news: back yesterday and heard again today stays the same news, dated today', () => {
  const l = days([['2026-12-23', [row('g', '21:13:00')]], ['2026-12-24', [row('g', '01:43:00'), row('g', '03:52:00')]]]);
  const [x] = home.news(l, { before: before({ g: date => (date === '2026-12-23' ? { last: '2026-11-30', away: 23 } : { last: '2026-12-23', away: 0 }) }) });
  assert.deepStrictEqual([x.kind, x.away, x.since, x.latest, x.times, x.n], ['back', 23, '2026-12-23', '2026-12-24', ['01:43', '03:52'], 3]);
});

test('news: one weak detection weighs less, a confirmed one more; 13 days away is no return', () => {
  const get = o => home.news(days([['2026-12-24', [row('x', '10:00:00', o)]]]), { before: () => ({ last: 'x', away: 60 }) })[0].score;
  assert.ok(get({ k: .72 }) < get({}) && get({}) < get({ st: 'confirmed' }));
  assert.equal(home.news(days([['2026-12-24', [row('x', '10:00:00')]]]), { before: () => ({ last: 'x', away: 13 }) }).length, 0);
});

test('awaited: the regulars not heard yet, by the time they usually start', () => {
  const usual = past(...Array.from({ length: 9 }, (_, i) => ({ early: [`08:0${i}:00`], late: ['11:00:00'], here: ['07:00:00'], ...(i < 3 && { seldom: ['09:00:00'] }) })));
  assert.deepStrictEqual(home.awaited(home.bySpecies([row('here', '07:00:00')]), usual).map(x => [x.sci, x.usual, x.days, x.of]), [['early', '08:04', 9, 9], ['late', '11:00', 9, 9]]);
});

test('sound of the day: the clearest, but not a species of the last six days', () => {
  const day = home.bySpecies([row('merle', '08:00:00'), row('pie', '09:00:00'), row('faible', '10:00:00'), row('doute', '11:00:00', { k: .75 })]);
  const l = candidates('2026-12-24', day);
  assert.deepStrictEqual(l.map(c => c.sci), ['merle', 'pie', 'faible'], 'only what the detectors are sure of');
  const db = Object.fromEntries(l.map((c, i) => [c.file, [45, 30, 12][i]]));
  assert.equal(choose(l, db, {}).sci, 'merle');
  assert.equal(choose(l, db, { '2026-12-20': 'merle' }).sci, 'pie');
  assert.equal(choose(l, db, { '2026-12-17': 'merle' }).sci, 'merle', 'a week later it may come back');
  assert.equal(choose(l, db, { '2026-12-24': 'merle' }).sci, 'merle', 'the choice of the day itself does not count');
  assert.equal(choose(l, db, { '2026-12-20': 'merle', '2026-12-21': 'pie' }).sci, 'merle', 'better the same than none');
  assert.equal(choose(l, { [l[2].file]: 12 }, {}), null, 'nothing stands out');
});

test('clarity: a whistle over noise, in decibels; noise alone stays low', () => {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - .5) * .02;
  const noise = Float32Array.from({ length: SR * 4 }, rnd), song = a => noise.map((v, i) => (i > SR && i < SR * 1.5 ? v + a * Math.sin(2 * Math.PI * 3000 * i / SR) : v));
  const [n, soft, loud] = [clarity(noise), clarity(song(.05)), clarity(song(.5))];
  assert.ok(n < 15, n); assert.ok(soft > 20, soft); assert.ok(Math.abs(loud - soft - 20) < 3, `${soft} ${loud}: ten times louder is 20 dB`);
  assert.equal(clarity(new Float32Array(500)), null);
});

test('the page: the weather of the day by its date, no SQL, no whole-day comparison', () => {
  const p = fs.readFileSync(path.join(ROOT, 'public/overview.html'), 'utf8');
  assert.ok(p.includes("(w.time || []).indexOf(BIRDASH_UTILS.localDateStr())"));
  assert.ok(!/birdQuery|SELECT /.test(p));
  for (const l of require('./helpers/langs')) {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, `public/i18n/${l}.json`), 'utf8'));
    for (const k of ['first', 'back', 'back_long', 'rare', 'season', 'record']) assert.ok(j['home_k_' + k], `${l} home_k_${k}`);
    for (const k of ['same', 'more', 'less']) assert.ok(j['home_l_' + k] && j[`home_l_${k}2`], `${l} home_l_${k}`);
  }
});
