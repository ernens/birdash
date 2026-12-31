'use strict';
const path = require('path');
const fs   = require('fs');
const fsp  = fs.promises;
const https = require('https');

let Database;
try {
  Database = require('better-sqlite3');
} catch (e) {
  console.error('[BIRDASH] better-sqlite3 non trouvé. Exécute : npm install better-sqlite3');
  process.exit(1);
}

// Fallbacks for the keys typed in Settings > Station (birdnet.conf).
const EBIRD_API_KEY  = process.env.EBIRD_API_KEY  || '';
const BW_STATION_ID  = process.env.BW_STATION_ID  || '';

const { DB_PATH, BIRDASH_DB_PATH } = require('./db-path');
const SONGS_DIR = process.env.BIRDASH_SONGS_DIR || path.join(
  process.env.HOME, 'BirdSongs', 'Extracted', 'By_Date'
);

const dbPragmas = require('./db-pragmas');

// Bootstrap DB if missing (fresh install)
if (!fs.existsSync(DB_PATH)) {
  const dbDir = path.dirname(DB_PATH);
  if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
  console.log(`[BIRDASH] Creating new birds.db at ${DB_PATH}`);
  const initDb = new Database(DB_PATH);
  initDb.exec(`CREATE TABLE IF NOT EXISTS detections (
    Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL,
    Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT,
    Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL, Model VARCHAR(50),
    Source TEXT
  )`);
  initDb.exec('CREATE INDEX IF NOT EXISTS idx_date_time ON detections(Date, Time DESC)');
  initDb.exec('CREATE INDEX IF NOT EXISTS idx_com_name ON detections(Com_Name)');
  initDb.exec('CREATE INDEX IF NOT EXISTS idx_sci_name ON detections(Sci_Name)');
  initDb.exec('CREATE INDEX IF NOT EXISTS idx_date_sci ON detections(Date, Sci_Name)');
  initDb.exec('CREATE INDEX IF NOT EXISTS idx_date_com ON detections(Date, Com_Name)');
  initDb.exec('CREATE INDEX IF NOT EXISTS idx_date_conf ON detections(Date, Confidence)');
  dbPragmas.applyWritePragmas(initDb);
  initDb.close();
  console.log('[BIRDASH] Empty birds.db created successfully');
}

const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
dbPragmas.applyReadPragmas(db);

const dbWrite = new Database(DB_PATH, { fileMustExist: true });
const _writePragmaSnapshot = dbPragmas.applyWritePragmas(dbWrite);
console.log('[BIRDASH] PRAGMAs:',
  `journal=${_writePragmaSnapshot.journal_mode}`,
  `sync=${_writePragmaSnapshot.synchronous}`,
  `cache=${Math.abs(_writePragmaSnapshot.cache_size)}KB`,
  `mmap=${Math.round(_writePragmaSnapshot.mmap_size / (1024*1024))}MB`,
  `temp=${_writePragmaSnapshot.temp_store}`,
  `busy=${_writePragmaSnapshot.busy_timeout}ms`);

dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_date_time ON detections(Date, Time DESC)');
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_com_name ON detections(Com_Name)');
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_sci_name ON detections(Sci_Name)');
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_date_sci ON detections(Date, Sci_Name)');
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_date_com ON detections(Date, Com_Name)');
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_date_conf ON detections(Date, Confidence)');
// Expression index used by the weather analytics JOINs (vdb.weather_hourly
// keyed by date+hour). Without it, the JOIN scans 22K weather rows × all
// detections per day = 11M+ rows with per-row CAST. With it, the planner
// uses (Date, hour, Confidence) as the search key and the heatmap drops
// from 43 s to 12 s on a 1M-row table. Cheap to build (~2 s) and to keep
// up to date — the engine only INSERTs into detections.
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_date_hour_conf ON detections(Date, CAST(SUBSTR(Time,1,2) AS INT), Confidence)');

// The species list behind the search box, on every page:
// SELECT DISTINCT Com_Name, Sci_Name read all 490 000 rows (0.65 s); with
// this index SQLite reads it alone and skips from name to name (1 ms).
// About 20 MB, built once in ~3 s. Fresh statistics right after, so the
// planner knows it at once rather than after the nightly ANALYZE.
if (!dbWrite.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_com_sci'").get()) {
  const t0 = Date.now();
  dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_com_sci ON detections(Com_Name, Sci_Name)');
  dbWrite.exec('ANALYZE detections');
  console.log(`[BIRDASH] idx_com_sci built in ${Date.now() - t0} ms`);
}

// ── Soft-delete trash table ─────────────────────────────────────────────────
// Detections moved here by the Purge page instead of being hard-deleted.
// Audio files are mv'd to ~/BirdSongs/Trashed/By_Date/ in parallel.
// A nightly job hard-purges entries older than BIRDASH_TRASH_RETENTION_DAYS
// (default 90); restore moves them back into `detections` + filesystem.
//
// CREATE TABLE wants an EXCLUSIVE lock — during dawn chorus the Python
// engine writes detections continuously and the 30s busy_timeout can
// expire before a free window opens. We don't want that to crash birdash
// boot (the table creation is one-shot anyway, only the very first boot
// matters), so it runs in a deferred retry loop after the server is up.
const _trashSql = [
  `CREATE TABLE IF NOT EXISTS detections_trashed (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL,
    Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT,
    Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL,
    Model VARCHAR(50), Source TEXT, Audio_Purged_At INTEGER, Audio_Missing TEXT,
    trashed_at INTEGER NOT NULL,
    original_path TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS idx_trashed_at ON detections_trashed(trashed_at)',
  'CREATE INDEX IF NOT EXISTS idx_trashed_com ON detections_trashed(Com_Name)',
  'CREATE INDEX IF NOT EXISTS idx_trashed_file ON detections_trashed(File_Name)',
];
function _ensureTrashTable(attempt = 1) {
  try {
    for (const sql of _trashSql) dbWrite.exec(sql);
    // Migration for existing detections_trashed tables: ensure Audio_Purged_At
    // column exists so a trash+restore round-trip preserves the auto-purge
    // marker. Without this the marker is silently dropped on restore.
    try {
      const cols = new Set(dbWrite.prepare("PRAGMA table_info(detections_trashed)").all().map(r => r.name));
      if (!cols.has('Audio_Purged_At')) {
        dbWrite.exec('ALTER TABLE detections_trashed ADD COLUMN Audio_Purged_At INTEGER');
      }
      if (!cols.has('Audio_Missing')) dbWrite.exec('ALTER TABLE detections_trashed ADD COLUMN Audio_Missing TEXT');
    } catch (e) { console.warn('[BIRDASH] detections_trashed Audio_Purged_At migration:', e.message); }
    if (attempt > 1) console.log('[BIRDASH] detections_trashed schema ready');
  } catch (e) {
    if (e.code === 'SQLITE_BUSY' && attempt < 60) {  // up to ~30 min of retries
      setTimeout(() => _ensureTrashTable(attempt + 1), 30 * 1000);
    } else {
      console.error('[BIRDASH] detections_trashed migration failed:', e.message);
    }
  }
}
// First attempt happens after the server is listening, not during the
// synchronous boot phase, so a busy DB doesn't block startup.
setTimeout(() => _ensureTrashTable(), 5 * 1000);

// Quality events table (Phase B). Same deferred-retry pattern — engine
// also creates it on its own boot, but having birdash try too means a
// fresh install where birdash starts before birdengine still gets the
// table created so the Quality page doesn't 500 on first load.
const _qualitySql = [
  `CREATE TABLE IF NOT EXISTS quality_events (
    Date TEXT NOT NULL,
    Hour INTEGER NOT NULL,
    cross_confirm_rejected INTEGER DEFAULT 0,
    privacy_dropped        INTEGER DEFAULT 0,
    dog_dropped            INTEGER DEFAULT 0,
    dog_cooldown_skipped   INTEGER DEFAULT 0,
    throttle_dropped       INTEGER DEFAULT 0,
    files_processed        INTEGER DEFAULT 0,
    PRIMARY KEY (Date, Hour)
  )`,
  'CREATE INDEX IF NOT EXISTS idx_quality_date ON quality_events(Date)',
];
function _ensureQualityTable(attempt = 1) {
  try {
    for (const sql of _qualitySql) dbWrite.exec(sql);
    if (attempt > 1) console.log('[BIRDASH] quality_events schema ready');
  } catch (e) {
    if (e.code === 'SQLITE_BUSY' && attempt < 60) {
      setTimeout(() => _ensureQualityTable(attempt + 1), 30 * 1000);
    } else {
      console.error('[BIRDASH] quality_events migration failed:', e.message);
    }
  }
}
setTimeout(() => _ensureQualityTable(), 6 * 1000);

// Where the model heard its species in a clip (engine/locate.py), and the
// recentring check (engine/stability.py). Until 1.113.0 these tables were
// made by hand on one station; the others had neither.
function _ensureLocateTables(attempt = 1) {
  try {
    for (const sql of require('./call-location').SCHEMA) dbWrite.exec(sql);
  } catch (e) {
    if (e.code === 'SQLITE_BUSY' && attempt < 60) setTimeout(() => _ensureLocateTables(attempt + 1), 30 * 1000).unref();
    else console.error('[BIRDASH] call location tables:', e.message);
  }
}
setTimeout(() => _ensureLocateTables(), 7 * 1000).unref();

// ── Multi-source migration (P1) ─────────────────────────────────────────────
// Add Source column to existing tables that pre-date multi-source. The
// engine now records `Source = 'garden' / 'feeder' / ...` for detections
// captured from a per-source incoming/<key>/ subdirectory; legacy
// single-source captures keep Source NULL. Idempotent — only runs when the
// column doesn't already exist.
{
  const cols = new Set(dbWrite.prepare("PRAGMA table_info(detections)").all().map(r => r.name));
  if (!cols.has('Source')) {
    console.log('[BIRDASH] Migrating detections: adding Source column');
    dbWrite.exec('ALTER TABLE detections ADD COLUMN Source TEXT');
  }
  // A database taken over from BirdNET-Pi has no Model column: every page
  // that tells the detectors apart failed, and the engine could not write.
  if (!cols.has('Model')) {
    console.log('[BIRDASH] Migrating detections: adding Model column');
    dbWrite.exec("ALTER TABLE detections ADD COLUMN Model VARCHAR(50)");
    dbWrite.exec("UPDATE detections SET Model = 'BirdNET' WHERE Model IS NULL");
  }
  // Audio_Purged_At: unix timestamp when auto-purge deleted the MP3. NULL
  // = audio still on disk. The detection row stays intact so stats and
  // history are preserved; only the player UI shows a "purged" placeholder.
  if (!cols.has('Audio_Purged_At')) {
    console.log('[BIRDASH] Migrating detections: adding Audio_Purged_At column');
    dbWrite.exec('ALTER TABLE detections ADD COLUMN Audio_Purged_At INTEGER');
  }
  // Audio_Missing: the clip's name, moved here from File_Name while its file is
  // not found, and put back when the file is (engine/sounds.py).
  if (!cols.has('Audio_Missing')) {
    console.log('[BIRDASH] Migrating detections: adding Audio_Missing column');
    dbWrite.exec('ALTER TABLE detections ADD COLUMN Audio_Missing TEXT');
  }
}

// ── Favorites table ──────────────────────────────────────────────────────────
dbWrite.exec(`CREATE TABLE IF NOT EXISTS favorites (
  com_name TEXT PRIMARY KEY,
  sci_name TEXT,
  added_at TEXT DEFAULT (datetime('now'))
)`);

// ── Notes table ─────────────────────────────────────────────────────────────
dbWrite.exec(`CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  com_name TEXT NOT NULL,
  sci_name TEXT,
  date TEXT,
  time TEXT,
  note TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
)`);
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_notes_species ON notes(com_name)');
dbWrite.exec('CREATE INDEX IF NOT EXISTS idx_notes_date ON notes(com_name, date)');

dbWrite.exec(`CREATE TABLE IF NOT EXISTS photo_preferences (
  sci_name TEXT NOT NULL,
  preferred_idx INTEGER DEFAULT 0,
  banned_urls TEXT DEFAULT '[]',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (sci_name)
)`);

// ── Pre-aggregated statistics tables ──────────────────────────────────────────
const aggregates = require('./aggregates');
aggregates.createTables(dbWrite);

console.log(`[BIRDASH] birds.db ouvert : ${DB_PATH}`);

// ── Periodic WAL checkpoint ────────────────────────────────────────────────
// Without this the WAL can grow to tens of MB during dawn chorus when the
// readonly `db` connection (used by /api/query) keeps cycling through
// short read transactions: most pages stay pinned and autocheckpoint
// (PASSIVE every 1000 pages) only frees a fraction. A bloated WAL slows
// every write and pushes the engine's 30s busy_timeout over the edge,
// surfacing as `sqlite3.OperationalError: database is locked` on the
// Python side. TRUNCATE every minute keeps the WAL bounded.
const _checkpointTimer = setInterval(() => {
  try {
    // Best-effort: TRUNCATE may downgrade to PASSIVE if readers still
    // hold snapshots, which is fine — we'll get the rest next round.
    dbWrite.pragma('wal_checkpoint(TRUNCATE)');
  } catch (e) {
    console.warn('[BIRDASH] wal_checkpoint failed:', e.message);
  }
}, 60 * 1000);
_checkpointTimer.unref();

// Fresh statistics for SQLite's choice of index, once a night.
require('./db-stats').start(dbWrite);

// ── Birdash validation database ──────────────────────────────────────────────

let birdashDb;
try {
  // better-sqlite3 will create the file if missing, but NOT the parent
  // directory. On CI / fresh installs where $HOME/birdash/ doesn't exist
  // yet, that throws ENOENT and birdashDb stays null — which then makes
  // every validations/weather/quality_events route 500. mkdirSync first.
  fs.mkdirSync(path.dirname(BIRDASH_DB_PATH), { recursive: true });
  birdashDb = new Database(BIRDASH_DB_PATH);
  dbPragmas.applyWritePragmas(birdashDb);
  birdashDb.exec(`CREATE TABLE IF NOT EXISTS validations (
    date       TEXT,
    time       TEXT,
    sci_name   TEXT,
    status     TEXT DEFAULT 'unreviewed',
    notes      TEXT DEFAULT '',
    updated_at TEXT,
    heard      TEXT,
    PRIMARY KEY(date, time, sci_name)
  )`);
  // The species heard instead, when the one proposed is rejected (other-birds.js). Added in 1.144.0.
  if (!birdashDb.pragma('table_info(validations)').some(c => c.name === 'heard')) birdashDb.exec('ALTER TABLE validations ADD COLUMN heard TEXT');
  // Observations handed over to a site of naturalists, as their owner says (share.html).
  birdashDb.exec(`CREATE TABLE IF NOT EXISTS shared (
    date     TEXT NOT NULL,
    sci_name TEXT NOT NULL,
    time     TEXT NOT NULL,
    at       TEXT NOT NULL,
    PRIMARY KEY(date, sci_name)
  )`);
  birdashDb.exec(`CREATE TABLE IF NOT EXISTS weather_hourly (
    date          TEXT NOT NULL,
    hour          INTEGER NOT NULL,
    temp_c        REAL,
    humidity_pct  REAL,
    wind_kmh      REAL,
    wind_dir_deg  INTEGER,
    precip_mm     REAL,
    cloud_pct     REAL,
    pressure_hpa  REAL,
    weather_code  INTEGER,
    fetched_at    INTEGER NOT NULL,
    PRIMARY KEY(date, hour)
  )`);
  birdashDb.exec(require('./set-aside').SCHEMA);
  // What was answered, and by whom: one row added per answer (answers.js). Added in 1.161.0.
  const answers = require('./answers');
  birdashDb.exec(answers.SCHEMA);
  birdashDb.exec(require('./method').SCHEMA);
  birdashDb.exec(require('./deletions').SCHEMA);
  try { const n = answers.catchUp(birdashDb); if (n) console.log(`[answers] ${n} answers from before entered in the history`); } catch (e) { console.error('[answers] history not brought up to date:', e.message); }
  console.log(`[BIRDASH] birdash.db ouvert : ${BIRDASH_DB_PATH}`);
} catch(e) {
  console.error('[BIRDASH] birdash.db error:', e.message);
  // Damaged, going on would count every rejected detection again: rescue.js asks.
  if (/^SQLITE_(CORRUPT|NOTADB)/.test(e.code)) throw Object.assign(e, { file: 'birdash.db' });
  birdashDb = null;
}

// ATTACH birdash.db to both connections so SQL queries can exclude rejected
// detections via the `active_detections` view. Falls back to a pass-through
// view (= all detections) when birdash.db could not be opened.
const activeView = require('./active-view');
let _rejectedReady = false;
try {
  if (!birdashDb) throw new Error('birdash.db unavailable');
  for (const conn of [db, dbWrite]) {
    conn.exec(`ATTACH '${BIRDASH_DB_PATH}' AS vdb`);
    activeView.create(conn);
  }
  _rejectedReady = true;
  console.log('[BIRDASH] active_detections view created (excludes rejected)');
} catch(e) {
  try {
    db.exec('CREATE TEMP VIEW IF NOT EXISTS active_detections AS SELECT * FROM detections');
    dbWrite.exec('CREATE TEMP VIEW IF NOT EXISTS active_detections AS SELECT * FROM detections');
    for (const conn of [db, dbWrite]) require('./set-aside').table(conn);
  } catch {}
  console.warn('[BIRDASH] active_detections fallback (no rejection filter):', e.message);
}

/** Call after any change to the validations, or to the rows they point at. */
function refreshRejected() {
  if (!_rejectedReady) return;
  for (const conn of [db, dbWrite]) {
    try { activeView.refresh(conn); } catch (e) { console.warn('[BIRDASH] rejected rows refresh:', e.message); }
  }
}

// ── Taxonomy database ─────────────────────────────────────────────────────────
const TAXONOMY_DB_PATH = path.join(process.env.HOME, 'birdash', 'config', 'taxonomy.db');
const TAXONOMY_CSV_URL = 'https://api.ebird.org/v2/ref/taxonomy/ebird?fmt=csv&cat=species';
const TAXONOMY_CACHE_PATH = path.join(process.env.HOME, 'birdash', 'config', 'ebird-taxonomy.csv');

const { toEbird } = require('./taxonomy-synonyms');

let taxonomyDb;
try {
  taxonomyDb = new Database(TAXONOMY_DB_PATH);
  dbPragmas.applyWritePragmas(taxonomyDb);
  taxonomyDb.exec(`CREATE TABLE IF NOT EXISTS species_taxonomy (
    sci_name    TEXT PRIMARY KEY,
    order_name  TEXT,
    family_sci  TEXT,
    family_com  TEXT,
    ebird_code  TEXT,
    taxon_order REAL
  )`);
  taxonomyDb.exec('CREATE INDEX IF NOT EXISTS idx_tax_order ON species_taxonomy(order_name)');
  taxonomyDb.exec('CREATE INDEX IF NOT EXISTS idx_tax_family ON species_taxonomy(family_sci)');
  taxonomyDb.exec(`CREATE TABLE IF NOT EXISTS family_translations (
    family_sci  TEXT NOT NULL,
    locale      TEXT NOT NULL,
    family_com  TEXT,
    PRIMARY KEY (family_sci, locale)
  )`);
  console.log('[BIRDASH] taxonomy.db ouvert');
} catch(e) {
  console.error('[BIRDASH] taxonomy.db error:', e.message);
  taxonomyDb = null;
}

async function refreshTaxonomy() {
  if (!taxonomyDb) return;
  const count = taxonomyDb.prepare('SELECT COUNT(*) as n FROM species_taxonomy').get().n;
  if (count > 1000) {
    console.log(`[BIRDASH] Taxonomy already populated (${count} species)`);
    console.log(`[BIRDASH] Family translations: ${taxonomyDb.prepare('SELECT COUNT(*) as n FROM family_translations').get().n} entries`);
    return;
  }

  console.log('[BIRDASH] Downloading eBird taxonomy...');
  let csvData;
  try {
    const stat = await fsp.stat(TAXONOMY_CACHE_PATH);
    const age = Date.now() - stat.mtimeMs;
    if (age < 30 * 24 * 3600 * 1000) {
      csvData = await fsp.readFile(TAXONOMY_CACHE_PATH, 'utf8');
      console.log('[BIRDASH] Using cached eBird taxonomy CSV');
    }
  } catch(e) {}

  if (!csvData) {
    try {
      csvData = await new Promise((resolve, reject) => {
        https.get(TAXONOMY_CSV_URL, res => {
          if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
          let data = '';
          res.on('data', c => data += c);
          res.on('end', () => resolve(data));
          res.on('error', reject);
        }).on('error', reject);
      });
      await fsp.writeFile(TAXONOMY_CACHE_PATH, csvData);
      console.log('[BIRDASH] eBird taxonomy downloaded and cached');
    } catch(e) {
      console.error('[BIRDASH] Failed to download eBird taxonomy:', e.message);
      return;
    }
  }

  const lines = csvData.split('\n');
  const header = lines[0];
  const cols = header.split(',');
  const iSci = cols.indexOf('SCIENTIFIC_NAME');
  const iOrder = cols.indexOf('ORDER');
  const iFamCom = cols.indexOf('FAMILY_COM_NAME');
  const iFamSci = cols.indexOf('FAMILY_SCI_NAME');
  const iCode = cols.indexOf('SPECIES_CODE');
  const iTaxon = cols.indexOf('TAXON_ORDER');

  if (iSci < 0 || iOrder < 0) {
    console.error('[BIRDASH] eBird CSV format unrecognized');
    return;
  }

  const insert = taxonomyDb.prepare(
    'INSERT OR REPLACE INTO species_taxonomy (sci_name, order_name, family_sci, family_com, ebird_code, taxon_order) VALUES (?,?,?,?,?,?)'
  );
  const tx = taxonomyDb.transaction((rows) => { for (const r of rows) insert.run(...r); });

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const fields = [];
    let field = '', inQuote = false;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (ch === '"') { inQuote = !inQuote; continue; }
      if (ch === ',' && !inQuote) { fields.push(field); field = ''; continue; }
      field += ch;
    }
    fields.push(field);
    if (fields.length <= Math.max(iSci, iOrder, iFamSci, iFamCom)) continue;
    rows.push([
      fields[iSci], fields[iOrder], fields[iFamSci] || '', fields[iFamCom] || '',
      fields[iCode] || '', parseFloat(fields[iTaxon]) || 0
    ]);
  }
  tx(rows);

  const synInsert = taxonomyDb.prepare(
    'INSERT OR IGNORE INTO species_taxonomy (sci_name, order_name, family_sci, family_com, ebird_code, taxon_order) ' +
    'SELECT ?, order_name, family_sci, family_com, ebird_code, taxon_order FROM species_taxonomy WHERE sci_name = ?'
  );
  for (const [birdnet, ebird] of Object.entries(toEbird)) {
    synInsert.run(birdnet, ebird);
  }

  console.log(`[BIRDASH] Taxonomy populated: ${rows.length} species`);
  console.log(`[BIRDASH] Family translations: ${taxonomyDb.prepare('SELECT COUNT(*) as n FROM family_translations').get().n} entries`);
}

module.exports = {
  db, dbWrite, birdashDb, taxonomyDb, DB_PATH, SONGS_DIR,
  EBIRD_API_KEY, BW_STATION_ID,
  aggregates, refreshRejected,
  refreshTaxonomy, closeAll() {
    aggregates.stopPeriodicRefresh();
    clearInterval(_checkpointTimer);
    require('./db-stats').stop();
    try { db.close(); } catch{} try { dbWrite.close(); } catch{}
    try { if (taxonomyDb) taxonomyDb.close(); } catch{} try { if (birdashDb) birdashDb.close(); } catch{}
  },
};
