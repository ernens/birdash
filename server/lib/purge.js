'use strict';
/**
 * Trash for detections (Purge page): what a filter selects, what is protected,
 * and the moves to the trash, back, and out of it.
 *
 * - A row goes from `detections` to `detections_trashed`, its sound and picture
 *   from Extracted/By_Date to Trashed/By_Date (a rename on the same disk).
 * - A clip that another row still plays (shared names, before 1.92.0) is
 *   copied, never taken away.
 * - A detection confirmed by hand, or listened to in a random draw (the Quality
 *   page counts on those), stays where it is unless asked by name (`force`).
 * - The rows to trash are named by number AND by what the page showed: a row
 *   that is no longer the same is left alone.
 * - Everything a request trashes shares one `trashed_at`: that is the batch
 *   that can be undone, or deleted for good, in one go.
 */
const { DETECTORS, only } = require('./detectors');
const path = require('path');
const fsp = require('fs').promises;
const { NAME_RE, clipInUse } = require('./clip-files');
const { isRandom } = require('./listens');
const deletions = require('./deletions');

const RETENTION_DAYS = () => { const n = parseInt(process.env.BIRDASH_TRASH_RETENTION_DAYS || '90', 10); return n > 0 ? n : 0; };
const SCAN_CAP = 50000;     // files looked for on disk, one by one
const SAMPLE = 400;         // files measured to estimate a size
const EXTS = ['', '.png'];  // the sound and its picture
const COLS = 'Date, Time, Sci_Name, Com_Name, Confidence, Lat, Lon, Cutoff, Week, Sens, Overlap, File_Name, Model, Source, Audio_Purged_At, Audio_Missing';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const breathe = () => new Promise(r => setImmediate(r));

const trashRoot = songsDir => path.resolve(songsDir, '..', '..', 'Trashed', 'By_Date');
/** Where the clip of a row lives and where it goes; null without a clip. */
function pathsOf(name, songsDir) {
  const m = NAME_RE.exec(name || '');
  // The names come from the engine; one that would leave the folder is refused.
  if (!m || /[/\\]|\.\./.test(name)) return null;
  return { live: path.join(songsDir, m[2], m[1], name), trash: path.join(trashRoot(songsDir), m[2], m[1], name) };
}
const keyOf = r => [r.Date, r.Time, r.Sci_Name, r.Model || ''].join('|');

// ── What a filter selects ───────────────────────────────────────────────────

/** A filter as sent by the page (query string or JSON), only what is known. */
function readFilter(x) {
  const get = k => (typeof x.get === 'function' ? x.get(k) : x[k]);
  const num = k => { const v = get(k); const n = v === '' || v == null ? NaN : Number(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null; };
  const str = k => { const v = get(k); return typeof v === 'string' ? v : ''; };
  const f = {
    view: str('view') === 'trash' ? 'trash' : 'active',
    status: ['rejected', 'confirmed', 'doubtful', 'none'].includes(str('status')) ? str('status') : '',
    sci: str('sci'), from: DAY.test(str('from')) ? str('from') : '', to: DAY.test(str('to')) ? str('to') : '',
    min: num('min'), max: num('max'), det: DETECTORS.includes(str('det')) ? str('det') : '',
    nosound: ['1', 'true', true].includes(get('nosound')), batch: parseInt(get('batch'), 10) || 0,
  };
  f.empty = f.view === 'active' && !f.status && !f.sci && !f.from && !f.to && f.min === null && f.max === null && !f.det && !f.nosound;
  return f;
}

// The columns are declared DATE and TIME: compared as they are, SQLite cannot use
// the index of the listens and goes through those of the species for each row.
const LISTEN = t => `v.date = CAST(${t}.Date AS TEXT) AND v.time = CAST(${t}.Time AS TEXT) AND v.sci_name = ${t}.Sci_Name`;

/** FROM and WHERE, with the listens as `v`. The short table drives when it can. */
function sqlOf(f) {
  const on = 'v.date = d.Date AND v.time = d.Time AND v.sci_name = d.Sci_Name';
  const table = f.view === 'trash' ? 'detections_trashed' : 'detections';
  const judged = f.status && f.status !== 'none';
  const w = [], params = [];
  const add = (sql, ...p) => { w.push(sql); params.push(...p); };
  if (judged) add('v.status = ?', f.status);
  if (f.status === 'none') w.push('v.status IS NULL');
  if (f.sci) add('d.Sci_Name = ?', f.sci);
  if (f.from) add('d.Date >= ?', f.from);
  if (f.to) add('d.Date <= ?', f.to);
  if (f.min !== null) add('d.Confidence >= ?', f.min);
  if (f.max !== null) add('d.Confidence < ?', f.max);
  if (f.det) w.push(only(f.det, 'd.Model'));
  if (f.batch) add('d.trashed_at = ?', f.batch);
  return {
    from: judged ? `vdb.validations v CROSS JOIN ${table} d ON ${on}` : `${table} d LEFT JOIN vdb.validations v ON ${LISTEN('d')}`,
    bare: judged || f.status ? null : `${table} d`,
    where: w.length ? 'WHERE ' + w.join(' AND ') : '', params,
    id: f.view === 'trash' ? 'd.id' : 'd.rowid', order: f.view === 'trash' ? 'd.trashed_at DESC, d.Date DESC, d.Time DESC' : 'd.Date DESC, d.Time DESC',
  };
}
const and = (where, more) => (where ? `${where} AND ${more}` : `WHERE ${more}`);
const NO_NAME = "(COALESCE(d.File_Name,'') = '' OR d.Audio_Purged_At IS NOT NULL)";
const PROTECTED = "(v.status = 'confirmed' OR v.notes LIKE 'calibration%' OR v.heard IS NOT NULL)";

/**
 * Rows without a sound: those the base knows, and, when few enough rows are
 * left by the other filters, those whose file is no longer on the disk.
 * Resolves to { ids: Set, scanned }.
 */
async function withoutSound(db, f, songsDir) {
  const q = sqlOf(f), from = q.bare || q.from;
  const ids = new Set(db.prepare(`SELECT ${q.id} FROM ${from} ${and(q.where, NO_NAME)}`).pluck().all(...q.params));
  const n = db.prepare(`SELECT COUNT(*) FROM ${from} ${q.where}`).pluck().get(...q.params);
  if (n > SCAN_CAP) return { ids, scanned: false };
  const rows = db.prepare(`SELECT ${q.id} as id, d.File_Name as f FROM ${from} ${and(q.where, 'NOT ' + NO_NAME)}`).all(...q.params);
  for (let i = 0; i < rows.length; i += 64) {
    await Promise.all(rows.slice(i, i + 64).map(async r => {
      const p = pathsOf(r.f, songsDir);
      try { if (!p) throw 0; await fsp.access(f.view === 'trash' ? p.trash : p.live); } catch { ids.add(r.id); }
    }));
  }
  return { ids, scanned: true };
}

const FIELDS = `d.Date, d.Time, d.Sci_Name, d.Com_Name, d.Confidence, d.Model, d.Source, d.File_Name, d.Audio_Purged_At, v.status as st, v.notes as notes, v.heard as heard`;
const shown = f => r => ({
  id: r.id, key: keyOf(r), date: r.Date, time: r.Time, sci: r.Sci_Name, com: r.Com_Name, conf: r.Confidence, model: r.Model, source: r.Source || '',
  file: r.Audio_Purged_At ? '' : r.File_Name || '', status: r.st || '', random: isRandom(r.notes), at: f.view === 'trash' ? r.trashed_at : undefined,
});

const AMONG = q => and(q.where, `${q.id} IN (SELECT value FROM json_each(?))`);

/** One page of a filter, and how many rows it holds. */
async function list(db, f, songsDir, limit, offset) {
  const q = sqlOf(f), extra = f.view === 'trash' ? ', d.trashed_at' : '';
  const read = `SELECT ${q.id} as id, ${FIELDS}${extra} FROM ${q.from} ${q.where} ORDER BY ${q.order}`;
  if (!f.nosound) {
    const total = db.prepare(`SELECT COUNT(*) FROM ${q.bare || q.from} ${q.where}`).pluck().get(...q.params);
    return { total, scanned: null, rows: db.prepare(read + ' LIMIT ? OFFSET ?').all(...q.params, limit, offset).map(shown(f)) };
  }
  const { ids, scanned } = await withoutSound(db, f, songsDir);
  const rows = db.prepare(`SELECT ${q.id} as id, ${FIELDS}${extra} FROM ${q.from} ${AMONG(q)} ORDER BY ${q.order} LIMIT ? OFFSET ?`)
    .all(...q.params, JSON.stringify([...ids]), limit, offset).map(shown(f));
  return { total: ids.size, scanned, rows };
}

/** Every row of a filter, with what decides whether it may go. */
async function all(db, f, songsDir) {
  const q = sqlOf(f);
  const ids = f.nosound ? JSON.stringify([...(await withoutSound(db, f, songsDir)).ids]) : null;
  const rows = db.prepare(`SELECT ${q.id} as id, ${FIELDS} FROM ${q.from} ${ids ? AMONG(q) : q.where} ORDER BY ${q.order}`).all(...q.params, ...(ids ? [ids] : []));
  return rows;
}
const isProtected = r => r.st === 'confirmed' || isRandom(r.notes) || !!r.heard;   // heard: another bird was recognised there

/** Bytes of the clips of some rows, estimated from a sample when there are many. */
async function bytesOf(rows, songsDir, where) {
  const names = [...new Set(rows.map(r => (r.Audio_Purged_At ? '' : r.File_Name)).filter(Boolean))];
  const step = Math.max(1, names.length / SAMPLE);
  let n = 0, sum = 0;
  for (let i = 0; Math.floor(i) < names.length; i += step) {
    const p = pathsOf(names[Math.floor(i)], songsDir); n++;
    if (p) for (const e of EXTS) sum += await fsp.stat(p[where] + e).then(s => s.size, () => 0);
  }
  return { bytes: n ? Math.round(sum / n * names.length) : 0, estimated: step > 1 };
}

/** What would happen, before it happens. */
async function summary(db, f, songsDir) {
  const rows = await all(db, f, songsDir), held = f.view === 'active' ? rows.filter(isProtected) : [];
  const go = held.length ? rows.filter(r => !isProtected(r)) : rows;
  const sp = new Map();
  for (const r of go) { const s = sp.get(r.Sci_Name) || { sci: r.Sci_Name, com: r.Com_Name, n: 0 }; s.n++; sp.set(r.Sci_Name, s); }
  const days = new Set(go.map(r => r.Date)), sorted = [...days].sort();
  return {
    total: rows.length, n: go.length, days: days.size, from: sorted[0] || null, to: sorted[sorted.length - 1] || null,
    species: [...sp.values()].sort((a, b) => b.n - a.n).slice(0, 8), speciesCount: sp.size,
    judged: { rejected: go.filter(r => r.st === 'rejected').length, doubtful: go.filter(r => r.st === 'doubtful').length },
    held: { confirmed: held.filter(r => r.st === 'confirmed' && !isRandom(r.notes)).length, random: held.filter(r => isRandom(r.notes)).length },
    ...(await bytesOf(go, songsDir, f.view === 'trash' ? 'trash' : 'live')),
  };
}

// ── The moves ───────────────────────────────────────────────────────────────

async function moveClip(from, to, copy) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  for (const e of EXTS) {
    try {
      if (copy) await fsp.copyFile(from + e, to + e); else await fsp.rename(from + e, to + e);
    } catch (err) { if (err.code !== 'ENOENT') throw err; }   // gone already: the row still goes
  }
}
const inTrash = (db, name, id) => !!name && !!db.prepare('SELECT 1 FROM detections_trashed WHERE File_Name = ? AND id <> ? LIMIT 1').get(name, id);

/**
 * Trashes rows [{ id, key }]. ctx: dbWrite, SONGS_DIR. tick(done) after each;
 * returning false stops there. Resolves to { batch, done, held, failed, days }
 * — `days`: those whose totals change; a rejected detection counted nowhere.
 */
async function trash(ctx, items, { force = false, tick = () => true, step = () => {} } = {}) {
  const { dbWrite: db, SONGS_DIR } = ctx;
  const read = db.prepare(`SELECT d.rowid as id, d.*, v.status as st, v.notes as notes FROM detections d
    LEFT JOIN vdb.validations v ON ${LISTEN('d')} WHERE d.rowid = ?`);
  const put = db.prepare(`INSERT INTO detections_trashed (${COLS}, trashed_at, original_path) SELECT ${COLS}, ?, ? FROM detections WHERE rowid = ?`);
  const drop = db.prepare('DELETE FROM detections WHERE rowid = ?');
  const last = db.prepare('SELECT MAX(trashed_at) FROM detections_trashed').pluck().get() || 0;
  const out = { batch: Math.max(Math.floor(Date.now() / 1000), last + 1), done: 0, held: 0, failed: [], days: new Set(), stopped: false };
  let i = 0;
  for (const it of items) {
    const r = read.get(it.id);
    if (!r || keyOf(r) !== it.key) out.failed.push({ key: it.key, why: 'changed' });
    else if (!force && isProtected(r)) out.held++;
    else {
      const p = pathsOf(r.File_Name, SONGS_DIR);
      try {
        // The files first: a move that fails leaves the row where it was.
        if (p) await moveClip(p.live, p.trash, clipInUse(db, r.File_Name, [r.id]));
        db.transaction(() => { put.run(out.batch, p ? p.live : null, r.id); drop.run(r.id); })();
        out.done++;
        if (r.st !== 'rejected') out.days.add(r.Date);
      } catch (e) { out.failed.push({ key: it.key, why: e.message }); }
    }
    if (++i % 100 === 0) { step(); await breathe(); }
    if (tick(i) === false) { out.stopped = i < items.length; break; }
  }
  step();
  return out;
}

/** Puts trashed rows (ids) back. Same shape of answer as trash(). */
async function restore(ctx, ids, { tick = () => true, step = () => {} } = {}) {
  const { dbWrite: db, SONGS_DIR } = ctx;
  const read = db.prepare(`SELECT t.*, v.status as st FROM detections_trashed t
    LEFT JOIN vdb.validations v ON ${LISTEN('t')} WHERE t.id = ?`);
  const there = db.prepare("SELECT 1 FROM detections WHERE Date = ? AND Time = ? AND Sci_Name = ? AND COALESCE(Model,'') = ? LIMIT 1");
  const put = db.prepare(`INSERT INTO detections (${COLS}) SELECT ${COLS} FROM detections_trashed WHERE id = ?`);
  const drop = db.prepare('DELETE FROM detections_trashed WHERE id = ?');
  const out = { done: 0, failed: [], days: new Set(), stopped: false };
  let i = 0;
  for (const id of ids) {
    const r = read.get(id);
    if (!r) out.failed.push({ key: String(id), why: 'changed' });
    else if (there.get(r.Date, r.Time, r.Sci_Name, r.Model || '')) out.failed.push({ key: keyOf(r), why: 'exists' });
    else {
      const p = pathsOf(r.File_Name, SONGS_DIR);
      try {
        if (p) await moveClip(p.trash, p.live, inTrash(db, r.File_Name, id));
        db.transaction(() => { put.run(id); drop.run(id); })();
        out.done++;
        if (r.st !== 'rejected') out.days.add(r.Date);
      } catch (e) { out.failed.push({ key: keyOf(r), why: e.message }); }
    }
    if (++i % 100 === 0) { step(); await breathe(); }
    if (tick(i) === false) { out.stopped = i < ids.length; break; }
  }
  step();
  await prune(SONGS_DIR);
  return out;
}

/** Deletes trashed rows (ids) and their files for good, and writes that it did (deletions.js). */
async function destroy(ctx, ids, { tick = () => true, why = 'hand', who = '' } = {}) {
  const { dbWrite: db, SONGS_DIR } = ctx;
  const read = db.prepare('SELECT id, File_Name, Date, Time, Sci_Name, Com_Name, Model FROM detections_trashed WHERE id = ?');
  const gone = { n: 0, files: 0, first: null, last: null, species: new Map() };
  const drop = db.prepare('DELETE FROM detections_trashed WHERE id = ?');
  const out = { done: 0, files: 0, failed: [], stopped: false };
  let i = 0;
  for (const id of ids) {
    const r = read.get(id);
    if (r) {
      const p = pathsOf(r.File_Name, SONGS_DIR);
      try {
        if (p && !inTrash(db, r.File_Name, id)) for (const e of EXTS) {
          try { await fsp.unlink(p.trash + e); out.files++; } catch (err) { if (err.code !== 'ENOENT') throw err; }
        }
        drop.run(id); out.done++; gone.n++;
        if (!gone.first || r.Date < gone.first) gone.first = r.Date;
        if (!gone.last || r.Date > gone.last) gone.last = r.Date;
        const s = gone.species.get(r.Sci_Name) || { com: r.Com_Name, n: 0 }; s.n++; gone.species.set(r.Sci_Name, s);
      } catch (e) { out.failed.push({ key: keyOf(r), why: e.message }); }
    }
    if (++i % 100 === 0) await breathe();
    if (tick(i) === false) { out.stopped = i < ids.length; break; }
  }
  gone.files = out.files;
  deletions.note(ctx.birdashDb, gone, why, who);
  await prune(SONGS_DIR);
  return out;
}

/** Removes the empty folders of the trash (folders only, and only empty ones). */
async function prune(songsDir) {
  const root = trashRoot(songsDir);
  let n = 0;
  for (const d of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const day = path.join(root, d.name);
    for (const s of await fsp.readdir(day, { withFileTypes: true }).catch(() => [])) if (s.isDirectory()) await fsp.rmdir(path.join(day, s.name)).then(() => n++, () => {});
    await fsp.rmdir(day).then(() => n++, () => {});
  }
  return n;
}

/** Once a day: what has been in the trash longer than the retention goes. */
async function expire(ctx) {
  const days = RETENTION_DAYS();
  if (!days) return { done: 0, files: 0 };
  const ids = ctx.dbWrite.prepare('SELECT id FROM detections_trashed WHERE trashed_at < ?').pluck().all(Math.floor(Date.now() / 1000) - days * 86400);
  return destroy(ctx, ids, { why: 'retention' });
}

module.exports = { RETENTION_DAYS, SCAN_CAP, trashRoot, pathsOf, keyOf, readFilter, sqlOf, isProtected, list, all, bytesOf, summary, trash, restore, destroy, prune, expire, NO_NAME, PROTECTED };
