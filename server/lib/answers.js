'use strict';
/**
 * The answers given on songs, and their history.
 *
 * `validations` (birdash.db) holds what is true now, one row per date, time and
 * species: every page reads it. `answers` holds what was said, one row added per
 * detection each time, never changed nor deleted: when, by whom, what stood
 * before, on which page, with how many other songs, and whether the clip had
 * been played. Going back on an answer is written there as well.
 *
 *   status    confirmed, rejected, doubtful, or '' when nothing stands any more
 *   was_*     what stood before, given back by undo()
 *   click     same number for all the rows of one click (its first id)
 *   songs     songs answered by that click; NULL when unknown
 *   played    1 or 0; NULL when the page did not say
 *   undone    for a step back: the id of the answer taken back
 *   page      'before': given before 1.161.0, or by a version without history
 */
const VALIDATIONS = `CREATE TABLE IF NOT EXISTS validations (
  date TEXT, time TEXT, sci_name TEXT, status TEXT DEFAULT 'unreviewed', notes TEXT DEFAULT '', updated_at TEXT, heard TEXT,
  PRIMARY KEY(date, time, sci_name))`;
const SCHEMA = `CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, who TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL, time TEXT NOT NULL, sci_name TEXT NOT NULL,
  status TEXT NOT NULL, heard TEXT, notes TEXT NOT NULL DEFAULT '',
  was TEXT NOT NULL DEFAULT '', was_heard TEXT, was_notes TEXT NOT NULL DEFAULT '', was_at TEXT,
  page TEXT NOT NULL DEFAULT '', click INTEGER NOT NULL DEFAULT 0, songs INTEGER, played INTEGER, undone INTEGER
);
CREATE INDEX IF NOT EXISTS idx_answers_song ON answers(date, time, sci_name);`;

const BEFORE = 'before';
const KEY = 'date = ? AND time = ? AND sci_name = ?';
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** One song: a species in the same ten minutes (as in listens.js). */
const songOf = d => `${d.sci_name}|${d.date}|${String(d.time).slice(0, 4)}`;

const INSERT = `INSERT INTO answers (at, who, date, time, sci_name, status, heard, notes, was, was_heard, was_notes, was_at, page, click, songs, played, undone)
  VALUES (@at, @who, @date, @time, @sci_name, @status, @heard, @notes, @was, @was_heard, @was_notes, @was_at, @page, @click, @songs, @played, @undone)`;
const row = o => ({ who: '', heard: null, notes: '', was: '', was_heard: null, was_notes: '', was_at: null, page: '', click: 0, songs: null, played: null, undone: null, ...o });

/**
 * Brings the history up to what stands: the answers from before it existed, or
 * given since by an older version put back, or by a copy put back. The date of
 * the answer is kept. Returns how many were added.
 */
function catchUp(db) {
  return db.transaction(() => {
    const last = 'SELECT a.* FROM answers a JOIN (SELECT MAX(id) AS id FROM answers GROUP BY date, time, sci_name) m ON m.id = a.id';
    const come = db.prepare(`SELECT v.date, v.time, v.sci_name, v.status, v.heard, COALESCE(v.notes, '') AS notes, COALESCE(v.updated_at, '') AS at,
        COALESCE(a.status, '') AS was, a.heard AS was_heard, COALESCE(a.notes, '') AS was_notes, a.at AS was_at
      FROM validations v LEFT JOIN (${last}) a ON a.date = v.date AND a.time = v.time AND a.sci_name = v.sci_name
      WHERE v.status <> 'unreviewed' AND (a.id IS NULL OR a.status <> v.status OR a.heard IS NOT v.heard) ORDER BY v.updated_at, v.date, v.time`).all();
    const gone = db.prepare(`SELECT a.date, a.time, a.sci_name, a.status AS was, a.heard AS was_heard, a.notes AS was_notes, a.at AS was_at
      FROM (${last}) a LEFT JOIN validations v ON v.date = a.date AND v.time = a.time AND v.sci_name = a.sci_name
      WHERE a.status <> '' AND (v.status IS NULL OR v.status = 'unreviewed')`).all();
    const add = db.prepare(INSERT), at = now();
    for (const r of come) add.run(row({ ...r, page: BEFORE }));
    for (const r of gone) add.run(row({ ...r, at, status: '', page: BEFORE }));
    return come.length + gone.length;
  })();
}

/** Tools shared by give() and undo(), prepared once per call. */
function tools(db) {
  const put = db.prepare(`INSERT INTO validations (date, time, sci_name, status, notes, updated_at, heard) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(date, time, sci_name) DO UPDATE SET status = excluded.status, notes = excluded.notes, updated_at = excluded.updated_at, heard = excluded.heard`);
  const del = db.prepare(`DELETE FROM validations WHERE ${KEY}`), add = db.prepare(INSERT);
  const see = db.prepare(`SELECT status, heard, COALESCE(notes, '') AS notes, updated_at FROM validations WHERE ${KEY}`);
  const click = db.prepare('UPDATE answers SET click = ? WHERE id = ?');
  let first = 0;
  return {
    see: d => { const v = see.get(d.date, d.time, d.sci_name); return v && v.status !== 'unreviewed' ? v : null; },
    set: (d, v) => (v ? put.run(d.date, d.time, d.sci_name, v.status, v.notes, v.at, v.heard) : del.run(d.date, d.time, d.sci_name)),
    note: o => { const id = Number(add.run(row({ ...o, click: first })).lastInsertRowid); if (!first) { first = id; click.run(id, id); } return id; },
  };
}
const stood = v => ({ was: v ? v.status : '', was_heard: v ? v.heard : null, was_notes: v ? v.notes : '', was_at: v ? v.updated_at : null });

/**
 * One click: the same answer for every row of `dets` ({ date, time, sci_name }).
 * notes: the tag of a random draw; without one, the tag that stood is kept.
 * played: a function of a row, or null when the page did not say.
 */
function give(db, dets, { status, heard = null, notes = '', who = '', page = '', played = null }) {
  // One click, one time: listens.js and share.js tell a batch by it.
  const at = now(), songs = new Set(dets.map(songOf)).size;
  db.transaction(() => {
    const T = tools(db);
    for (const d of dets) {
      const v = T.see(d), tag = notes || (v ? v.notes : '');
      T.set(d, { status, heard, notes: tag, at });
      T.note({ at, who, date: d.date, time: d.time, sci_name: d.sci_name, status, heard, notes: tag, ...stood(v), page, songs, played: played ? (played(d) ? 1 : 0) : null });
    }
  })();
  return dets.map(() => ({ status, heard: heard || '' }));
}

/** The answer that made what stands now: the newest one not taken back. */
function standing(rows) {
  const back = new Set(rows.map(r => r.undone).filter(Boolean));
  return rows.filter(r => !r.undone && !back.has(r.id)).pop() || null;
}

/**
 * Takes back the last answer of each row: what stood before returns, with its
 * date and its tag, or nothing. Returns what stands now, row by row.
 */
function undo(db, dets, { who = '', page = '' } = {}) {
  const at = now(), songs = new Set(dets.map(songOf)).size, out = [];
  db.transaction(() => {
    const T = tools(db), read = db.prepare(`SELECT * FROM answers WHERE ${KEY} ORDER BY id`);
    for (const d of dets) {
      const v = T.see(d), r = standing(read.all(d.date, d.time, d.sci_name));
      // Written by something that keeps no history: nothing is known to go back to.
      const known = r && v && r.status === v.status && (r.heard || null) === (v.heard || null);
      const old = known && r.was ? { status: r.was, heard: r.was_heard, notes: r.was_notes, at: r.was_at } : null;
      if (v) {
        T.set(d, old);
        T.note({ at, who, date: d.date, time: d.time, sci_name: d.sci_name, status: old ? old.status : '', heard: old ? old.heard : null, notes: old ? old.notes : '', ...stood(v), page, songs, undone: known ? r.id : null });
      }
      out.push({ status: old ? old.status : '', heard: (old && old.heard) || '' });
    }
  })();
  return out;
}

/** What was said about a detection, the newest first. */
function history(db, d) {
  return db.prepare(`SELECT at, who, status, heard, notes, was, page, songs, played, undone FROM answers WHERE ${KEY} ORDER BY id DESC`).all(d.date, d.time, d.sci_name)
    .map(r => ({ at: r.at.replace(' ', 'T') + (/Z$/.test(r.at) ? '' : 'Z'), who: r.who, status: r.status, heard: r.heard || '', random: /^calibration/.test(r.notes), before: r.page === BEFORE,
      page: r.page === BEFORE ? '' : r.page, songs: r.songs, played: r.played === null ? null : !!r.played, undo: !!r.undone || (!r.status && !!r.was) }));
}

module.exports = { VALIDATIONS, SCHEMA, catchUp, give, undo, history, standing, songOf };
