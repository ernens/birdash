'use strict';
/**
 * `active_detections` — every detection except the ones rejected by hand.
 *
 * The view excludes rows by rowid, from a small temp table, rather than by
 * looking each row up in the validations. The rowid is part of every index, so
 * counts keep using covering indexes: 0.1 s instead of 4.4 s on 640k rows.
 * The price is that the table must be refreshed when a validation changes.
 */
const VIEW = `CREATE TEMP VIEW IF NOT EXISTS active_detections AS
  SELECT d.* FROM detections d WHERE d.rowid NOT IN (SELECT id FROM temp.rejected_rows)`;

/** Needs birdash.db attached as `vdb`. Works on a read-only connection. */
function create(conn) {
  conn.exec('CREATE TEMP TABLE IF NOT EXISTS rejected_rows (id INTEGER PRIMARY KEY)');
  refresh(conn);
  conn.exec(VIEW);
}

function refresh(conn) {
  conn.transaction(() => {
    conn.exec('DELETE FROM temp.rejected_rows');
    // CROSS JOIN keeps the short table (validations) on the outside.
    conn.exec(`INSERT OR IGNORE INTO temp.rejected_rows
      SELECT d.rowid FROM vdb.validations v CROSS JOIN detections d
        ON d.Date = v.date AND d.Time = v.time AND d.Sci_Name = v.sci_name
      WHERE v.status = 'rejected'`);
  })();
}

module.exports = { create, refresh };
