'use strict';
/**
 * Room the clips take, for the choice of their length (Settings > Services):
 * what a month like the last one would take with short clips and with long
 * ones. An estimate from the number of clips, not a measure of the disk.
 */
const { family } = require('./detectors');
const { localDateOffset } = require('./local-date');

const BYTES_S = 16000;           // 128 kb/s (engine/clips.py)
const SHORT_EXTRA_S = 3;         // 1.5 s on each side of the window
const LONG_S = 14.6;             // 15 s, a little less at the end of a recording
const DAYS = 30, KEEP_MS = 10 * 60 * 1000;
let _kept = null;

/** { short, long } in bytes for 30 days, or null without a clip lately. */
function month(db, now = Date.now()) {
  if (_kept && _kept.db === db && now - _kept.at < KEEP_MS) return _kept.v;
  const from = localDateOffset(-DAYS), to = localDateOffset(-1);
  const rows = db.prepare("SELECT Model AS m, COUNT(DISTINCT File_Name) AS n FROM detections WHERE Date BETWEEN ? AND ? AND File_Name != '' GROUP BY Model").all(from, to);
  const days = db.prepare("SELECT COUNT(DISTINCT Date) AS n FROM detections WHERE Date BETWEEN ? AND ? AND File_Name != ''").get(from, to).n;
  let short = 0, long = 0;
  for (const r of rows) {
    short += r.n * ((family(r.m) === 'perch' ? 5 : 3) + SHORT_EXTRA_S);
    long += r.n * LONG_S;
  }
  const v = days ? { short: Math.round(short * BYTES_S * DAYS / days), long: Math.round(long * BYTES_S * DAYS / days) } : null;
  _kept = { db, at: now, v };
  return v;
}

module.exports = { month };
