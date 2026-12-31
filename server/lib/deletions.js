'use strict';
/**
 * What left the station for good: one row in `deletions` (birdash.db) per
 * emptying of the trash, by hand or when the retention ended (lib/purge.js).
 * How many detections, of which species and days, when and by whom. The
 * detections themselves are gone: only their numbers stay.
 */
const SCHEMA = `CREATE TABLE IF NOT EXISTS deletions (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, who TEXT NOT NULL DEFAULT '', why TEXT NOT NULL,
  detections INTEGER NOT NULL, files INTEGER NOT NULL DEFAULT 0, first TEXT, last TEXT, species TEXT NOT NULL DEFAULT '[]')`;

/** gone: { n, files, first, last, species: Map(sci -> { com, n }) }; why: 'hand' or 'retention'. */
function note(db, gone, why, who = '') {
  if (!db || !gone.n) return;
  const species = [...gone.species].map(([sci, x]) => ({ sci, com: x.com, n: x.n })).sort((a, b) => b.n - a.n);
  try { db.prepare('INSERT INTO deletions (at, who, why, detections, files, first, last, species) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(new Date().toISOString(), who, why, gone.n, gone.files, gone.first, gone.last, JSON.stringify(species)); } catch (e) { console.error('[deletions]', e.message); }
}

/** The latest ones, with their five commonest species. */
const list = (db, most = 50) => (db ? db.prepare('SELECT at, who, why, detections AS n, files, first, last, species FROM deletions ORDER BY id DESC LIMIT ?').all(most)
  .map(r => { const s = JSON.parse(r.species); return { ...r, species: s.slice(0, 5), speciesCount: s.length }; }) : []);

module.exports = { SCHEMA, note, list };
