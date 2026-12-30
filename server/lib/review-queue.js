'use strict';
/**
 * What waits to be checked, counted once for every page: the menu, the bell,
 * the review page and the Today page.
 *
 * What is asked is a song, as on the Today page (`moments` of lib/today.js):
 * BirdNET and Perch hearing the same bird within a few seconds make one
 * question, and the answer goes to every stored row of the song. A rule of
 * lib/flagging.js must have flagged one of its rows, and nobody have judged it.
 *
 * Two things take away the reasons `nocturnal_day` and `diurnal_night`:
 *   - both detectors name the bird with at least AGREE of confidence. On the
 *     station this was measured on, these were right, and what one detector
 *     heard alone at such an hour was wrong nearly every time, however sure;
 *   - the person asked not to be asked again for that species at that hour
 *     (`quiet`, config/review-quiet.json, undone from the review page).
 * A song flagged for another reason as well is still asked.
 */
const { moments, wholeSong } = require('./today');
const { family } = require('./detectors');
const { RANDOM } = require('./listens');
const { NOT_ASIDE } = require('./set-aside');

const AGREE = 0.7;
const HOUR_RULES = ['nocturnal_day', 'diurnal_night'];
// « I don't know » to a song drawn at random is an answer: it is not asked again.
const ANSWERED = ['confirmed', 'rejected', 'unsure'];
const ANSWER = `CASE WHEN status = 'doubtful' AND ${RANDOM} THEN 'unsure' ELSE status END AS status`;

/** Two detectors, each sure enough. A station with one detector never has it. */
const agreed = rows => new Set(rows.filter(r => r.conf >= AGREE).map(r => family(r.model))).size > 1;

/** { rule: [scientific names] } as stored, whatever the file holds. */
function cleanQuiet(raw) {
  const out = {};
  for (const rule of HOUR_RULES) {
    const l = raw && Array.isArray(raw[rule]) ? raw[rule] : [];
    out[rule] = [...new Set(l.filter(s => typeof s === 'string' && /^[A-Z][a-z]+( [a-z-]+){1,2}$/.test(s)))].sort();
  }
  return out;
}

/** A song as the review page reads it; all: its rows, the weak ones included. */
function item(date, m, all, sci, com, codes) {
  const byConf = [...all].sort((a, b) => b.conf - a.conf), clip = byConf.find(r => r.file);
  return {
    date, time: m.time, times: [...new Set(all.map(r => r.time))].sort(), sci_name: sci, com_name: com,
    confidence: byConf[0].conf, model: byConf[0].model, file_name: clip ? clip.file : null, clip_time: clip ? clip.time : m.time,
    models: byConf.map(r => ({ model: r.model, confidence: r.conf, file_name: r.file })),
    reason_codes: codes, stability_status: null, validation: m.status === 'doubtful' ? 'doubtful' : 'unreviewed',
  };
}

// `+Time`: the rows are found by date and species, then sorted; the index on
// date and time would read the whole day for each species.
const ROWS = `SELECT Time as t, Model as m, Confidence as k, File_Name as f, Audio_Purged_At as gone
  FROM detections WHERE Date = ? AND Sci_Name = ? ORDER BY +Time`;

/**
 * flagged: the items of flagDetections(); conf: the display threshold.
 * → { open: songs with a detection at the threshold or above, newest first;
 *     below: the same question for the songs under it }
 */
async function songs(db, flagged, { conf = 0, quiet = {} } = {}) {
  const pairs = new Map();
  for (const d of flagged) {
    const k = d.date + '|' + d.sci_name;
    if (!pairs.has(k)) pairs.set(k, []);
    pairs.get(k).push(d);
  }
  if (!pairs.size) return { open: [], below: [] };
  const read = db.prepare(ROWS), open = [], below = [], said = new Map();
  const dates = flagged.map(d => d.date).sort();
  for (const v of db.prepare(`SELECT date, time, sci_name, ${ANSWER} FROM vdb.validations WHERE date BETWEEN ? AND ?`).all(dates[0], dates[dates.length - 1])) said.set(`${v.date}|${v.time}|${v.sci_name}`, v.status);
  let turn = 0;
  const mute = cleanQuiet(quiet);
  for (const list of pairs.values()) {
    const { date, sci_name: sci, com_name: com } = list[0];
    const why = new Map(list.map(d => [d.time, d]));
    const rows = read.all(date, sci);
    for (const r of rows) r.st = said.get(`${date}|${r.t}|${sci}`);
    // A whole history holds thousands of species days: the other requests get their turn.
    if (++turn % 100 === 0) await new Promise(r => setImmediate(r));
    const whole = wholeSong(rows, conf);
    const ask = (part, to) => {
      for (const m of moments(part)) {
        if (ANSWERED.includes(m.status) || m.rows.some(r => r.conf >= conf) !== (to === open)) continue;
        const hits = [...new Set(m.rows.map(r => why.get(r.time)).filter(Boolean))];
        if (!hits.length) continue;
        const sure = agreed(m.rows);
        const codes = [...new Set(hits.flatMap(h => h.reason_codes))].filter(c => !HOUR_RULES.includes(c) || !(sure || mute[c].includes(sci)));
        if (!codes.length) continue;
        to.push({ ...item(date, m, to === open ? whole(m) : m.rows, sci, com, codes), stability_status: (hits.find(h => h.stability_status) || {}).stability_status || null });
      }
    };
    ask(rows.filter(r => r.k >= conf), open);
    if (conf > 0) ask(rows, below);
  }
  const newest = (a, b) => (b.date + b.time).localeCompare(a.date + a.time) || a.sci_name.localeCompare(b.sci_name);
  return { open: open.sort(newest), below: below.sort(newest) };
}

/**
 * The songs nobody has judged yet, whatever the rules think of them: one
 * species for its list, all of them for the number of each. Only what can be
 * listened to: a song whose sound is gone cannot be judged from its picture.
 * sci: → the items of songs(), without a reason, newest first
 * no sci: → [{ sci_name, com_name, count }], the most first
 */
const SPECIES = `SELECT Sci_Name AS s, MAX(Com_Name) AS c FROM detections WHERE Date BETWEEN ? AND ? AND Confidence >= ? GROUP BY Sci_Name`;
// By the index on the species: a period of any length costs one read of it.
const LIFE = `SELECT Date AS d, Time AS t, Model AS m, Confidence AS k, File_Name AS f, Audio_Purged_At AS gone
  FROM detections d WHERE Sci_Name = ? AND Date BETWEEN ? AND ? AND ${NOT_ASIDE} ORDER BY Date, Time`;
async function unjudged(db, { dateFrom, dateTo, conf = 0, sci = null, status = 'open' }) {
  const read = db.prepare(LIFE), judged = db.prepare(`SELECT date, time, ${ANSWER} FROM vdb.validations WHERE sci_name = ?`), out = [];
  const names = sci ? [{ s: sci, c: (db.prepare('SELECT Com_Name AS c FROM detections WHERE Sci_Name = ? ORDER BY Date DESC LIMIT 1').get(sci) || {}).c || sci }]
    : db.prepare(SPECIES).all(dateFrom, dateTo, conf);
  for (const { s, c } of names) {
    const said = new Map(judged.all(s).map(v => [v.date + v.time, v.status])), days = new Map();
    for (const r of read.all(s, dateFrom, dateTo)) { r.st = said.get(r.d + r.t); if (!days.has(r.d)) days.set(r.d, []); days.get(r.d).push(r); }
    let count = 0;
    for (const [date, rows] of days) {
      const shown = moments(rows.filter(r => r.k >= conf)).filter(m => !ANSWERED.includes(m.status) && (status === 'open' || (m.status === 'doubtful') === (status === 'doubtful')) && m.rows.some(r => r.file));
      if (!sci) { count += shown.length; continue; }
      if (!shown.length) continue;
      const whole = wholeSong(rows, conf);
      for (const m of shown) out.push(item(date, m, whole(m), s, c, []));
    }
    if (!sci && count) out.push({ sci_name: s, com_name: c, count });
    await new Promise(r => setImmediate(r));
  }
  return sci ? out.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)) : out.sort((a, b) => b.count - a.count || a.sci_name.localeCompare(b.sci_name));
}

module.exports = { AGREE, HOUR_RULES, songs, unjudged, agreed, cleanQuiet };
