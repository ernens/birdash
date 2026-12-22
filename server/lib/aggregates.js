'use strict';
/**
 * Pre-aggregated statistics tables.
 * Replaces expensive COUNT/GROUP BY on 1M+ detections with materialized views.
 *
 * Tables: daily_stats, monthly_stats, species_stats
 * Strategy: full rebuild on startup + incremental refresh every 5 min for today.
 */

// Noise floor filter (Confidence >= 0.5) excludes obvious junk so that
// avg_conf in the aggregate is meaningful and downstream avg_conf >= ? filters
// work correctly without inflating counts by ~21%.
// count    = all detections above 0.5 noise floor
// count_07 = only detections with Confidence >= 0.7 (system default)
// Downstream queries should use count_07 for totals shown to the user,
// and count for the unfiltered view (e.g. analysis modes).
const DAILY_REBUILD_SQL = `
  INSERT OR REPLACE INTO daily_stats (date, sci_name, com_name, count, count_07, avg_conf, max_conf, first_time, last_time)
  SELECT Date, Sci_Name, Com_Name,
         COUNT(*) as count,
         SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END) as count_07,
         ROUND(AVG(Confidence), 4) as avg_conf,
         ROUND(MAX(Confidence), 4) as max_conf,
         MIN(Time) as first_time,
         MAX(Time) as last_time
  FROM active_detections
  WHERE Confidence >= 0.5
  GROUP BY Date, Sci_Name
`;

const MONTHLY_REBUILD_SQL = `
  INSERT OR REPLACE INTO monthly_stats (year_month, sci_name, com_name, count, count_07, avg_conf, day_count)
  SELECT SUBSTR(Date,1,7), Sci_Name, MAX(Com_Name),
         COUNT(*) as count,
         SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END) as count_07,
         ROUND(AVG(Confidence), 4) as avg_conf,
         COUNT(DISTINCT Date) as day_count
  FROM active_detections
  WHERE Confidence >= 0.5
  GROUP BY SUBSTR(Date,1,7), Sci_Name
`;

// The same figures at the usual 0.7 threshold, for the life list and the
// rarities, which otherwise read every detection (~0.75 s each).
const SPECIES_07_COLS = `MIN(CASE WHEN Confidence >= 0.7 THEN Date END),
         MAX(CASE WHEN Confidence >= 0.7 THEN Date END),
         COUNT(DISTINCT CASE WHEN Confidence >= 0.7 THEN Date END),
         ROUND(MAX(Confidence), 4)`;

const SPECIES_REBUILD_SQL = `
  INSERT OR REPLACE INTO species_stats (sci_name, com_name, total_count, count_07, first_date, last_date, avg_conf, day_count,
                                        first_07, last_07, days_07, max_conf)
  SELECT Sci_Name, MAX(Com_Name),
         COUNT(*) as total_count,
         SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END) as count_07,
         MIN(Date) as first_date,
         MAX(Date) as last_date,
         ROUND(AVG(Confidence), 4) as avg_conf,
         COUNT(DISTINCT Date) as day_count,
         ${SPECIES_07_COLS}
  FROM active_detections
  WHERE Confidence >= 0.5
  GROUP BY Sci_Name
`;

const HOURLY_REBUILD_SQL = `
  INSERT OR REPLACE INTO hourly_stats (date, hour, sci_name, com_name, count, count_07, max_conf)
  SELECT Date, CAST(SUBSTR(Time,1,2) AS INTEGER) as hour, Sci_Name, Com_Name,
         COUNT(*) as count,
         SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END) as count_07,
         ROUND(MAX(Confidence), 4) as max_conf
  FROM active_detections
  WHERE Confidence >= 0.5
  GROUP BY Date, hour, Sci_Name
`;

let _lastRefreshDate = '';
let _refreshTimer = null;

/**
 * Create aggregate tables if they don't exist.
 */
function createTables(dbWrite) {
  dbWrite.exec(`
    CREATE TABLE IF NOT EXISTS daily_stats (
      date        TEXT NOT NULL,
      sci_name    TEXT NOT NULL,
      com_name    TEXT NOT NULL,
      count       INTEGER DEFAULT 0,
      count_07    INTEGER DEFAULT 0,
      avg_conf    REAL DEFAULT 0,
      max_conf    REAL DEFAULT 0,
      first_time  TEXT,
      last_time   TEXT,
      PRIMARY KEY (date, sci_name)
    );
    CREATE INDEX IF NOT EXISTS idx_ds_date ON daily_stats(date);
    CREATE INDEX IF NOT EXISTS idx_ds_sci ON daily_stats(sci_name);

    CREATE TABLE IF NOT EXISTS monthly_stats (
      year_month  TEXT NOT NULL,
      sci_name    TEXT NOT NULL,
      com_name    TEXT NOT NULL,
      count       INTEGER DEFAULT 0,
      count_07    INTEGER DEFAULT 0,
      avg_conf    REAL DEFAULT 0,
      day_count   INTEGER DEFAULT 0,
      PRIMARY KEY (year_month, sci_name)
    );

    CREATE TABLE IF NOT EXISTS species_stats (
      sci_name     TEXT PRIMARY KEY,
      com_name     TEXT NOT NULL,
      total_count  INTEGER DEFAULT 0,
      count_07     INTEGER DEFAULT 0,
      first_date   TEXT,
      last_date    TEXT,
      avg_conf     REAL DEFAULT 0,
      day_count    INTEGER DEFAULT 0,
      first_07     TEXT,
      last_07      TEXT,
      days_07      INTEGER DEFAULT 0,
      max_conf     REAL
    );

    CREATE TABLE IF NOT EXISTS hourly_stats (
      date     TEXT NOT NULL,
      hour     INTEGER NOT NULL,
      sci_name TEXT NOT NULL,
      com_name TEXT NOT NULL,
      count    INTEGER DEFAULT 0,
      count_07 INTEGER DEFAULT 0,
      max_conf REAL DEFAULT 0,
      PRIMARY KEY (date, hour, sci_name)
    );
    CREATE INDEX IF NOT EXISTS idx_hs_date ON hourly_stats(date);
  `);
  // Older stations: species_stats without the 0.7 columns. Add them here;
  // fillSpeciesIfNeeded() fills them once active_detections exists.
  const cols = dbWrite.prepare('PRAGMA table_info(species_stats)').all().map(c => c.name);
  if (!cols.includes('first_07')) {
    for (const c of ['first_07 TEXT', 'last_07 TEXT', 'days_07 INTEGER DEFAULT 0', 'max_conf REAL']) {
      dbWrite.exec(`ALTER TABLE species_stats ADD COLUMN ${c}`);
    }
    _speciesNeedsFill = true;
  }
}

let _speciesNeedsFill = false;
/** Refill species_stats alone (about a second) after its columns were added. */
function fillSpeciesIfNeeded(dbWrite) {
  if (!_speciesNeedsFill) return false;
  const t0 = Date.now();
  const tx = dbWrite.transaction(() => {
    dbWrite.exec('DELETE FROM species_stats');
    dbWrite.exec(SPECIES_REBUILD_SQL);
  });
  tx.immediate();
  _speciesNeedsFill = false;
  console.log(`[BIRDASH] species_stats: 0.7 columns filled in ${Date.now() - t0} ms`);
  return true;
}

/**
 * Full rebuild of all aggregate tables. Takes a few seconds on 1M+ rows.
 */
function rebuildAll(dbWrite) {
  const t0 = Date.now();
  const tx = dbWrite.transaction(() => {
    dbWrite.exec('DELETE FROM daily_stats');
    dbWrite.exec('DELETE FROM monthly_stats');
    dbWrite.exec('DELETE FROM species_stats');
    dbWrite.exec('DELETE FROM hourly_stats');
    dbWrite.exec(DAILY_REBUILD_SQL);
    dbWrite.exec(MONTHLY_REBUILD_SQL);
    dbWrite.exec(SPECIES_REBUILD_SQL);
    dbWrite.exec(HOURLY_REBUILD_SQL);
  });
  // BEGIN IMMEDIATE: take the write lock up front (honoring busy_timeout)
  // instead of upgrading mid-transaction, where SQLite can return
  // "database is locked" immediately when the Python engine writes
  // concurrently.
  tx.immediate();
  const elapsed = Date.now() - t0;
  const daily = dbWrite.prepare('SELECT COUNT(*) as n FROM daily_stats').get().n;
  const monthly = dbWrite.prepare('SELECT COUNT(*) as n FROM monthly_stats').get().n;
  const species = dbWrite.prepare('SELECT COUNT(*) as n FROM species_stats').get().n;
  console.log(`[BIRDASH] Aggregates rebuilt in ${elapsed}ms — daily:${daily} monthly:${monthly} species:${species}`);
  return { daily, monthly, species, elapsed };
}

/**
 * Incremental refresh for today (and current month / affected species).
 * Fast — only recomputes today's data.
 */
const { localDateStr } = require('./local-date');

function refreshToday(dbWrite, dateStr) {
  if (!dateStr) {
    dateStr = localDateStr();
  }
  const ym = dateStr.substring(0, 7);

  const tx = dbWrite.transaction(() => {
    // Species the day held before this refresh: one whose last detection
    // that day was rejected or deleted is gone from the day, and its
    // lifetime figures must be recomputed too (or dropped).
    const before = dbWrite.prepare('SELECT sci_name FROM daily_stats WHERE date = ?').all(dateStr).map(r => r.sci_name);

    // Refresh today's daily_stats (count + count_07)
    dbWrite.prepare('DELETE FROM daily_stats WHERE date = ?').run(dateStr);
    dbWrite.prepare(`
      INSERT INTO daily_stats (date, sci_name, com_name, count, count_07, avg_conf, max_conf, first_time, last_time)
      SELECT Date, Sci_Name, Com_Name,
             COUNT(*),
             SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END),
             ROUND(AVG(Confidence),4), ROUND(MAX(Confidence),4),
             MIN(Time), MAX(Time)
      FROM active_detections WHERE Date = ? AND Confidence >= 0.5
      GROUP BY Sci_Name
    `).run(dateStr);

    // Refresh current month's monthly_stats. Range predicate on Date
    // instead of SUBSTR(Date,1,7)=? — SUBSTR defeats the (Date, …) indexes
    // and forced a full table scan of the whole detections table every
    // 5-minute tick. '-99' sorts after any valid 'DD' suffix.
    dbWrite.prepare('DELETE FROM monthly_stats WHERE year_month = ?').run(ym);
    dbWrite.prepare(`
      INSERT INTO monthly_stats (year_month, sci_name, com_name, count, count_07, avg_conf, day_count)
      SELECT SUBSTR(Date,1,7), Sci_Name, MAX(Com_Name),
             COUNT(*),
             SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END),
             ROUND(AVG(Confidence),4), COUNT(DISTINCT Date)
      FROM active_detections WHERE Date >= ? || '-01' AND Date <= ? || '-99' AND Confidence >= 0.5
      GROUP BY Sci_Name
    `).run(ym, ym);

    // Refresh species_stats for the species seen that day, before or after
    const todaySpecies = dbWrite.prepare(
      'SELECT DISTINCT Sci_Name FROM active_detections WHERE Date = ? AND Confidence >= 0.5'
    ).all(dateStr);
    const spUpdate = dbWrite.prepare(`
      INSERT OR REPLACE INTO species_stats (sci_name, com_name, total_count, count_07, first_date, last_date, avg_conf, day_count,
                                            first_07, last_07, days_07, max_conf)
      SELECT Sci_Name, MAX(Com_Name), COUNT(*),
             SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END),
             MIN(Date), MAX(Date),
             ROUND(AVG(Confidence),4), COUNT(DISTINCT Date),
             ${SPECIES_07_COLS}
      FROM active_detections WHERE Sci_Name = ? AND Confidence >= 0.5
      GROUP BY Sci_Name
    `);
    const spDrop = dbWrite.prepare('DELETE FROM species_stats WHERE sci_name = ?');
    const names = new Set([...todaySpecies.map(r => r.Sci_Name), ...before]);
    for (const name of names) {
      // No detection left at all (every one rejected or deleted): the
      // species leaves the life list, the calendar and the rarities.
      if (spUpdate.run(name).changes === 0) spDrop.run(name);
    }

    // Refresh today's hourly_stats
    dbWrite.prepare('DELETE FROM hourly_stats WHERE date = ?').run(dateStr);
    dbWrite.prepare(`
      INSERT INTO hourly_stats (date, hour, sci_name, com_name, count, count_07, max_conf)
      SELECT Date, CAST(SUBSTR(Time,1,2) AS INTEGER) as hour, Sci_Name, Com_Name,
             COUNT(*),
             SUM(CASE WHEN Confidence >= 0.7 THEN 1 ELSE 0 END),
             ROUND(MAX(Confidence),4)
      FROM active_detections WHERE Date = ? AND Confidence >= 0.5
      GROUP BY CAST(SUBSTR(Time,1,2) AS INTEGER), Sci_Name
    `).run(dateStr);
  });
  // IMMEDIATE for the same reason as rebuildAll: the first statement is a
  // DELETE, so grab the write lock up front under busy_timeout rather than
  // racing the engine's inserts mid-transaction.
  tx.immediate();
}

/**
 * Drop the lifetime figures of species with no detection left (every one
 * rejected or deleted before 1.95.0, when such rows were never removed).
 * About 160 index lookups: run at start.
 */
function dropOrphanSpecies(dbWrite) {
  const gone = dbWrite.prepare(`SELECT sci_name FROM species_stats s WHERE NOT EXISTS
    (SELECT 1 FROM active_detections a WHERE a.Sci_Name = s.sci_name AND a.Confidence >= 0.5)`).all().map(r => r.sci_name);
  const del = dbWrite.prepare('DELETE FROM species_stats WHERE sci_name = ?');
  for (const name of gone) del.run(name);
  if (gone.length) console.log(`[BIRDASH] species_stats: ${gone.length} species with no detection left removed`);
  return gone;
}

/**
 * Refresh every day since the last one refreshed, today included. Without it
 * the detections between the last tick of a day and midnight would be missing
 * from that day's totals for good.
 */
function refreshRecent(dbWrite) {
  const today = localDateStr();
  const from = _lastRefreshDate
    || dbWrite.prepare('SELECT MAX(date) AS d FROM daily_stats WHERE date <= ?').get(today).d
    || today;
  const days = dbWrite.prepare(
    'SELECT DISTINCT Date AS d FROM detections WHERE Date >= ? AND Date < ? ORDER BY Date'
  ).all(from, today).map(r => r.d);
  for (const day of days) refreshToday(dbWrite, day);
  refreshToday(dbWrite, today);
  _lastRefreshDate = today;
}

/**
 * Start the periodic refresh timer (every 5 minutes).
 */
function startPeriodicRefresh(dbWrite, intervalMs = 5 * 60 * 1000) {
  if (_refreshTimer) clearInterval(_refreshTimer);
  _refreshTimer = setInterval(() => {
    try { refreshRecent(dbWrite); }
    catch (e) { console.error('[BIRDASH] Aggregate refresh error:', e.message); }
  }, intervalMs);
}

function stopPeriodicRefresh() {
  if (_refreshTimer) { clearInterval(_refreshTimer); _refreshTimer = null; }
}

module.exports = {
  fillSpeciesIfNeeded, createTables, rebuildAll, refreshToday, dropOrphanSpecies, refreshRecent, startPeriodicRefresh, stopPeriodicRefresh };
