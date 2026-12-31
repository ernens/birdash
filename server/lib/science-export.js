'use strict';
/**
 * What the page Detections hands over to other programs, for the detections its
 * filters select. Two archives, both written as they go (zip.js):
 *
 *   table()    detections.csv with the answers given and how, listening.csv (the
 *              hours really listened to), method.csv (how the station listened,
 *              and each change in the period), README.txt
 *   sounds()   up to 200 clips, with selection tables for Raven (one per clip,
 *              and one for all) and labels for Audacity (one file per clip),
 *              the same detections.csv and README.txt
 *
 * The place follows the setting SHARE_EXACT, as on the page Share. Rejected
 * detections and songs set aside are left out unless asked for, and the README
 * says which. Column names are in English in every language; the README explains
 * them in the language of the page.
 *
 * Raven: a tab-separated text whose first columns are fixed. With several files
 * opened as one sequence, in the order of their names, « Begin Time » runs from
 * the start of the first; « File Offset » from the start of the clip itself.
 * That sequence depends on how each program counts the first and last
 * milliseconds of an MP3 (26 ms a clip between two ways of counting, 5 s after
 * 200 clips); the table of one clip does not.
 * Audacity: start, end, text; then a line « \ low high » when the frequencies
 * are known (manual.audacityteam.org, Importing and Exporting Labels).
 */
const fs = require('fs');
const { ZipStream } = require('./zip');
const { isExact, placeOut } = require('./share');
const { station, detectionId } = require('./identity');
const { family } = require('./detectors');
const answers = require('./answers');
const listening = require('./listening');
const method = require('./method');
const { offsetOf, FOUND } = require('./call-location');
const { texts, fill } = require('./texts');

const MOST = 200, BREATH = 40;        // clips; days read before the other requests get their turn
const COLUMNS = ['id', 'date', 'time', 'utc_offset', 'scientific_name', 'common_name', 'confidence', 'detector', 'latitude', 'longitude', 'accuracy_m',
  'left_out', 'answer', 'heard_instead', 'answered_at', 'songs_answered_at_once', 'sound_played', 'random_draw', 'audio_file'];
const pad = n => String(n).padStart(2, '0'), pad3 = n => String(n).padStart(3, '0');
const cell = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const line = l => l.map(cell).join(',') + '\r\n';
const breathe = () => new Promise(r => setImmediate(r));

/** '+02:00' at that date and time of the station's clock. */
function offsetAt(date, time) {
  const m = -new Date(`${date}T${time}`).getTimezoneOffset();
  return `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}:${pad(Math.abs(m) % 60)}`;
}

/** Rows of `detections` with the reason they are left out of the pages. where: on the names of the columns alone. */
const SELECT = `SELECT Date, Time, Sci_Name, Com_Name, Confidence, Model, Lat, Lon, File_Name, Audio_Purged_At,
  CASE WHEN rowid IN (SELECT id FROM temp.aside_rows) THEN 'set_aside' WHEN rowid IN (SELECT id FROM temp.rejected_rows) THEN 'rejected' ELSE '' END AS left_out FROM detections`;
const KEPT = 'rowid NOT IN (SELECT id FROM temp.rejected_rows)';

/** Turns rows of a day into lines of detections.csv. */
function writer(ctx, conf) {
  const { birdashDb } = ctx, own = station(birdashDb), exact = isExact(conf);
  const now = birdashDb.prepare("SELECT date, time, sci_name, status, heard, COALESCE(notes, '') AS notes, updated_at AS at FROM validations WHERE date = ? AND status <> 'unreviewed'");
  const said = birdashDb.prepare('SELECT * FROM answers WHERE date = ? ORDER BY id');
  // The answers from before the history: one click had one second.
  const clicks = new Map();
  for (const v of birdashDb.prepare('SELECT date, time, sci_name, updated_at AS at FROM validations').all()) { if (!clicks.has(v.at)) clicks.set(v.at, new Set()); clicks.get(v.at).add(answers.songOf(v)); }
  return (date, rows, fileOf = r => r.File_Name) => {
    const v = new Map(now.all(date).map(x => [`${x.time}|${x.sci_name}`, x])), all = new Map();
    if (v.size) for (const a of said.all(date)) { const k = `${a.time}|${a.sci_name}`; if (!all.has(k)) all.set(k, []); all.get(k).push(a); }
    return rows.map(r => {
      const k = `${r.Time}|${r.Sci_Name}`, x = v.get(k), a = x && answers.standing(all.get(k) || []), p = Number.isFinite(r.Lat) && Number.isFinite(r.Lon) && (r.Lat || r.Lon) ? placeOut(r.Lat, r.Lon, exact) : { lat: '', lon: '', accuracy: '' };
      return line([detectionId(own, r), r.Date, r.Time, offsetAt(r.Date, r.Time), r.Sci_Name, r.Com_Name, Math.round(r.Confidence * 1e4) / 1e4, r.Model, p.lat, p.lon, p.accuracy, r.left_out,
        x ? x.status : '', x && x.heard ? x.heard : '', x && x.at ? x.at.replace(' ', 'T') + 'Z' : '', x ? (a && a.songs) || (clicks.get(x.at) || { size: '' }).size : '', a && a.played !== null ? (a.played ? 'yes' : 'no') : '', x ? (/^calibration/.test(x.notes) ? 'yes' : 'no') : '',
        r.Audio_Purged_At ? '' : fileOf(r)]);
    });
  };
}

async function* detections(ctx, conf, { where, params }, all, count) {
  yield '\ufeff' + line(COLUMNS);
  const cond = all ? where : `${where} AND ${KEPT}`, write = writer(ctx, conf);
  const days = ctx.db.prepare(`SELECT DISTINCT Date FROM detections WHERE ${cond} ORDER BY Date`).pluck().all(...params);
  const day = ctx.db.prepare(`${SELECT} WHERE ${cond} AND Date = ? ORDER BY Time, Model`);
  for (let i = 0; i < days.length; i++) {
    const rows = day.all(...params, days[i]);
    count.n += rows.length; if (!count.from) count.from = days[i]; count.to = days[i];
    for (const r of rows) if (r.left_out) count[r.left_out] = (count[r.left_out] || 0) + 1;
    yield write(days[i], rows).join('');
    if (i % BREATH === BREATH - 1) await breathe();
  }
}

/** Only the hours known: an hour missing between two others was not listened to, or was not counted. */
function* hours(db, from, to, length) {
  yield '\ufeff' + line(['date', 'hour', 'seconds_listened', 'basis']);
  for (const [k, h] of [...listening.read(db, from, to, length)].sort((a, b) => (a[0] < b[0] ? -1 : 1))) yield line([k.slice(0, 10), +k.slice(11), Math.round(h.s), h.noise === null ? 'counted' : 'measured']);
}

/** What holds now, then the changes from the first day exported on, the oldest first. */
function* settings(ctx, from) {
  const journal = require('./models-compare').journal, has = !!ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='engine_settings'").get();
  const h = method.history(ctx.birdashDb, has ? journal(ctx.db.prepare('SELECT At, Kind, Changed, Settings FROM engine_settings').all()) : []);
  yield '\ufeff' + line(['at', 'setting', 'before', 'after']);
  for (const [k, v] of Object.entries(h.now || {})) if (k === 'models') for (const m of v) yield line(['now', 'model_file:' + m.name, '', 'sha256:' + m.sha + '…']); else yield line(['now', k, '', v]);
  for (const x of [...h.list].reverse()) {
    if (x.at.slice(0, 10) < from) continue;
    if (x.begins) yield line([x.at, 'log_begins', '', '']);
    for (const c of x.changes) yield line([x.at, c.key, c.from, c.to]);
  }
}

/** The page's language; what was asked, what is inside, each column, what the figures cannot say. */
function readme(kind, lang, { ctx, conf, filter, all, count, since, files }) {
  const T = texts(lang, 'export'), exact = isExact(conf), out = [];
  const say = (k, vars) => out.push(fill(T[k], vars), '');
  out.push(T['title_' + kind], '='.repeat(T['title_' + kind].length), '');
  say('made', { version: require('../../package.json').version, station: station(ctx.birdashDb), at: new Date().toISOString().slice(0, 16).replace('T', ' ') });
  say('asked', { from: count.from || '-', to: count.to || '-', n: count.n, conf: Math.round(filter.conf * 100) });
  if (all) say('with_left_out', { r: count.rejected || 0, a: count.set_aside || 0 }); else say('without_left_out');
  out.push(T.files, '');
  for (const f of files) out.push(`  ${f}: ${T['file_' + f.replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '')]}`);
  out.push('', T.columns, '');
  for (const c of COLUMNS) out.push(`  ${c}: ${T['col_' + c]}`);
  out.push('', T.limits, '');
  const limits = ['limit_machine', 'limit_answers', exact ? 'limit_exact' : 'limit_rounded', 'limit_clock'];
  if (kind === 'table') limits.push(since ? 'limit_hours' : 'limit_no_hours'); else limits.push('limit_clips');
  for (const k of limits) out.push('  - ' + fill(T[k], { since }));
  out.push('', T.models, '', '  BirdNET: Kahl et al. 2021, https://doi.org/10.1016/j.ecoinf.2021.101236', '  Perch V2: Google Research, https://www.kaggle.com/models/google/bird-vocalization-classifier', '  BirdStation: https://github.com/ernens/birdash', '');
  return '\ufeff' + out.join('\r\n');
}

async function table(ctx, res, conf, { filter, all, lang }) {
  const z = new ZipStream(res), count = { n: 0 };
  await z.pack('detections.csv', detections(ctx, conf, filter, all, count));
  const from = count.from || '9999', to = count.to || '0000';
  await z.pack('listening.csv', hours(ctx.db, from, to, parseInt(conf.RECORDING_LENGTH, 10) || 45));
  await z.pack('method.csv', settings(ctx, from));
  await z.pack('README.txt', [readme('table', lang, { ctx, conf, filter, all, count, since: listening.sinceOf(ctx.db), files: ['detections.csv', 'listening.csv', 'method.csv'] })]);
  await z.end();
  return count;
}

// ── Clips ───────────────────────────────────────────────────────────────────

const RATES = [[2, 0, 0, 0, 0], [44100, 22050, 11025], [48000, 24000, 12000], [32000, 16000, 8000]];
const BITS1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], BITS2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** Length (s) of an MP3, by its frames, and the window written in it by engine/clips.py. */
function clipInfo(b) {
  const m = /birdash_window\0(\d+\.\d+)-(\d+\.\d+)/.exec(b.toString('latin1', 0, 1024));
  let i = b.toString('latin1', 0, 3) === 'ID3' ? 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127)) : 0, samples = 0, rate = 0;
  while (i + 4 <= b.length) {
    const v = (b[i + 1] >> 3) & 3, bits = b[i + 2] >> 4, sr = (b[i + 2] >> 2) & 3;
    if (b[i] !== 255 || (b[i + 1] & 0xe6) !== 0xe2 || v === 1 || !bits || bits === 15 || sr === 3) { i++; continue; }
    rate = RATES[sr + 1][v === 3 ? 0 : v === 2 ? 1 : 2];
    const size = Math.floor((v === 3 ? 144 : 72) * (v === 3 ? BITS1 : BITS2)[bits] * 1000 / rate) + ((b[i + 2] >> 1) & 1);
    const info = !samples && /Info|Xing/.test(b.toString('latin1', i, i + 48));      // a frame that says how the file is made, without sound
    if (!info) samples += v === 3 ? 1152 : 576;
    i += size;
  }
  return { duration: rate ? samples / rate : 0, heard: m ? { start: +m[1], end: +m[2] } : null };
}

/** The part the model listened to: written in the clip since 1.143.0, told by its length before (modelWindow, bird-shared.js). */
function windowOf({ duration, heard }, chunk, offset) {
  const M = 1.5;
  if (heard) return { start: heard.start, end: Math.min(duration, heard.end) };
  if (duration < 3.5) return { start: 0, end: duration };
  for (const s of offset === null ? [M, 0] : [Math.min(M, Math.max(0, offset)), M]) if (Math.abs(duration - s - chunk - M) < 0.2) return { start: s, end: s + chunk };
  return { start: M, end: Math.min(duration, M + chunk) };
}

const ORDER = { new: 'Date DESC, Time DESC', conf: 'Confidence DESC', random: 'random()' };
const FULL = [0, 15000];                  // Hz, when the call was not located: the band BirdNET writes
/** A name every system accepts: no colon, which Windows refuses. */
const safeName = f => f.replace(/:/g, '-').replace(/[\\/*?"<>|]/g, '');

async function sounds(ctx, res, conf, { filter, all, lang, pick = 'new', most = MOST }) {
  const { db } = ctx, { clipPath } = require('../routes/audio/denoise');
  const cond = (all ? filter.where : `${filter.where} AND ${KEPT}`) + " AND File_Name <> '' AND Audio_Purged_At IS NULL";
  const wanted = Math.max(1, Math.min(MOST, most)), files = new Map();
  for (const r of db.prepare(`${SELECT} WHERE ${cond} ORDER BY ${ORDER[pick] || ORDER.new} LIMIT ?`).all(...filter.params, wanted * 3)) {
    // A clip may hold several detections (before 1.92.0): it goes once, with all of those chosen.
    if (files.has(r.File_Name)) files.get(r.File_Name).push(r); else if (files.size < wanted) files.set(r.File_Name, [r]);
  }
  const z = new ZipStream(res), box = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='detection_bbox_v1'").get()
    ? db.prepare('SELECT t_min_s AS t0, t_max_s AS t1, f_min_hz AS f0, f_max_hz AS f1 FROM detection_bbox_v1 WHERE file_name = ? AND algorithm_version = ?') : null;
  const HEAD = ['Selection', 'View', 'Channel', 'Begin Time (s)', 'End Time (s)', 'Low Freq (Hz)', 'High Freq (Hz)', 'Begin File', 'File Offset (s)', 'Species', 'Common Name', 'Confidence', 'Answer', 'Marks', 'Id'].join('\t'), raven = [HEAD];
  const count = { n: 0, clips: 0 }, rows = [], own = station(ctx.birdashDb), status = ctx.birdashDb.prepare('SELECT status FROM validations WHERE date = ? AND time = ? AND sci_name = ?').pluck();
  let clock = 0;
  // Raven opens several files as one sequence, in the order of their names: a
  // number in front, so that every system sorts them alike, accents or not.
  const named = new Map();
  for (const [file, dets] of [...files].sort((a, b) => (safeName(a[0]) < safeName(b[0]) ? -1 : 1))) {
    const p = clipPath(ctx.SONGS_DIR, file);
    let data = null;
    try { if (p) data = await fs.promises.readFile(p); } catch { /* gone meanwhile */ }
    if (!data) continue;
    const info = clipInfo(data), name = `${pad3(count.clips + 1)}_${safeName(file)}`, labels = [], one = [HEAD], call = box && box.get(file, FOUND);
    await z.add('sounds/' + name, data);
    named.set(file, 'sounds/' + name);
    for (const r of dets) {
      const w = windowOf(info, family(r.Model) === 'perch' ? 5 : 3, offsetOf(file, r.Time)), here = call && dets.length === 1, a = here ? call.t0 : w.start, b = here ? call.t1 : w.end, [lo, hi] = here ? [call.f0, call.f1] : FULL;
      const mark = (n, from) => [n, 'Spectrogram 1', 1, (from + a).toFixed(3), (from + b).toFixed(3), lo.toFixed(1), hi.toFixed(1), name, a.toFixed(3), r.Sci_Name, r.Com_Name, r.Confidence.toFixed(4), status.get(r.Date, r.Time, r.Sci_Name) || '', here ? 'call' : 'window', detectionId(own, r)].join('\t');
      raven.push(mark(++count.n, clock)); one.push(mark(one.length, 0));
      labels.push(`${a.toFixed(6)}\t${b.toFixed(6)}\t${r.Com_Name} ${Math.round(r.Confidence * 100)}%`, ...(here ? [`\\\t${lo.toFixed(6)}\t${hi.toFixed(6)}`] : []));
      if (!count.from || r.Date < count.from) count.from = r.Date;
      if (!count.to || r.Date > count.to) count.to = r.Date;
      if (r.left_out) count[r.left_out] = (count[r.left_out] || 0) + 1;
      rows.push(r);
    }
    await z.add('audacity/' + name.replace(/\.mp3$/i, '.txt'), Buffer.from(labels.join('\n') + '\n'));
    await z.add('raven/' + name.replace(/\.mp3$/i, '.txt'), Buffer.from(one.join('\n') + '\n'));
    clock += info.duration; count.clips++;
  }
  await z.add('raven/all-selections.txt', Buffer.from(raven.join('\n') + '\n'));
  const write = writer(ctx, conf), days = new Map();
  for (const r of rows.sort((a, b) => (a.Date + a.Time).localeCompare(b.Date + b.Time))) { if (!days.has(r.Date)) days.set(r.Date, []); days.get(r.Date).push(r); }
  await z.pack('detections.csv', ['\ufeff' + line(COLUMNS), ...[...days].flatMap(([d, l]) => write(d, l, r => named.get(r.File_Name)))]);
  await z.pack('README.txt', [readme('sounds', lang, { ctx, conf, filter, all, count, files: ['sounds/', 'raven/', 'audacity/', 'detections.csv'] })]);
  await z.end();
  return count;
}

module.exports = { MOST, COLUMNS, table, sounds, clipInfo, windowOf, safeName, offsetAt };
