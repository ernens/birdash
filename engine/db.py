"""BirdEngine — SQLite detections DB bootstrap + write.

Extracted from engine.py during the refactor; behavior unchanged.
"""

import json
import logging
import os
import sqlite3
import time

log = logging.getLogger("birdengine")


def resolve_db_path():
    """Resolve the canonical birds.db path the same way the engine does at
    boot — reading `[output] local_db` from `engine/config.toml` — so
    sub-modules (bbox, stability) can't drift onto a stale fixture by
    accident. Falls back to env var / legacy / fresh-install paths only if
    the TOML can't be read.

    Order: $BIRDASH_DB → config.toml output.local_db → ~/BirdNET-Pi/scripts/birds.db
    (legacy upgrade path) → ~/birdash/data/birds.db (fresh install layout).
    """
    env = os.environ.get("BIRDASH_DB")
    if env:
        return env
    cfg_path = os.path.join(os.path.dirname(__file__), "config.toml")
    try:
        import toml
        cfg = toml.load(cfg_path)
        configured = cfg.get("output", {}).get("local_db")
        if configured:
            return os.path.expanduser(configured)
    except Exception:
        pass
    for p in (os.path.expanduser("~/BirdNET-Pi/scripts/birds.db"),
              os.path.expanduser("~/birdash/data/birds.db")):
        if os.path.exists(p):
            return p
    return os.path.expanduser("~/birdash/data/birds.db")


# Written by a station at work, never by an installation (see server/lib/rescue.js).
LIVED = ("db-stats.json", "backup-count.json")


def open_db(db_path, config_dir, wait_s=30, sleep=time.sleep):
    """init_db for the engine at work: waits rather than making things worse.

    Without its database, a station that had one (a disk not there?) must not
    get an empty one: it would hide the loss, then be saved over the good
    copies. A damaged one is left as it is until somebody goes back to a copy
    in the dashboard. Meanwhile the recordings wait in their folder.
    """
    said = None
    while True:
        lived = any(os.path.exists(os.path.join(config_dir, f)) for f in LIVED)
        try:
            gone = lived and (not os.path.exists(db_path) or os.path.getsize(db_path) == 0)
            why = "is not there" if gone else None
            if not gone:
                return init_db(db_path)
        except sqlite3.DatabaseError as e:
            # Locked, full…: as before, systemd starts the engine again.
            if isinstance(e, sqlite3.OperationalError):
                raise
            why = str(e)
        if why != said:
            log.error("Database %s %s: the engine waits. See the dashboard.", db_path, why)
            said = why
        sleep(wait_s)


def init_db(db_path):
    """Create the detections database if it doesn't exist + run idempotent migrations."""
    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    # 60 s busy-wait absorbs dawn-chorus contention with three concurrent
    # writers (engine, stability worker, birdash aggregates refresh) plus
    # the WAL checkpoint stalls that can pile on top during heavy traffic.
    # Birdash uses 30 s; the engine staying patient longer means *it*
    # waits rather than raising "database is locked" — at the cost of a
    # slightly slower per-detection insert under contention.
    conn = sqlite3.connect(db_path, check_same_thread=False, timeout=60)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=60000")
    # Cap WAL file after each checkpoint. Default is unlimited; on
    # 2026-05-09 birds.db-wal grew to 8.6 GB and blocked all writes
    # because long-lived readers (birdash, stability worker) were
    # preventing checkpoints from completing. 64 MB is well above
    # a dawn-chorus burst.
    conn.execute("PRAGMA journal_size_limit=67108864")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS detections (
            Date DATE,
            Time TIME,
            Sci_Name VARCHAR(100) NOT NULL,
            Com_Name VARCHAR(100) NOT NULL,
            Confidence FLOAT,
            Lat FLOAT,
            Lon FLOAT,
            Cutoff FLOAT,
            Week INT,
            Sens FLOAT,
            Overlap FLOAT,
            File_Name VARCHAR(100) NOT NULL,
            Model VARCHAR(50),
            Source TEXT
        )
    """)
    # Canonical detection indexes. Birdash bootstrap (server/lib/db.js)
    # mirrors this list and adds two more (idx_date_conf, idx_date_hour_conf)
    # used by the quality dashboard and weather JOIN heatmap.
    #
    #   idx_date_time — (Date, Time DESC). Last-hour KPI, recent-row scans.
    #   idx_com_name  — (Com_Name).        Common-name lookup.
    #   idx_sci_name  — (Sci_Name).        Sci-name lookup.
    #   idx_date_sci  — (Date, Sci_Name).  Required by INDEXED BY hints in
    #                                      metrics.js (species 30d) and
    #                                      notification-watcher.js. Without
    #                                      it the planner full-scans
    #                                      idx_sci_name (660 ms on 345k rows).
    #   idx_date_com  — (Date, Com_Name).  Required by INDEXED BY hint in
    #                                      quality.js (throttleEffect).
    conn.execute("CREATE INDEX IF NOT EXISTS idx_date_time ON detections(Date, Time DESC)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_com_name ON detections(Com_Name)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_sci_name ON detections(Sci_Name)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_date_sci ON detections(Date, Sci_Name)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_date_com ON detections(Date, Com_Name)")

    # One-shot cleanup of strict-duplicate indexes carried over from older
    # BirdNET-Pi schema variants. They cost insert time (extra B-tree update
    # per row, painful at dawn chorus) and ~50 MB on disk for zero benefit
    # — same columns, same direction as the canonical names above.
    # Idempotent: no-op once they're gone, no-op on fresh installs.
    for legacy in ("detections_Sci_Name", "detections_Com_Name", "idx_date_sciname"):
        try:
            conn.execute(f"DROP INDEX IF EXISTS {legacy}")
        except sqlite3.OperationalError as e:
            log.warning("[schema] could not drop legacy index %s: %s", legacy, e)

    # Migration: add Source column to existing tables that pre-date multi-source.
    # PRAGMA table_info is the portable way to check column presence on SQLite.
    cols = {row[1] for row in conn.execute("PRAGMA table_info(detections)").fetchall()}
    # A database taken over from BirdNET-Pi has no Model column (1.113.0).
    if "Model" not in cols:
        conn.execute("ALTER TABLE detections ADD COLUMN Model VARCHAR(50)")
        conn.execute("UPDATE detections SET Model = 'BirdNET' WHERE Model IS NULL")
    if "Source" not in cols:
        conn.execute("ALTER TABLE detections ADD COLUMN Source TEXT")
    # Audio_Purged_At: unix timestamp set by birdash's auto-purge when the
    # MP3 is deleted. NULL means audio still on disk. Engine doesn't read
    # or set it — purely a birdash concern — but the column lives on the
    # detections table so the migration must happen here too.
    if "Audio_Purged_At" not in cols:
        conn.execute("ALTER TABLE detections ADD COLUMN Audio_Purged_At INTEGER")
    # Audio_Missing: the clip's name, moved here while its file is not found.
    # It goes back to File_Name when the file does (sounds.py, 1.159.0).
    if "Audio_Missing" not in cols:
        conn.execute("ALTER TABLE detections ADD COLUMN Audio_Missing TEXT")

    # Quality events — engine-emitted hourly counters consumed by the
    # Quality page. Definitions live in docs/QUALITY_METRICS.md; never
    # add a column here without a matching entry in that spec.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS quality_events (
            Date TEXT NOT NULL,
            Hour INTEGER NOT NULL,
            cross_confirm_rejected INTEGER DEFAULT 0,
            privacy_dropped        INTEGER DEFAULT 0,
            dog_dropped            INTEGER DEFAULT 0,
            dog_cooldown_skipped   INTEGER DEFAULT 0,
            throttle_dropped       INTEGER DEFAULT 0,
            files_processed        INTEGER DEFAULT 0,
            PRIMARY KEY (Date, Hour)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_quality_date ON quality_events(Date)")

    # Listening journal: the hours really listened to, per microphone, and how
    # loud the background was. By the hour of the recording, not of its
    # analysis. The levels are sums over `files`: divide to read them.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS listening_hours (
            Date TEXT NOT NULL,
            Hour INTEGER NOT NULL,
            Source TEXT NOT NULL DEFAULT '',
            seconds   REAL DEFAULT 0,
            dropped   REAL DEFAULT 0,
            files     INTEGER DEFAULT 0,
            noise_sum REAL DEFAULT 0,
            hum_sum   REAL DEFAULT 0,
            PRIMARY KEY (Date, Hour, Source)
        )
    """)

    # What BirdNET said of each Perch window, per day and species.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS quality_agreement (
            Date TEXT NOT NULL,
            Sci_Name TEXT NOT NULL,
            confirmed   INTEGER DEFAULT 0,
            unconfirmed INTEGER DEFAULT 0,
            sure_heard  INTEGER DEFAULT 0,
            sure_alone  INTEGER DEFAULT 0,
            PRIMARY KEY (Date, Sci_Name)
        )
    """)
    # The other way round (1.105.0): what Perch said of each BirdNET detection.
    have = {r[1] for r in conn.execute("PRAGMA table_info(quality_agreement)")}
    for col in ("bn_heard", "bn_faint", "bn_alone"):
        if col not in have:
            conn.execute(f"ALTER TABLE quality_agreement ADD COLUMN {col} INTEGER DEFAULT 0")

    # The same two counts for another pair: BirdNET V3 checked by V2.4 (1.127.0).
    conn.execute("""
        CREATE TABLE IF NOT EXISTS quality_agreement_v3 (
            Date TEXT NOT NULL,
            Sci_Name TEXT NOT NULL,
            confirmed   INTEGER DEFAULT 0,
            unconfirmed INTEGER DEFAULT 0,
            sure_heard  INTEGER DEFAULT 0,
            sure_alone  INTEGER DEFAULT 0,
            bn_heard    INTEGER DEFAULT 0,
            bn_faint    INTEGER DEFAULT 0,
            bn_alone    INTEGER DEFAULT 0,
            PRIMARY KEY (Date, Sci_Name)
        )
    """)

    # A model on trial (trial.py): what it heard, and the recordings it had.
    # Apart from `detections`: nothing here is a detection of the station.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS trial_heard (
            Date TEXT NOT NULL,
            Time TEXT NOT NULL,
            Sci_Name TEXT NOT NULL,
            Com_Name TEXT NOT NULL,
            Confidence REAL NOT NULL,
            Model TEXT NOT NULL,
            Source TEXT NOT NULL DEFAULT '',
            File_Name TEXT NOT NULL DEFAULT '',
            Verdict TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (Date, Time, Sci_Name, Model, Source)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS trial_files (
            Date TEXT NOT NULL,
            Time TEXT NOT NULL,
            Seconds REAL NOT NULL,
            Model TEXT NOT NULL,
            Source TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (Date, Time, Model, Source)
        )
    """)

    # The settings that decide what is counted, each time they change.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS engine_settings (
            At       TEXT PRIMARY KEY,
            Kind     TEXT NOT NULL,
            Changed  TEXT NOT NULL DEFAULT '[]',
            Settings TEXT NOT NULL DEFAULT '{}'
        )
    """)

    conn.commit()
    return conn


def note_engine_settings(conn, at, settings):
    """Write the settings down when they differ from the last ones noted.

    `at` is local time, like the detections. The first row ever is 'start':
    nothing is known of what came before. Returns the names of what changed,
    None when nothing did.
    """
    last = conn.execute(
        "SELECT Settings FROM engine_settings ORDER BY At DESC LIMIT 1").fetchone()
    if last is None:
        kind, changed = "start", []
    else:
        before = json.loads(last[0])
        changed = sorted(k for k in {*before, *settings} if before.get(k) != settings.get(k))
        if not changed:
            return None
        kind = "change"
    conn.execute("INSERT OR REPLACE INTO engine_settings (At, Kind, Changed, Settings) VALUES (?, ?, ?, ?)",
                 (at, kind, json.dumps(changed), json.dumps(settings, sort_keys=True)))
    conn.commit()
    return changed


def upsert_quality_events(conn, date, hour, counters):
    """Merge a partial counter snapshot into the per-(date, hour) row.

    Uses INSERT … ON CONFLICT DO UPDATE so callers don't have to know
    whether the row already exists. Counters are added (not replaced) so
    flushing twice in the same hour just sums them up.

    `counters` is a dict with any subset of:
      cross_confirm_rejected, privacy_dropped, dog_dropped,
      dog_cooldown_skipped, throttle_dropped, files_processed
    """
    keys = ["cross_confirm_rejected", "privacy_dropped", "dog_dropped",
            "dog_cooldown_skipped", "throttle_dropped", "files_processed"]
    # The engine names this counter after its outcome; the column kept the
    # name of the original spec. Without the mapping the figure was lost.
    counters = dict(counters)
    if "perch_rejected_no_echo" in counters:
        counters["cross_confirm_rejected"] = (
            counters.get("cross_confirm_rejected", 0)
            + counters["perch_rejected_no_echo"])
    values = {k: int(counters.get(k, 0)) for k in keys}
    cols = ", ".join(keys)
    placeholders = ", ".join("?" * len(keys))
    update_clause = ", ".join(f"{k} = {k} + excluded.{k}" for k in keys)
    conn.execute(
        f"INSERT INTO quality_events (Date, Hour, {cols}) VALUES (?, ?, {placeholders}) "
        f"ON CONFLICT (Date, Hour) DO UPDATE SET {update_clause}",
        (date, int(hour), *[values[k] for k in keys])
    )
    conn.commit()


LISTENING_KEYS = ("seconds", "dropped", "files", "noise_sum", "hum_sum")


def upsert_listening(conn, hours):
    """Add { (date, hour, source): { seconds, dropped, files, noise_sum, hum_sum } }."""
    cols = ", ".join(LISTENING_KEYS)
    update_clause = ", ".join(f"{k} = {k} + excluded.{k}" for k in LISTENING_KEYS)
    conn.executemany(
        f"INSERT INTO listening_hours (Date, Hour, Source, {cols}) VALUES (?, ?, ?, {', '.join('?' * len(LISTENING_KEYS))}) "
        f"ON CONFLICT (Date, Hour, Source) DO UPDATE SET {update_clause}",
        [(date, hour, source or "", *[v.get(k, 0) for k in LISTENING_KEYS]) for (date, hour, source), v in hours.items()]
    )
    conn.commit()


AGREEMENT_KEYS = ("confirmed", "unconfirmed", "sure_heard", "sure_alone",
                  "bn_heard", "bn_faint", "bn_alone")


def upsert_quality_agreement(conn, date, counters):
    """Add { (sci_name, outcome): n } to the day's rows, one per species.
    Outcomes that begin with v3_ belong to the other pair and its table."""
    for table, prefix in (("quality_agreement", ""), ("quality_agreement_v3", "v3_")):
        rows = {}
        for (sci, outcome), n in counters.items():
            key = outcome[len(prefix):] if outcome.startswith(prefix) else None
            if key in AGREEMENT_KEYS:
                rows.setdefault(sci, dict.fromkeys(AGREEMENT_KEYS, 0))[key] += int(n)
        if rows:
            _add_agreement(conn, table, date, rows)
    conn.commit()


def _add_agreement(conn, table, date, rows):
    cols = ", ".join(AGREEMENT_KEYS)
    update_clause = ", ".join(f"{k} = {k} + excluded.{k}" for k in AGREEMENT_KEYS)
    conn.executemany(
        f"INSERT INTO {table} (Date, Sci_Name, {cols}) VALUES ({', '.join('?' * (2 + len(AGREEMENT_KEYS)))}) "
        f"ON CONFLICT (Date, Sci_Name) DO UPDATE SET {update_clause}",
        [(date, sci, *[v[k] for k in AGREEMENT_KEYS]) for sci, v in rows.items()]
    )


def free_clip_name(conn, det):
    """A clip name no other detection uses.

    Clip names are "<species>-<percent>-<recording>.mp3". Two detections of
    the same species in one recording with the same rounded percent (the two
    models, or two song bouts) got the same name, and the second clip
    overwrote the first: the first row then played the other one's sound.
    A taken name gets "_2", "_3"… before ".mp3". Rows sharing a recording are
    dated the recording's day or the next one, so the lookup reads two days
    of the Date index ("+Sci_Name" keeps SQLite off the species index, which
    would read the species' whole history: 107 ms instead of a few).
    """
    name = det["file_name"]
    if not name.endswith(".mp3"):
        return name
    taken = {r[0] for r in conn.execute(
        "SELECT COALESCE(NULLIF(File_Name, ''), Audio_Missing) FROM detections"
        " WHERE Date BETWEEN date(?, '-1 day') AND ? AND +Sci_Name=?",
        (det["date"], det["date"], det["sci_name"])
    ).fetchall()}
    stem, n = name[:-4], 2
    while name in taken:
        name = f"{stem}_{n}.mp3"
        n += 1
    return name


def write_detection(conn, det):
    """Insert a detection row if not already present (avoids duplicates on restart).

    `det['source']` is optional — None means single-source / legacy origin
    (the column stays NULL). When set, it carries the source key (e.g.
    'garden', 'feeder', 'nestbox') derived from the recording subdirectory.
    """
    existing = conn.execute(
        "SELECT File_Name FROM detections WHERE Date=? AND Time=? AND Sci_Name=? AND Model=? LIMIT 1",
        (det["date"], det["time"], det["sci_name"], det["model"])
    ).fetchone()
    if existing:
        # Same detection seen again (restart): its clip keeps the row's name.
        if existing[0]:
            det["file_name"] = existing[0]
        return False
    det["file_name"] = free_clip_name(conn, det)
    conn.execute(
        "INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence,"
        " Lat, Lon, Cutoff, Week, Sens, Overlap, File_Name, Model, Source) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (det["date"], det["time"], det["sci_name"], det["com_name"],
         det["confidence"], det["lat"], det["lon"], det["cutoff"],
         det["week"], det["sens"], det["overlap"], det["file_name"],
         det["model"], det.get("source"))
    )
    conn.commit()
    return True
