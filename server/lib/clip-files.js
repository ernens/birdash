'use strict';
/**
 * Clip files shared by several detections.
 *
 * Before 1.92.0 two detections of the same species in one recording, with
 * the same rounded percent, got the same clip name (about 45 000 rows on
 * Bird, mostly May and June 2026). The engine now gives each its own name,
 * but the old rows still share: deleting or trashing one must not take the
 * sound away from the other.
 */
const NAME_RE = /^(.+?)-\d+-(\d{4}-\d{2}-\d{2})-/;

/**
 * True when a detection other than `exceptRowids` still uses `name`.
 * Rows sharing a recording are dated its day or the next one, so the lookup
 * stays on the Date index.
 */
function clipInUse(db, name, exceptRowids = []) {
  const m = NAME_RE.exec(name || '');
  if (!m) return false;
  const except = new Set(exceptRowids);
  return db.prepare(
    "SELECT rowid AS id FROM detections WHERE Date BETWEEN ? AND date(?, '+1 day') AND File_Name = ?"
  ).all(m[2], m[2], name).some(r => !except.has(r.id));
}

module.exports = { NAME_RE, clipInUse };
