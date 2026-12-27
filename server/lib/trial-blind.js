'use strict';
/**
 * Listening without knowing who heard (Models page).
 *
 * The model on trial and the station disagree on some songs. Counting them
 * does not say who is right: songs are drawn on both sides, mixed, and
 * listened to without the side nor the score. The share right on each side
 * then tells what the new model really adds, and what it misses.
 *
 * The draw is even among the songs of a side at the score of the page. The
 * score cuts each side in slices: an answer keeps its meaning at another
 * score, once every slice weighs what it holds.
 */
const { apart, at } = require('./trial');
const { share } = require('./quality');

const SIDES = ['trial', 'station'], ROUND = 20, LEAST = 8, COVERED = 0.7;
const SLICES = [0.5, 0.65, 0.8];
const cellOf = score => SLICES.filter(s => score >= s).length;      // 0: not heard at all by the model on trial

/** Every song only one side heard: { side, sci, com, d, t, score, rows }. x: as apart(), every score. */
function disagreements(x, conf) {
  const out = [];
  for (const s of apart({ ...x, conf })) {
    for (const r of s.trial) out.push({ side: 'trial', sci: s.sci, com: s.com, d: r.Date, t: r.Time, score: r.Confidence, row: r });
    for (const q of s.station) out.push({ side: 'station', sci: s.sci, com: s.com, d: q.rows[0].d, t: q.rows[0].t, score: q.score, rows: q.rows });
  }
  return out;
}

const shuffle = (list, rnd = Math.random) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const near = (a, b) => a.side === b.side && a.sci === b.sci && Math.abs(at(a.d, a.t) - at(b.d, b.t)) <= 15;

/**
 * n songs, half on each side when both have enough, in an order that says
 * nothing. taken: songs already drawn. sound: song -> its clip, or null.
 */
function draw(songs, taken, sound, n = ROUND, rnd = Math.random) {
  const seen = new Set(taken.map(x => x.side + x.sci + x.d)), free = {};
  for (const side of SIDES) free[side] = shuffle(songs.filter(s => s.side === side && !(seen.has(s.side + s.sci + s.d) && taken.some(x => near(x, s)))), rnd);
  const pick = (side, k) => { const out = []; while (out.length < k && free[side].length) { const s = free[side].pop(), clip = sound(s); if (clip) out.push({ ...s, clip }); } return out; };
  const a = pick('trial', n / 2), b = pick('station', n - a.length), more = b.length < n / 2 ? pick('trial', n - a.length - b.length) : [];
  return shuffle([...a, ...b, ...more], rnd);
}

/** The share right on each side at a score, in percent. Answers to songs drawn
 *  at 65 % say nothing of those between 50 and 65: when the slices listened to
 *  hold too few of the songs, no figure is given (other: true). answers: { side, score, verdict }. */
function read(songs, answers, conf) {
  const out = {};
  for (const side of SIDES) {
    const mine = songs.filter(s => s.side === side), held = new Map(), n = new Map();
    for (const s of mine) held.set(cellOf(s.score), (held.get(cellOf(s.score)) || 0) + 1);
    const all = answers.filter(x => x.side === side && (side === 'trial' ? x.score >= conf : x.score < conf)), said = all.filter(x => x.verdict === 'right' || x.verdict === 'wrong');
    for (const x of said) n.set(cellOf(x.score), (n.get(cellOf(x.score)) || 0) + 1);
    const w = said.map(x => ({ cell: cellOf(x.score), ok: x.verdict === 'right', w: (held.get(cellOf(x.score)) || 0) / n.get(cellOf(x.score)) })).filter(x => x.w > 0);
    const covered = [...n.keys()].reduce((a, c) => a + (held.get(c) || 0), 0) / (mine.length || 1), enough = w.length >= LEAST;
    const r = enough && covered >= COVERED ? share(w, x => x.cell) : null;
    out[side] = { songs: mine.length, n: said.length, unsure: all.filter(x => x.verdict === 'unsure').length, right: said.filter(x => x.verdict === 'right').length,
      ...(r ? { p: r.p, lo: r.lo, hi: r.hi, few: r.few } : enough ? { other: true } : {}) };
  }
  return out;
}

module.exports = { SIDES, ROUND, LEAST, cellOf, disagreements, draw, read };
