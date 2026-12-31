'use strict';
/**
 * The name of a station and of each of its detections, for whoever receives
 * them: the same detection has the same name in every file, for good.
 *
 *   <station>/<date>T<time>/<model>/<species>
 *   7f3a9c21b4d0/2026-12-31T12:35:35/perch_v2_original/Passer_domesticus
 *
 * Computed, not stored: date, time, model and species already designate one row
 * (write_detection, engine/db.py, writes no second one) and nothing rewrites
 * them. So the detections of the past have a name too, and those of a copy put
 * back have the same. The clock is the station's own.
 *
 * The station's part is drawn at random, once, and says nothing of the place.
 * Kept in birdash.db, which follows the detections in the backup, and in
 * config/station.json, in case that database is lost.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'config', 'station.json');
const ID = /^[0-9a-f]{12}$/;

let _known = null;   // { db, id }
function station(db, file = FILE) {
  if (_known && _known.db === db && _known.file === file) return _known.id;
  const kept = (() => { try { const { id } = JSON.parse(fs.readFileSync(file, 'utf8')); return ID.test(id) ? id : null; } catch { return null; } })();
  let own = null;
  if (db) { db.exec('CREATE TABLE IF NOT EXISTS station (id TEXT PRIMARY KEY, at TEXT NOT NULL)'); own = db.prepare('SELECT id FROM station ORDER BY at LIMIT 1').pluck().get() || null; }
  // The database first: put back from a copy, it brings its detections along.
  const id = own || kept || crypto.randomBytes(6).toString('hex');
  if (db && !own) db.prepare('INSERT INTO station (id, at) VALUES (?, ?)').run(id, new Date().toISOString());
  if (db && kept !== id) try { fs.writeFileSync(file, JSON.stringify({ id }) + '\n'); } catch (e) { console.warn('[identity]', e.message); }
  _known = { db, file, id };
  return id;
}

const part = s => String(s || '').trim().replace(/\s+/g, '_').replace(/[/,"]/g, '-');
/** Name of a row of `detections`. */
const detectionId = (id, r) => [id, `${r.Date}T${r.Time}`, part(r.Model), part(r.Sci_Name)].join('/');

module.exports = { station, detectionId };
