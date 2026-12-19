'use strict';
/**
 * Reads the detections inserted since the previous call.
 *
 * Follows rowids, not the Time column: a recording is analysed a minute or more
 * after it was made, the second model writes after the first, and times start
 * over at midnight. Filtering on Time lost rows in all three cases.
 */
const { localDateOffset } = require('./local-date');

function createReader(db) {
  const max = db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM detections');
  const next = db.prepare(
    `SELECT rowid AS id, Date, Time, Com_Name, Sci_Name, Confidence, Model, File_Name
     FROM detections WHERE rowid > ? AND Date >= ? ORDER BY rowid`);
  let last = max.get().n;
  return function read() {
    const top = max.get().n;
    // Ids go down when the newest rows are deleted, and are then reused.
    const from = Math.min(last, top);
    last = top;
    // The date limit leaves out old rows restored from the trash.
    return top > from ? next.all(from, localDateOffset(-1)) : [];
  };
}

module.exports = { createReader };
