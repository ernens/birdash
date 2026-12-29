"""BirdEngine — Recentring check worker.

Pulls candidate detections from `stability_queue`. For each, the model that
made the detection says where in the clip it hears the species (locate.py),
then listens to a window centred on that moment. A real call keeps its score;
a name given by the way the window happened to fall does not. The verdict goes
to `detection_stability_v1`, the place of the call to `detection_bbox_v1`.

The first version (stability_v1) centred the window on the loudest moment of
the clip, often wind, and had Perch judge the detections of BirdNET, whose
scores are on another scale. Its verdicts are no longer read.

Runs as its own systemd service (`birdengine-stability.service`),
disabled by default. Loads its own models — independent of the
main engine to keep restart blast radius small.

CLI :
    python stability.py              # daemon, polls queue every 30 s
    python stability.py --once FILE  # single check, prints result, no DB write
"""

import argparse
import logging
import re
import sqlite3
import sys
import time
from pathlib import Path

# Engine modules — loaded lazily in main() so --once tests don't trigger
# the heavy TFLite import path on every help/syntax-check.
log = logging.getLogger("birdengine-stability")

import locate
from db import resolve_db_path
DB_PATH = resolve_db_path()
CLIPS_ROOT = Path.home() / "BirdSongs" / "Extracted" / "By_Date"

# Engine directories. Fresh installs run from the repo (sibling of this
# module); legacy installs keep config.toml and models/ in ~/birdengine while
# running the repo's code. Reading only the sibling made the worker look for a
# model that was never there and restart every 30 s for months.
_ENGINE_DIRS = [Path(__file__).resolve().parent, Path.home() / "birdengine"]


def _read_section(engine_dir):
    """[stability_check] of engine_dir/config.toml, or None when absent."""
    try:
        import toml
        with open(engine_dir / "config.toml") as f:
            return toml.load(f).get("stability_check")
    except FileNotFoundError:
        return None
    except Exception as e:
        log.warning("[stability] could not read %s: %s", engine_dir / "config.toml", e)
        return None


ALGORITHM_VERSION = "stability_v2"   # same as server/lib/call-location.js
CALL_FOUND, CALL_NOT_FOUND = "model_v1", "model_v1_none"

# Defaults — overridable via config.toml [stability_check] section
DEFAULT_POLL_INTERVAL_S = 30
DEFAULT_ENGINE_QUIESCENT_S = 5.0
DEFAULT_MAX_ATTEMPTS = 3
DEFAULT_RATIO_STABLE = 0.8     # ratio >= 0.8 → stable
DEFAULT_RATIO_UNSTABLE = 0.5   # ratio < 0.5 → unstable
DEFAULT_CONFIDENCE_THRESHOLD = 0.6  # only enqueue detections below this
MODELS_IDLE_S = 600            # nothing to check for so long: give the memory back



# ── Producer-side enqueue (called from the live engine) ──────────────────

_producer_cache = None


def _producer_settings():
    """Lazy-load (enabled, threshold) from engine config.toml. Cached.

    Default: disabled — Phase 2 is opt-in. The worker side is also gated
    by systemctl enable, but having the producer also no-op when disabled
    keeps the queue from filling up on installs that never opt in.
    """
    global _producer_cache
    if _producer_cache is not None:
        return _producer_cache
    enabled = False
    threshold = DEFAULT_CONFIDENCE_THRESHOLD
    try:
        sc = _load_config()
        enabled = bool(sc.get("enabled", False))
        threshold = float(sc.get("confidence_threshold", DEFAULT_CONFIDENCE_THRESHOLD))
    except (TypeError, ValueError):
        pass
    _producer_cache = (enabled, threshold)
    return _producer_cache


def enqueue_for_check(file_name, confidence):
    """Best-effort INSERT into stability_queue.

    Returns True if enqueued, False if disabled / above threshold / on
    error. Silently swallows DB errors at warning level — a queue insert
    failure must never poison the inference pipeline.
    """
    enabled, threshold = _producer_settings()
    if not enabled:
        return False
    if confidence >= threshold:
        return False
    try:
        conn = sqlite3.connect(DB_PATH, timeout=60)
        conn.execute("PRAGMA busy_timeout = 60000")
        conn.execute("PRAGMA journal_size_limit = 67108864")
        try:
            with conn:
                conn.execute(
                    "INSERT OR IGNORE INTO stability_queue (file_name, enqueued_at) "
                    "VALUES (?, ?)", (file_name, int(time.time())))
        finally:
            conn.close()
        return True
    except Exception as e:
        log.warning("[stability] enqueue failed for %s: %s", file_name, e)
        return False


# ── DB helpers ─────────────────────────────────────────────────────────────

def _open_db():
    conn = sqlite3.connect(DB_PATH, timeout=60)
    conn.execute("PRAGMA busy_timeout = 60000")
    conn.execute("PRAGMA journal_size_limit = 67108864")
    return conn


def _peek_next(conn):
    """Pop oldest queued file_name. Returns (file_name, attempts) or None."""
    row = conn.execute(
        "SELECT file_name, attempts FROM stability_queue "
        "ORDER BY enqueued_at ASC LIMIT 1"
    ).fetchone()
    return row


def _bump_attempts(conn, file_name):
    with conn:
        conn.execute(
            "UPDATE stability_queue SET attempts = attempts + 1 WHERE file_name = ?",
            (file_name,)
        )


def _drop_from_queue(conn, file_name):
    with conn:
        conn.execute("DELETE FROM stability_queue WHERE file_name = ?", (file_name,))


def _load_context(conn, file_name):
    """The detection of a queued file_name."""
    det = conn.execute(
        "SELECT Date, Com_Name, Sci_Name, Confidence, Model, Time "
        "FROM detections WHERE File_Name = ? LIMIT 1",
        (file_name,)
    ).fetchone()
    if det is None:
        return None
    date, com, sci, original_conf, model, time_ = det
    return {
        "model": model or "",
        "offset_s": _offset(file_name, time_),
        "date": date,
        "com_name": com,
        "sci_name": sci,
        "original_confidence": float(original_conf),
    }


_INSERT_SQL = """
    INSERT INTO detection_stability_v1
      (file_name, recentered_confidence, ratio_to_original,
       stability_status, algorithm_version, inference_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(file_name) DO UPDATE SET
      recentered_confidence = excluded.recentered_confidence,
      ratio_to_original     = excluded.ratio_to_original,
      stability_status      = excluded.stability_status,
      algorithm_version     = excluded.algorithm_version,
      inference_ms          = excluded.inference_ms,
      created_at            = excluded.created_at
"""


def _write_result(conn, file_name, recentered_conf, ratio, status, inference_ms):
    with conn:
        conn.execute(_INSERT_SQL, (
            file_name, recentered_conf, ratio, status,
            ALGORITHM_VERSION, inference_ms, int(time.time())
        ))


# ── Audio + inference ─────────────────────────────────────────────────────

def _clip_path(date, com_name, file_name):
    safe = com_name.replace("'", "").replace(" ", "_")
    return CLIPS_ROOT / date / safe / file_name


def _offset(file_name, time_):
    """Seconds from the start of the recording (in the name) to the window."""
    m = re.search(r"(\d{2}):(\d{2}):(\d{2})[^:]*\.mp3$", file_name)
    t = re.match(r"(\d{2}):(\d{2}):(\d{2})", str(time_ or ""))
    if not m or not t:
        return 0
    f, w = ([int(v) for v in x.groups()] for x in (m, t))
    off = ((w[0] - f[0]) * 3600 + (w[1] - f[1]) * 60 + w[2] - f[2]) % 86400
    return off if off <= 600 else 0


def _classify_ratio(ratio, stable_th, unstable_th):
    if ratio >= stable_th:
        return "stable"
    if ratio < unstable_th:
        return "unstable"
    return "inconclusive"


# ── Single-shot check (testable without daemon loop) ──────────────────────

def _write_call(conn, file_name, call):
    found = call["found"]
    with conn:
        conn.execute("""INSERT INTO detection_bbox_v1 (file_name, t_min_s, t_max_s, f_min_hz, f_max_hz,
              peak_t_s, peak_energy, snr_estimate, truncated, algorithm_version, created_at)
            VALUES (?, ?, ?, 0, 0, ?, ?, ?, 0, ?, ?)
            ON CONFLICT(file_name) DO UPDATE SET t_min_s = excluded.t_min_s, t_max_s = excluded.t_max_s,
              f_min_hz = 0, f_max_hz = 0, peak_t_s = excluded.peak_t_s, peak_energy = excluded.peak_energy,
              snr_estimate = excluded.snr_estimate, truncated = 0,
              algorithm_version = excluded.algorithm_version, created_at = excluded.created_at""",
            (file_name, call.get("t0", 0), call.get("t1", 0),
             (call["t0"] + call["t1"]) / 2 if found else None, call["heard"], call["share"],
             CALL_FOUND if found else CALL_NOT_FOUND, int(time.time())))


def check_one(models, conn, file_name, *, stable_th=DEFAULT_RATIO_STABLE,
              unstable_th=DEFAULT_RATIO_UNSTABLE, dry_run=False):
    """Check one file. Returns the result, or None when there is nothing to say.

    `models` gives the model of a detection from its name (see Models). The
    score of the recentred window is compared with that of the original one,
    listened to again in the same clip by the same model: comparing with the
    score of the row would also measure the MP3 and the settings of the day.
    """
    ctx = _load_context(conn, file_name)
    if ctx is None:
        log.warning("[stability] no detection row for %s — skipping", file_name)
        return None
    mp3 = _clip_path(ctx["date"], ctx["com_name"], file_name)
    if not mp3.exists():
        log.warning("[stability] MP3 missing for %s at %s — skipping", file_name, mp3)
        return None

    t0 = time.perf_counter()
    try:
        model = models(ctx["model"])
        if model is None:
            log.warning("[stability] model %s not here — skipping %s", ctx["model"], file_name)
            return None
        audio = locate.decode(mp3, model.sample_rate)
        start = locate.window_start(len(audio) / model.sample_rate, ctx["offset_s"], model.chunk_duration, mp3)
        call = locate.locate(model, audio, ctx["sci_name"], start)
        recentered_conf = locate.recentred(model, audio, ctx["sci_name"], (call["t0"] + call["t1"]) / 2) if call["found"] else None
    except Exception as e:
        log.warning("[stability] inference failed for %s: %s", file_name, e)
        return None
    inference_ms = int((time.perf_counter() - t0) * 1000)

    # Not found again, or in no single second: nothing to centre on.
    ratio = recentered_conf / call["heard"] if call["found"] else 0.0
    status = _classify_ratio(ratio, stable_th, unstable_th) if call["found"] else "inconclusive"
    result = {
        "file_name": file_name,
        "sci_name": ctx["sci_name"],
        "model": ctx["model"],
        "original_confidence": ctx["original_confidence"],
        "heard_again": call["heard"],
        "call": (call["t0"], call["t1"]) if call["found"] else None,
        "recentered_confidence": recentered_conf or 0.0,
        "ratio_to_original": ratio,
        "stability_status": status,
        "inference_ms": inference_ms,
    }
    if not dry_run:
        _write_call(conn, file_name, call)
        _write_result(conn, file_name, recentered_conf or 0.0, ratio, status, inference_ms)
    return result


# ── Worker daemon loop ────────────────────────────────────────────────────

def _engine_busy(quiescent_s):
    """Soft check: if /tmp/birdengine-active sentinel was touched recently, the
    engine is mid-inference. We back off rather than fight for CPU.

    The engine doesn't write this sentinel today (matches Phase 1A backfill's
    behavior). The hook is here so when the engine starts emitting it the
    worker reacts without code changes.
    """
    sentinel = Path("/tmp/birdengine-active")
    if not sentinel.exists():
        return False
    try:
        age = time.time() - sentinel.stat().st_mtime
    except OSError:
        return False
    return age < quiescent_s


def _drain_one(models, *, max_attempts, stable_th, unstable_th):
    """Open conn, process at most one queue row, close conn. Returns True
    if a row was visited, False if the queue was empty.

    Per-iteration open/close is deliberate. A single long-lived conn
    parked across the polling sleep pins a WAL read snapshot, blocks
    checkpoints, and eventually freezes the engine's INSERTs with
    "database is locked" (incident 2026-05-11 — WAL grew to 28 MB,
    16 h of detections dropped).
    """
    conn = _open_db()
    try:
        row = _peek_next(conn)
        if row is None:
            return False
        file_name, attempts = row
        if attempts >= max_attempts:
            log.warning("[stability] dropping %s after %d attempts",
                        file_name, attempts)
            _drop_from_queue(conn, file_name)
            return True
        _bump_attempts(conn, file_name)
        try:
            res = check_one(models, conn, file_name,
                            stable_th=stable_th, unstable_th=unstable_th)
        except Exception as e:
            log.exception("[stability] check_one crashed for %s: %s", file_name, e)
            return True  # row stays in queue; attempts already incremented
        if res is not None:
            log.info("[stability] %s status=%s ratio=%.2f conf=%.3f→%.3f (%dms)",
                     file_name, res["stability_status"], res["ratio_to_original"],
                     res["original_confidence"], res["recentered_confidence"],
                     res["inference_ms"])
        # Drop on success OR on unrecoverable skip (no row / missing MP3 etc.) —
        # check_one returns None for both, but the warning already fired so
        # leaving it in queue would just spam. Bump-attempts already counted it.
        _drop_from_queue(conn, file_name)
        return True
    finally:
        conn.close()


def worker_loop(models, *, poll_interval_s=DEFAULT_POLL_INTERVAL_S,
                quiescent_s=DEFAULT_ENGINE_QUIESCENT_S,
                max_attempts=DEFAULT_MAX_ATTEMPTS,
                stable_th=DEFAULT_RATIO_STABLE,
                unstable_th=DEFAULT_RATIO_UNSTABLE):
    """Forever loop: drain stability_queue one item at a time, sleep on empty."""
    log.info("[stability] worker starting (poll=%ds, max_attempts=%d)",
             poll_interval_s, max_attempts)
    idle_since = time.time()
    while True:
        if _engine_busy(quiescent_s):
            time.sleep(quiescent_s)
            continue
        if _drain_one(models, max_attempts=max_attempts,
                      stable_th=stable_th, unstable_th=unstable_th):
            idle_since = time.time()
            continue
        if time.time() - idle_since > MODELS_IDLE_S:
            models.release()
        time.sleep(poll_interval_s)


# ── Entry point ───────────────────────────────────────────────────────────

def _load_config():
    """First [stability_check] section found in the engine directories
    (empty dict if none)."""
    for engine_dir in _ENGINE_DIRS:
        section = _read_section(engine_dir)
        if section is not None:
            return section
    return {}


class Models:
    """The models of the detections, loaded when one first needs them.

    `model` in [stability_check] replaces the Perch variant of the rows, for a
    station that keeps only a lighter one."""

    def __init__(self, cfg):
        self.cfg, self.loaded = cfg, {}

    def __call__(self, name):
        if name.lower().startswith("perch") and self.cfg.get("model"):
            name = self.cfg["model"]
        if name not in self.loaded:
            log.info("[stability] loading %s …", name or "BirdNET")
            self.loaded[name] = locate.load_model(name, float(self.cfg.get("sensitivity", 1.3)))
        return self.loaded[name]

    def release(self):
        self.loaded.clear()


def main():
    logging.basicConfig(
        level=logging.INFO,
        format="[%(asctime)s][%(name)s][%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", metavar="FILE_NAME",
                    help="Run a single check on this file and print the result (no DB write).")
    args = ap.parse_args()

    cfg = _load_config()
    models = Models(cfg)

    if args.once:
        conn = _open_db()
        try:
            res = check_one(models, conn, args.once, dry_run=True)
        finally:
            conn.close()
        if res is None:
            print("no result (see warnings above)")
            return 1
        for k, v in res.items():
            print(f"  {k}: {v}")
        return 0

    worker_loop(
        models,
        poll_interval_s=cfg.get("poll_interval_s", DEFAULT_POLL_INTERVAL_S),
        quiescent_s=cfg.get("engine_quiescent_s", DEFAULT_ENGINE_QUIESCENT_S),
        max_attempts=cfg.get("max_attempts", DEFAULT_MAX_ATTEMPTS),
        stable_th=cfg.get("ratio_stable", DEFAULT_RATIO_STABLE),
        unstable_th=cfg.get("ratio_unstable", DEFAULT_RATIO_UNSTABLE),
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
