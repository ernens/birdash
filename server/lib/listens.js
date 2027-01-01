'use strict';
/**
 * What the answers given by hand are worth, species by species.
 *
 * Three kinds of answers are kept in the validations:
 *   - random listens: clips drawn at random. Notes 'calibration' for a draw
 *     over the whole station, 'calibration-species' for one species at a time.
 *     '-ref' at the end: the clip was compared with a reference recording
 *     before the answer (public/js/bird-reference.js). The only ones that
 *     measure anything;
 *   - answers one by one: someone opened a detection. Most looked suspicious,
 *     so they say whether a species is there, not how often it is right;
 *   - rejections in a batch: several songs with the same second. Nobody says
 *     they were listened to. They set the detections aside and prove nothing.
 *
 * With a start date (LISTEN_SINCE in birdnet.conf: a new microphone, a hum that
 * is gone), only recordings from that day are drawn and counted. The answers
 * from before are kept: without the date they count again.
 */
const { NOT_ASIDE } = require('./set-aside');
const { wilson } = require('./quality');

const RANDOM = "notes LIKE 'calibration%'", SPECIES_TAG = 'calibration-species';
const BATCH = 5;                    // songs answered in the same second
const WANTED = 10, LEAST = 5;       // listens settled: to call a species reliable, to say anything
const TIRED = 20;                   // listens after which a species is no longer proposed
const SESSION = 2;                  // species in a sitting
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const isRandom = notes => /^calibration/.test(notes || '');
const sinceOf = conf => (ISO.test((conf && conf.LISTEN_SINCE) || '') ? conf.LISTEN_SINCE : null);

/** One song: a species in the same ten minutes. A song is stored as several rows. */
const songOf = r => `${r.s}|${r.date}|${String(r.time).slice(0, 4)}`;

/** sci -> { confirmed, rejected, batch, randomRight, randomWrong, unsure }; rejected: one by one, or drawn at random. */
function checksOf(db) {
  const rows = db.prepare('SELECT sci_name as s, date, time, status, notes, updated_at as at FROM vdb.validations').all();
  const songs = new Map(), out = new Map();
  for (const r of rows) if (r.status === 'rejected' && !isRandom(r.notes) && r.at) { if (!songs.has(r.at)) songs.set(r.at, new Set()); songs.get(r.at).add(songOf(r)); }
  for (const r of rows) {
    if (!out.has(r.s)) out.set(r.s, { confirmed: 0, rejected: 0, batch: 0, randomRight: 0, randomWrong: 0, unsure: 0 });
    const c = out.get(r.s), random = isRandom(r.notes);
    if (r.status === 'confirmed') { c.confirmed++; if (random) c.randomRight++; }
    else if (r.status === 'rejected') { if (random) { c.rejected++; c.randomWrong++; } else if (r.at && songs.get(r.at).size >= BATCH) c.batch++; else c.rejected++; }
    else if (r.status === 'doubtful' && random) c.unsure++;
  }
  return out;
}

/**
 * What can be said, from the interval at 95 %:
 *   wrong      surely less than one in two is right
 *   sure       ten listens or more, and surely more than seven in ten
 *   uncertain  mistakes were heard, and the listens do not decide
 *   none       fewer than five listens, or fewer than ten without a mistake:
 *              seven right out of seven is no reason to doubt a species
 */
function levelOf(ok, n) {
  if (n < LEAST) return 'none';
  const w = wilson(ok / n, n);
  return w.hi < 50 ? 'wrong' : n >= WANTED && w.lo >= 70 ? 'sure' : ok === n ? 'none' : 'uncertain';
}

/** Random listens of the songs of `since` to `until`, among the detections shown (conf and more): sci -> { ok, n, unsure, from, to, p, lo, hi, level }. */
function measures(db, conf, since, until) {
  // A clip that both detectors kept is one listen.
  const rows = db.prepare(`SELECT s, st, date(MIN(at)) as a, date(MAX(at)) as b, COUNT(*) as n FROM (
      SELECT v.sci_name as s, v.status as st, v.updated_at as at, MAX(d.Confidence) as k
      FROM vdb.validations v CROSS JOIN detections d ON d.Date = v.date AND d.Time = v.time AND d.Sci_Name = v.sci_name
      WHERE v.${RANDOM} AND v.date BETWEEN ? AND ? GROUP BY v.date, v.time, v.sci_name)
    WHERE k >= ? GROUP BY s, st`).all(since || '0000', until || '9999', conf);
  const out = new Map();
  for (const r of rows) {
    const m = out.get(r.s) || { ok: 0, n: 0, unsure: 0, from: r.a, to: r.b };
    if (r.st === 'confirmed') { m.ok += r.n; m.n += r.n; } else if (r.st === 'rejected') m.n += r.n; else if (r.st === 'doubtful') m.unsure += r.n;
    if (r.a < m.from) m.from = r.a;
    if (r.b > m.to) m.to = r.b;
    out.set(r.s, m);
  }
  for (const m of out.values()) Object.assign(m, m.n ? wilson(m.ok / m.n, m.n) : {}, { level: levelOf(m.ok, m.n) });
  return out;
}
/** The same listens, with a reference recording and without: does it change the answers? { with: { ok, n }, without: { ok, n } } */
function references(db, conf, since) {
  const out = { with: { ok: 0, n: 0 }, without: { ok: 0, n: 0 } };
  for (const r of db.prepare(`SELECT v.notes LIKE '%-ref' as ref, v.status = 'confirmed' as ok FROM vdb.validations v
    WHERE v.${RANDOM} AND v.status IN ('confirmed', 'rejected') AND v.date >= ?
      AND EXISTS (SELECT 1 FROM detections d WHERE d.Date = v.date AND d.Time = v.time AND d.Sci_Name = v.sci_name AND d.Confidence >= ?)`).all(since || '0000', conf)) {
    const x = out[r.ref ? 'with' : 'without']; x.n++; x.ok += r.ok;
  }
  return out;
}
const NOTHING = { ok: 0, n: 0, unsure: 0, level: 'none' };

/** The clips that can still be drawn, from a day on. Params: day, conf.
 *  CAST: the columns are declared DATE and TIME. Compared as they are, SQLite reads every
 *  answer for every clip (2 s for a common species, 12 s for all of them). */
const FREE = `FROM detections d WHERE d.Date >= ? AND d.Confidence >= ? AND COALESCE(d.File_Name, '') != '' AND d.Audio_Purged_At IS NULL AND ${NOT_ASIDE}
  AND NOT EXISTS (SELECT 1 FROM vdb.validations v WHERE v.date = CAST(d.Date AS TEXT) AND v.time = CAST(d.Time AS TEXT) AND v.sci_name = d.Sci_Name)`;

const shuffle = (list, rnd = Math.random) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** k rows, from different hours as long as there are some: ten calls of one bird in a row are one listen. */
function spread(rows, k, rnd) {
  const hours = new Map();
  for (const r of shuffle(rows, rnd)) { const h = r.Date + String(r.Time).slice(0, 2); if (!hours.has(h)) hours.set(h, []); hours.get(h).push(r); }
  const out = [];
  for (let turn = 0; out.length < k; turn++) {
    const round = [...hours.values()].map(l => l[turn]).filter(Boolean);
    if (!round.length) break;
    out.push(...round.slice(0, k - out.length));
  }
  return out;
}

/**
 * The clips of a sitting: ten of the species asked for, or what is missing to
 * the most detected ones that lack listens. list: [{ sci }], most detected first.
 */
function drawSpecies(db, { from, conf, sci, list, measures: known, rnd }) {
  const read = db.prepare(`SELECT d.Date, d.Time, d.Sci_Name, d.Com_Name, d.Confidence, d.Model, d.File_Name ${FREE} AND d.Sci_Name = ?`), out = [];
  let left = sci ? 1 : SESSION;
  for (const s of sci ? [{ sci }] : list) {
    if (!left) break;
    const m = known.get(s.sci) || NOTHING;
    if (!sci && (m.n >= WANTED || m.n + m.unsure >= TIRED)) continue;
    const rows = read.all(from, conf, s.sci);
    if (rows.length < (sci ? 1 : LEAST)) continue;
    out.push(...spread(rows, sci ? WANTED : WANTED - m.n, rnd));
    left--;
  }
  return shuffle(out, rnd);
}

module.exports = { RANDOM, SPECIES_TAG, BATCH, WANTED, LEAST, TIRED, references, NOTHING, isRandom, sinceOf, checksOf, levelOf, measures, FREE, spread, drawSpecies };
