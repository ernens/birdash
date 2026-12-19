#!/usr/bin/env python3
"""BirdEngine — Modern bird detection engine for Raspberry Pi 5.

Watches for WAV files from local recording, runs BirdNET / Perch
inference, and writes detections to SQLite.

The orchestration lives here in `BirdEngine`. The reusable units have
been split into focused sibling modules:

  audio.py       — read_audio, sound-level monitoring, adaptive gain,
                   filter pipeline, chunk splitter
  models.py      — TFLite wrappers (MData, BirdNET v1/v2.4, Perch v2)
                   + load_labels / load_language / get_model factory
  db.py          — SQLite bootstrap + write_detection
  birdweather.py — soundscape + detections upload
  clips.py       — MP3 extraction + matching plasma spectrogram PNG
  watcher.py     — WavHandler (rotates one-behind to avoid races)

Tests still import from `engine` so the symbols are re-exported below.
"""

import datetime
import json
import logging
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time

import numpy as np
import soundfile as sf
import toml
from watchdog.observers import Observer

log = logging.getLogger("birdengine")


# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

def load_config(path="config.toml"):
    with open(path) as f:
        return toml.load(f)


def _find_orphans(incoming_dir, pending_path, max_age_seconds=60):
    """Return WAV paths in incoming_dir that the watcher likely missed.

    Pure function (no I/O side-effects beyond stat) so it can be unit
    tested without spinning up a BirdEngine instance.

    A WAV is an orphan if:
    - It has been on disk for > max_age_seconds (so arecord has finished
      writing it; smaller defaults would race the rotation cycle).
    - It is not the watcher's current `_pending` entry (which the next
      on_created event will process anyway).

    Walks subdirs to support multi-source layouts (incoming/garden/, etc.)
    """
    if not os.path.isdir(incoming_dir):
        return []
    cutoff = time.time() - max_age_seconds
    orphans = []
    for root, _dirs, files in os.walk(incoming_dir):
        for fname in files:
            if not fname.endswith(".wav"):
                continue
            path = os.path.join(root, fname)
            if pending_path and os.path.abspath(path) == os.path.abspath(pending_path):
                continue
            try:
                if os.path.getmtime(path) < cutoff:
                    orphans.append(path)
            except OSError:
                pass
    orphans.sort()
    return orphans


# ---------------------------------------------------------------------------
# Re-exports — keep `from engine import X` working for tests + external code.
# New code should import directly from the relevant module.
# ---------------------------------------------------------------------------

from audio import (
    read_audio,
    compute_sound_level, record_sound_level,
    apply_adaptive_gain,
    load_audio_config, apply_filters,
    split_signal,
)
from models import (
    load_labels, load_language, create_interpreter,
    MDataModel, BirdNETv1Model, BirdNETModel, PerchModel,
    get_model,
)
from db import init_db, write_detection, upsert_quality_events
from birdweather import upload_to_birdweather
from clips import extract_clip
from bbox import compute_and_write_bbox
from stability import enqueue_for_check
from watcher import WavHandler


# ---------------------------------------------------------------------------
# Pure helpers (unit-tested in test_audit_fixes.py)
# ---------------------------------------------------------------------------

DEFAULT_MERGE_GAP_S = 15.0
DEFAULT_THROTTLE_COOLDOWN_S = 300
DEFAULT_THROTTLE_BYPASS = 0.995


def birdnet_week(date):
    """Week number in BirdNET's own calendar: 48 weeks, four per month.

    The MData model was trained on this calendar. Feeding it ISO weeks
    (1-53) drifts by up to four weeks in autumn, letting the wrong
    migrants in and keeping the right ones out.
    """
    return (date.month - 1) * 4 + min(4, (date.day - 1) // 7 + 1)


def merge_consecutive(candidates, max_gap_s):
    """Split detections into (kept, absorbed), one kept row per song bout.

    Analysis windows are 3-5 s long, so one bird singing through a 45 s
    recording used to produce up to 18 rows. Windows of the same species
    separated by at most `max_gap_s` of silence belong to the same bout;
    the most confident window represents it (its clip is the best one).
    A negative gap disables merging.
    """
    if max_gap_s < 0:
        return list(candidates), []
    best_of_bout, bout_end = {}, {}
    kept, absorbed = [], []
    for det in sorted(candidates, key=lambda d: d["_start"]):
        sci = det["sci_name"]
        if sci in bout_end and det["_start"] - bout_end[sci] <= max_gap_s:
            bout_end[sci] = max(bout_end[sci], det["_stop"])
            current = best_of_bout[sci]
            if det["confidence"] > current["confidence"]:
                absorbed.append(current)
                best_of_bout[sci] = det
            else:
                absorbed.append(det)
            continue
        if sci in best_of_bout:
            kept.append(best_of_bout[sci])
        best_of_bout[sci] = det
        bout_end[sci] = det["_stop"]
    kept.extend(best_of_bout.values())
    kept.sort(key=lambda d: d["_start"])
    return kept, absorbed


def load_taxonomy_synonyms():
    """BirdNET → eBird scientific-name map shared with the dashboard."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..",
                        "config", "taxonomy-synonyms.json")
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f).get("synonyms", {})
    except (OSError, ValueError) as e:
        log.warning("[taxonomy] synonyms unavailable: %s", e)
        return {}


def expand_with_synonyms(names, synonyms):
    """Add the BirdNET spelling of every eBird name present in `names`."""
    out = set(names)
    for birdnet, ebird in synonyms.items():
        if ebird in out:
            out.add(birdnet)
    return out


# ---------------------------------------------------------------------------
# Main processing
# ---------------------------------------------------------------------------

class BirdEngine:
    def __init__(self, config_path="config.toml"):
        self.config = load_config(config_path)
        self.base_dir = os.path.dirname(os.path.abspath(config_path))
        self.models_dir = os.path.join(self.base_dir, "models")
        self.shutdown = False
        self._shutdown_event = threading.Event()

        det = self.config["detection"]

        # birdnet.conf is the authoritative source for runtime thresholds
        # (UI-editable, hot-reloaded each loop). Merge it into `det` here
        # so the initial model is created with the same values the loop
        # will see — avoiding a split-brain where the model bakes in
        # toml-value 1.3 but the DB labels each detection with conf-value 1.0.
        birdnet_settings = self._read_birdnet_conf()
        self._overlay_birdnet_conf(det, birdnet_settings)
        self._overlay_station(birdnet_settings)

        sensitivity = det.get("sensitivity", 1.0)
        sf_thresh = det.get("sf_thresh", 0.03)
        mdata_version = det.get("mdata_version", 2)

        # Load primary model — prefer birdnet.conf MODEL if it exists
        primary_name = birdnet_settings.get("MODEL") or det["model"]
        log.info("Loading primary model: %s (sens=%.2f, sf=%.3f)",
                 primary_name, sensitivity, sf_thresh)
        self.primary_model = get_model(primary_name, self.models_dir,
                                       sensitivity, sf_thresh, mdata_version)
        self._primary_params = (primary_name, sensitivity, sf_thresh, mdata_version)
        log.info("Primary model loaded (sample_rate=%d, chunk=%ds)",
                 self.primary_model.sample_rate, self.primary_model.chunk_duration)

        # Load secondary model — prefer birdnet.conf, fallback to config.toml
        secondary_name = det.get("secondary_model", "")
        if birdnet_settings.get("DUAL_MODEL_ENABLED", "1") == "0":
            secondary_name = ""
        elif birdnet_settings.get("SECONDARY_MODEL"):
            secondary_name = birdnet_settings["SECONDARY_MODEL"]
        self.secondary_model = None
        self._secondary_params = None
        self._secondary_queue = None
        self._secondary_thread = None
        if secondary_name:
            log.info("Loading secondary model: %s", secondary_name)
            try:
                self.secondary_model = get_model(secondary_name, self.models_dir,
                                                  sensitivity, sf_thresh, mdata_version)
            except FileNotFoundError as e:
                # The second model is optional: keep detecting with the first.
                log.error("Secondary model %s is missing (%s) — running with the "
                          "primary model only", secondary_name, e.filename or e)
        if self.secondary_model:
            self._secondary_params = (secondary_name, sensitivity, sf_thresh, mdata_version)
            log.info("Secondary model loaded (sample_rate=%d, chunk=%ds)",
                     self.secondary_model.sample_rate, self.secondary_model.chunk_duration)
            from queue import Queue
            self._secondary_queue = Queue()

        # Dual-confirm coherence check — the feature is only meaningful with
        # BirdNET primary + Perch secondary. Any other topology silently
        # disables it; log a single warning at boot so the user knows their
        # birdnet.conf toggle has no effect.
        if int(float(det.get("dual_confirm_enabled", 0))) == 1:
            primary_is_perch = isinstance(self.primary_model, PerchModel)
            secondary_is_perch = isinstance(self.secondary_model, PerchModel)
            if primary_is_perch or not secondary_is_perch:
                log.warning("[dual-confirm] DUAL_CONFIRM_ENABLED=1 but topology is "
                            "not BirdNET-primary + Perch-secondary — feature disabled "
                            "for this run. (primary=%s, secondary=%s)",
                            self.primary_model.name,
                            self.secondary_model.name if self.secondary_model else "none")
            else:
                log.info("[dual-confirm] active — Perch detections below %.2f "
                         "must echo on BirdNET ≥ %.2f to be accepted",
                         float(det.get("perch_standalone_confidence", 0.85)),
                         float(det.get("birdnet_echo_confidence", 0.15)))

        # Load species names — prefer birdnet.conf DATABASE_LANG (source of
        # truth, shared with birdash UI), fallback to config.toml station.language
        lang = (birdnet_settings.get("DATABASE_LANG")
                or self.config["station"].get("language")
                or "en")[:2]
        try:
            self.names = load_language(lang, self.models_dir)
            self._current_lang = lang
        except FileNotFoundError:
            log.warning("Language '%s' not found, falling back to 'en'", lang)
            self.names = load_language("en", self.models_dir)
            self._current_lang = "en"

        # Init database
        db_path = self.config["output"]["local_db"]
        self.db = init_db(db_path)
        log.info("Database: %s", db_path)

        # Stats
        self.files_processed = 0
        self.detections_total = 0
        self.processed_files = set()
        self._db_lock = threading.Lock()
        self._post_threads = []  # Track post-processing threads for clean shutdown
        self._post_lock = threading.Lock()  # Guards _post_threads (primary + secondary workers both append)

        # ── Noisy-species throttle ────────────────────────────────────────
        # In-memory dict mapping (model, species) to the recording time of the
        # last row written (epoch seconds). One cooldown per model: sharing it
        # let whichever model ran first silence the other, which made the
        # BirdNET/Perch agreement figure meaningless.
        # When NOISY_THROTTLE_ENABLED is on in birdnet.conf, detections of the
        # same species within THROTTLE_COOLDOWN_SECONDS are dropped before
        # insert — unless their confidence is at or above
        # THROTTLE_BYPASS_CONFIDENCE (preserves "perfect" calls regardless).
        # Resets at process restart; that's fine, the cooldown re-anchors on
        # the first detection after restart.
        self._throttle_last = {}        # {(model, com_name): epoch}
        self._throttle_dropped = 0       # session counter (Prom-readable later)

        # ── User species inclusion / exclusion lists ──────────────────────
        # Lives next to config.toml so legacy installs (~/birdengine/) and
        # fresh ones (~/birdash/engine/) both find their lists at base_dir.
        # Hot-reloaded by file mtime so saving from the dashboard takes
        # effect on the next WAV without restarting the engine. Empty
        # include = no whitelist; exclude always drops.
        self._species_lists = {'include': set(), 'exclude': set()}
        self._species_lists_mtimes = None

        # ── Quality counters (Phase B) ────────────────────────────────────
        # Per-hour accumulator flushed by _quality_flush() into the
        # quality_events table. Definitions are spec'd in
        # docs/QUALITY_METRICS.md — never add a key here without an entry
        # there. UPSERT merges flushes into the same (date, hour) bucket,
        # so flushing more often than hourly is safe (and survives crash
        # better — at most we lose what's accumulated since the last
        # 5-min purge cycle).
        from collections import defaultdict
        self._quality_acc = defaultdict(int)
        self._quality_lock = threading.Lock()

        # ── Perch eBird range filter ──────────────────────────────────────
        # Perch has no MData equivalent for geographic filtering, so its
        # outputs include species that can't possibly be at this location
        # (Cornell trained on global data). When RANGE_FILTER_PERCH_EBIRD=1
        # in birdnet.conf, we drop Perch predictions whose sci_name is
        # absent from the eBird "recently observed near here" map that
        # birdash already maintains in config/ebird-frequency.json.
        self.perch_ebird_filter = (
            birdnet_settings.get("RANGE_FILTER_PERCH_EBIRD", "0") == "1"
        )
        self.perch_ebird_set = set()
        self._perch_ebird_path = None
        self._perch_ebird_mtime = 0
        if self.perch_ebird_filter:
            self._reload_perch_ebird()

        # ── YAMNet pre-filter (privacy + dog) ─────────────────────────────
        # When privacy or dog filter is enabled, run YAMNet on each WAV
        # BEFORE BirdNET / Perch inference. Voice → drop the file (and
        # optionally delete the audio for RGPD); barks → set a cooldown
        # window during which we skip detections (dogs trigger streams of
        # false positives across consecutive chunks).
        self.privacy_filter_enabled = (
            birdnet_settings.get("PRIVACY_FILTER_ENABLED", "0") == "1"
        )
        try:
            self.privacy_threshold = float(
                birdnet_settings.get("PRIVACY_FILTER_THRESHOLD", "0.5"))
        except ValueError:
            self.privacy_threshold = 0.5
        self.privacy_delete_audio = (
            birdnet_settings.get("PRIVACY_FILTER_DELETE_AUDIO", "1") == "1"
        )
        self.dog_filter_enabled = (
            birdnet_settings.get("DOG_FILTER_ENABLED", "0") == "1"
        )
        try:
            self.dog_threshold = float(
                birdnet_settings.get("DOG_FILTER_THRESHOLD", "0.5"))
        except ValueError:
            self.dog_threshold = 0.5
        try:
            self.dog_cooldown_sec = float(
                birdnet_settings.get("DOG_FILTER_COOLDOWN_SEC", "15"))
        except ValueError:
            self.dog_cooldown_sec = 15.0
        self._dog_silence_until = 0.0
        self._yamnet = None
        if self.privacy_filter_enabled or self.dog_filter_enabled:
            try:
                from yamnet_filter import YAMNetFilter, find_default_paths
                model, labels = find_default_paths(self.models_dir)
                if not os.path.exists(model):
                    log.warning("[yamnet] model not found at %s — pre-filter disabled", model)
                else:
                    self._yamnet = YAMNetFilter(model, labels)
                    log.info("[yamnet] loaded — privacy=%s (>%.2f, delete_audio=%s) dog=%s (>%.2f, cooldown=%.0fs)",
                             self.privacy_filter_enabled, self.privacy_threshold,
                             self.privacy_delete_audio,
                             self.dog_filter_enabled, self.dog_threshold,
                             self.dog_cooldown_sec)
            except Exception as e:
                log.warning("[yamnet] init failed: %s — pre-filter disabled", e)
                self._yamnet = None

    def _get_user_species_lists(self):
        """Return the user's include/exclude sci_name sets.

        Reads `include_species_list.txt` and `exclude_species_list.txt`
        from `self.base_dir` (next to config.toml). Hot-reloads via
        mtime — cheap because we only stat two files once per WAV (not
        per chunk). Empty `include` means no whitelist; `exclude`
        always drops.
        """
        inc_path = os.path.join(self.base_dir, "include_species_list.txt")
        exc_path = os.path.join(self.base_dir, "exclude_species_list.txt")
        try:
            cur_mtimes = (
                os.path.getmtime(inc_path) if os.path.exists(inc_path) else 0,
                os.path.getmtime(exc_path) if os.path.exists(exc_path) else 0,
            )
        except OSError:
            cur_mtimes = (0, 0)
        if cur_mtimes == self._species_lists_mtimes:
            return self._species_lists

        def _read(p):
            try:
                with open(p) as f:
                    return set(line.strip() for line in f if line.strip())
            except FileNotFoundError:
                return set()
            except OSError as e:
                log.warning("[species-lists] could not read %s: %s", p, e)
                return set()

        self._species_lists = {
            'include': _read(inc_path),
            'exclude': _read(exc_path),
        }
        self._species_lists_mtimes = cur_mtimes
        inc_n = len(self._species_lists['include'])
        exc_n = len(self._species_lists['exclude'])
        if inc_n or exc_n:
            log.info("[species-lists] loaded: include=%d, exclude=%d", inc_n, exc_n)
        return self._species_lists

    def _dual_confirm_active(self):
        """True only when DUAL_CONFIRM_ENABLED=1 AND BirdNET is primary AND
        Perch is secondary. Other topologies disable the feature silently
        (the boot warning was already logged in __init__).
        """
        if int(float(self.config["detection"].get("dual_confirm_enabled", 0))) != 1:
            return False
        if not self.secondary_model:
            return False
        if isinstance(self.primary_model, PerchModel):
            return False
        if not isinstance(self.secondary_model, PerchModel):
            return False
        return True

    def _source_from_path(self, file_path):
        """Derive the multi-source key from a recording path.

        incoming/foo.wav            → None (legacy single-source)
        incoming/garden/foo.wav      → 'garden'
        incoming/garden/sub/foo.wav  → 'garden' (only the top-level dir matters)

        Returns None when the file lives directly in the incoming root.
        """
        try:
            incoming_dir = self.config["audio"]["incoming_dir"]
            rel = os.path.relpath(file_path, incoming_dir)
            parts = rel.split(os.sep)
            return parts[0] if len(parts) > 1 else None
        except (KeyError, ValueError):
            return None

    def _analyze_with_model(self, model, file_path, file_date, week, tag,
                            raw_sig=None, raw_sr=None, source=None,
                            echo_threshold=None, primary_dets=None):
        """Run inference on a file with a given model. Returns list of detections.

        If raw_sig/raw_sr are provided, skip file read and resample from those.
        `source` is propagated into each detection's `Source` DB column.

        Dual-confirm parameters (both opt-in, only set by callers when
        _dual_confirm_active() is True):
          echo_threshold: when set on a BirdNET primary run, the inference
            filter drops to min(birdnet_confidence, echo_threshold) so the
            sub-confidence pool is available as cross-confirmation echoes
            for Perch. Detections in the echo pool are returned with
            `_echo_only=True` and MUST NOT be written to the DB by the
            caller (they exist only as in-flight echo material for the
            secondary worker).
          primary_dets: when set on a Perch secondary run, the primary
            model's full detection list (DB + echo pool) for this exact
            WAV. Perch candidates below perch_standalone_confidence are
            cross-checked against this list — same Sci_Name + temporal
            overlap + echo confidence — and dropped silently if no echo
            is found. Never reuse this across files: it MUST come from
            the queue item to guarantee per-file isolation.
        """
        lat = self.config["station"]["latitude"]
        lon = self.config["station"]["longitude"]
        sensitivity = self.config["detection"].get("sensitivity", 1.0)
        overlap = self.config["detection"].get("overlap", 0.5)
        basename = os.path.basename(file_path)

        if raw_sig is not None and raw_sr is not None:
            if raw_sr != model.sample_rate:
                import resampy
                sig = resampy.resample(raw_sig, raw_sr, model.sample_rate)
            else:
                sig = raw_sig
        else:
            sig = read_audio(file_path, model.sample_rate)
        chunks = split_signal(sig, model.sample_rate, overlap,
                              seconds=model.chunk_duration)
        if not chunks:
            return []

        # `week` (ISO) is what we store; the geographic model wants its own
        # 48-week calendar.
        species_list = model.get_species_list(lat, lon, birdnet_week(file_date))
        if not species_list and not isinstance(model, BirdNETv1Model):
            self._warn_no_geo_filter(model)
        # Refresh the per-Perch eBird presence set if the cache file on
        # disk was rewritten by birdash since we last read it (cheap mtime
        # check, no IO if unchanged).
        if self.perch_ebird_filter:
            self._reload_perch_ebird()
        # User inclusion / exclusion lists from the dashboard. Hot-reloaded
        # by file mtime — saving the lists in Settings → Species takes
        # effect on the next WAV without restarting the engine.
        user_lists = self._get_user_species_lists()
        candidates = []   # rows we intend to write
        echo_only = []    # in-memory echo material for Perch, never written

        # Model-specific thresholds
        is_perch = isinstance(model, PerchModel)
        if is_perch:
            min_conf = self.config["detection"].get("perch_confidence", 0.15)
            min_margin = self.config["detection"].get("perch_min_margin", 0.05)
        else:
            min_conf = self.config["detection"].get("birdnet_confidence",
                       self.config["detection"].get("confidence", 0.65))
            min_margin = 0  # BirdNET: sigmoid scores are independent, no margin needed

        # Dual-confirm: when this is a BirdNET primary run with echo_threshold
        # set, lower the inference filter so sub-confidence detections are
        # available as echoes for Perch. They'll be flagged _echo_only=True
        # and the caller must not write them to the DB.
        inference_min_conf = min_conf
        if echo_threshold is not None and not is_perch:
            inference_min_conf = min(min_conf, float(echo_threshold))
        # Dual-confirm thresholds for Perch secondary runs (only meaningful
        # when primary_dets is provided).
        dc_standalone = float(self.config["detection"].get("perch_standalone_confidence", 0.85))
        dc_echo_thresh = float(self.config["detection"].get("birdnet_echo_confidence", 0.15))

        pred_start = 0.0
        for chunk in chunks:
            predictions = model.predict(chunk)
            pred_end = pred_start + model.chunk_duration

            for rank, (sci_name, confidence) in enumerate(predictions[:10]):
                if confidence < inference_min_conf:
                    break
                # Perch: check margin between top-1 and top-2
                if is_perch and rank == 0 and min_margin > 0 and len(predictions) > 1:
                    top2_conf = predictions[1][1]
                    margin = confidence - top2_conf
                    if margin < min_margin:
                        break  # ambiguous detection, skip entire chunk
                if species_list and sci_name not in species_list:
                    continue
                # User exclude list — hard rejection regardless of model or
                # confidence. The user explicitly marked this species as
                # "don't detect", so we drop early before building the det
                # dict (saves work) and before any post-processing kicks off.
                if sci_name in user_lists['exclude']:
                    com_for_log = self.names.get(sci_name, sci_name)
                    log.info("  [%s] %s — %s (%.1f%%) DROPPED by exclude list",
                             tag, com_for_log, sci_name, confidence * 100)
                    self._quality_inc("species_excluded")
                    continue
                # User include list (whitelist mode) — when non-empty, only
                # listed species pass. Empty include list is a no-op (default
                # "detect everything").
                if user_lists['include'] and sci_name not in user_lists['include']:
                    com_for_log = self.names.get(sci_name, sci_name)
                    log.info("  [%s] %s — %s (%.1f%%) DROPPED — not in include list",
                             tag, com_for_log, sci_name, confidence * 100)
                    self._quality_inc("species_not_in_include")
                    continue
                # Perch eBird range filter — opt-in via RANGE_FILTER_PERCH_EBIRD.
                # Drops sci_names absent from the eBird "recently observed
                # near here" set, so Perch can't report tropical species
                # that BirdNET's MData filter would have caught.
                if is_perch and self.perch_ebird_filter and self.perch_ebird_set:
                    if sci_name not in self.perch_ebird_set:
                        continue

                det_time = file_date + datetime.timedelta(seconds=pred_start)
                com_name = self.names.get(sci_name, sci_name)

                com_name_safe = com_name.replace("'", "").replace(" ", "_")
                conf_pct = round(float(confidence) * 100)
                clip_name = f"{com_name_safe}-{conf_pct}-{basename.replace('.wav', '.mp3')}"

                # Echo-only flag: BirdNET detection below the user-visible
                # min_conf, kept in-memory only so Perch can use it for
                # cross-confirmation. Never written to the DB; never
                # surfaced to downstream post-processing.
                is_echo_only = (echo_threshold is not None
                                and not is_perch
                                and confidence < min_conf)

                det = {
                    "date": det_time.strftime("%Y-%m-%d"),
                    "time": det_time.strftime("%H:%M:%S"),
                    "sci_name": sci_name,
                    "com_name": com_name,
                    "confidence": round(float(confidence), 4),
                    "lat": lat,
                    "lon": lon,
                    "cutoff": min_conf,
                    "week": week,
                    "sens": sensitivity,
                    "overlap": overlap,
                    "file_name": clip_name,
                    "model": model.name,
                    "source": source,
                    "_start": pred_start,
                    "_stop": pred_end,
                }
                if is_echo_only:
                    det["_echo_only"] = True

                if is_echo_only:
                    echo_only.append(det)
                    continue

                # Dual-confirm: Perch candidates below standalone threshold
                # need a matching BirdNET echo on this same WAV. Checked
                # before the throttle, otherwise a rejected candidate would
                # arm the cooldown and hide the next genuine detection.
                if is_perch and primary_dets is not None:
                    outcome = self._dual_confirm_check(
                        det, primary_dets, dc_standalone, dc_echo_thresh)
                    if outcome == "rejected":
                        continue

                candidates.append(det)

            pred_start = pred_end - overlap

        # One row per song bout, then the per-species cooldown.
        events, absorbed = merge_consecutive(candidates, self._merge_gap())
        if absorbed:
            self._quality_inc("merged_windows", len(absorbed))
        written = []
        for det in events:
            det_epoch = (file_date
                         + datetime.timedelta(seconds=det["_start"])).timestamp()
            if self._should_throttle(det["com_name"], det["confidence"],
                                     now=det_epoch, model=model.name):
                log.debug("  [%s] %s — %s (%.1f%%) THROTTLED (cooldown)", tag,
                          det["com_name"], det["sci_name"], det["confidence"] * 100)
                absorbed.append(det)
                continue
            with self._db_lock:
                write_detection(self.db, det)
            written.append(det)
            log.info("  [%s] %s — %s (%.1f%%)", tag, det["com_name"],
                     det["sci_name"], det["confidence"] * 100)

        # Windows that were merged or throttled are not rows, but BirdNET did
        # hear the bird: keep them as echoes so Perch can still be confirmed.
        if echo_threshold is not None and not is_perch:
            for det in absorbed:
                det["_echo_only"] = True
            echo_only.extend(absorbed)

        # Store detections for post-processing by process_file (after file move)
        return written + echo_only

    def _merge_gap(self):
        """Max silence (s) inside one song bout. < 0 disables merging."""
        try:
            return float(self._read_birdnet_conf().get(
                "DETECTION_MERGE_GAP_SECONDS", DEFAULT_MERGE_GAP_S))
        except (TypeError, ValueError):
            return DEFAULT_MERGE_GAP_S

    def _warn_no_geo_filter(self, model):
        """Say it once per model: without a species list nothing is filtered."""
        warned = self.__dict__.setdefault("_geo_warned", set())
        if model.name in warned:
            return
        warned.add(model.name)
        log.warning("[range] %s: no geographic species list (MData model missing "
                    "or threshold too high) — every species worldwide is accepted",
                    model.name)

    def _dual_confirm_check(self, perch_det, primary_dets, standalone_thresh, echo_thresh):
        """Decide whether a Perch detection passes dual-confirm.

        Returns 'standalone' (Perch confidence ≥ standalone threshold —
        accepted on its own), 'confirmed' (BirdNET echoed the same species
        on an overlapping chunk above the echo threshold), or 'rejected'
        (no echo found, dropped silently).

        Increments quality counters and emits a diagnostic log line for
        every outcome so the user can audit dual-confirm behavior after
        the fact.
        """
        conf = perch_det["confidence"]
        sci = perch_det["sci_name"]
        com = perch_det["com_name"]
        p_start = perch_det["_start"]
        p_stop = perch_det["_stop"]

        if conf >= standalone_thresh:
            log.info("  [perch] %s — %s (%.2f) ACCEPTED standalone (≥ %.2f)",
                     com, sci, conf, standalone_thresh)
            self._quality_inc("perch_standalone_accept")
            return "standalone"

        # Search primary detections for an echo — same scientific name,
        # temporal overlap with this Perch chunk, BirdNET confidence
        # above the (independent) echo threshold. Pick the strongest
        # match for the diagnostic log; any qualifying echo confirms.
        best_echo = None
        for pd in primary_dets:
            if pd["sci_name"] != sci:
                continue
            if pd["confidence"] < echo_thresh:
                continue
            # Half-open interval overlap: [a, b) ∩ [c, d) ≠ ∅ iff a < d AND c < b
            if p_start >= pd["_stop"] or pd["_start"] >= p_stop:
                continue
            if best_echo is None or pd["confidence"] > best_echo["confidence"]:
                best_echo = pd

        if best_echo is not None:
            overlap_s = min(p_stop, best_echo["_stop"]) - max(p_start, best_echo["_start"])
            log.info("  [perch] %s — %s (%.2f) CONFIRMED by BirdNET (echo %.2f, overlap %.1fs)",
                     com, sci, conf, best_echo["confidence"], overlap_s)
            self._quality_inc("perch_confirmed_by_birdnet")
            return "confirmed"

        # Diagnose the failure mode so the user can tune thresholds.
        same_sp = [pd for pd in primary_dets if pd["sci_name"] == sci]
        if not same_sp:
            reason = "no BirdNET candidate for this species"
        else:
            best_conf = max(pd["confidence"] for pd in same_sp)
            if best_conf < echo_thresh:
                reason = f"BirdNET top {best_conf:.2f} < echo {echo_thresh:.2f}"
            else:
                reason = "no temporal overlap"
        log.info("  [perch] %s — %s (%.2f) REJECTED no_echo (%s)",
                 com, sci, conf, reason)
        self._quality_inc("perch_rejected_no_echo")
        return "rejected"

    def _secondary_worker(self):
        """Background thread that processes files with the secondary model."""
        while True:
            item = self._secondary_queue.get()
            if item is None:
                break
            # Queue item shapes (oldest → newest), all tolerated during a
            # rolling restart:
            #   5 elements: pre-multi-source (no source key)
            #   6 elements: + source key
            #   7 elements: + primary_dets for dual-confirm cross-check
            primary_dets = None
            if len(item) == 5:
                file_path, file_date, week, raw_sig, raw_sr = item
                source = None
            elif len(item) == 6:
                file_path, file_date, week, raw_sig, raw_sr, source = item
            else:
                file_path, file_date, week, raw_sig, raw_sr, source, primary_dets = item
            basename = os.path.basename(file_path)
            # Only honor primary_dets when dual-confirm is active for this
            # boot — protects against stale config or topology mismatch.
            if not self._dual_confirm_active():
                primary_dets = None
            try:
                t0 = time.time()
                dets = self._analyze_with_model(
                    self.secondary_model, file_path, file_date, week,
                    self.secondary_model.name,
                    raw_sig=raw_sig, raw_sr=raw_sr, source=source,
                    primary_dets=primary_dets)
                elapsed = time.time() - t0
                log.info("[%s] %s: %d detections in %.1fs",
                         self.secondary_model.name, basename,
                         len(dets), elapsed)
                # Post-processing for secondary model
                if dets:
                    def _sec_post(detections, fpath, cfg):
                        try:
                            for d in detections:
                                clip_name = extract_clip(fpath, d, cfg)
                                if clip_name:
                                    mp3 = os.path.join(
                                        os.path.expanduser("~"), "BirdSongs", "Extracted", "By_Date",
                                        d["date"], d["com_name"].replace("'", "").replace(" ", "_"),
                                        clip_name)
                                    if compute_and_write_bbox(mp3, d["sci_name"], clip_name):
                                        enqueue_for_check(clip_name, d["confidence"])
                            upload_to_birdweather(fpath, detections, cfg)
                        except Exception as e:
                            log.warning("[%s] Post-processing error: %s",
                                        self.secondary_model.name, e)
                    t = threading.Thread(target=_sec_post,
                                         args=(dets, file_path, self.config),
                                         daemon=True)
                    t.start()
                    # Track so the shutdown handler waits for this too —
                    # otherwise the Perch MP3 clips are never extracted and
                    # every detection in the DB for this file becomes an
                    # "Erreur de décodage audio" on the dashboard.
                    with self._post_lock:
                        self._post_threads[:] = [pt for pt in self._post_threads if pt.is_alive()]
                        self._post_threads.append(t)
            except Exception as e:
                log.exception("[%s] Error on %s: %s",
                              self.secondary_model.name, basename, e)
            self._secondary_queue.task_done()

    def _move_to_dropped(self, file_path, source):
        # Without this move, a service restart re-scans the WAV, the filter
        # fires again, and the file accumulates in incoming/ forever — the
        # in-memory processed_files set is wiped on every restart.
        try:
            if not os.path.exists(file_path):
                return
            processed_dir = self.config["audio"]["processed_dir"]
            base = os.path.join(processed_dir, source) if source else processed_dir
            target_dir = os.path.join(base, "dropped")
            os.makedirs(target_dir, exist_ok=True)
            shutil.move(file_path, os.path.join(target_dir, os.path.basename(file_path)))
        except Exception as e:
            log.warning("Could not move %s out of incoming: %s",
                        os.path.basename(file_path), e)

    def process_file(self, file_path):
        """Analyze a single WAV file with primary model, queue for secondary.

        Multi-source: the source key is derived from the recording's path
        relative to the incoming root (`incoming/garden/foo.wav` →
        `'garden'`). Files directly in `incoming/` are treated as legacy
        single-source (Source = NULL).
        """
        source = self._source_from_path(file_path)
        try:
            basename = os.path.basename(file_path)
            if basename in self.processed_files:
                return
            if not os.path.exists(file_path):
                return
            # Defensive sanity check — the watcher's "process previous on
            # rotation" logic and the startup mtime defer mean the file
            # should always be complete here, but if rsync (multi-Pi setup)
            # is still writing we wait a moment more.
            try:
                size = os.path.getsize(file_path)
                if size == 0:
                    time.sleep(0.5)
                    if os.path.getsize(file_path) == 0:
                        # Capture died before writing. Left in place it would
                        # be retried every 5 min and counted as backlog.
                        if time.time() - os.path.getmtime(file_path) > 120:
                            log.warning("Empty recording set aside: %s", basename)
                            self._move_to_dropped(file_path, source)
                        return
            except OSError:
                return
            log.info("Analyzing: %s", basename)
            start_time = time.time()

            # Parse date/time from filename
            name = os.path.splitext(basename)[0]
            date_match = re.search(r"(\d{4}-\d{2}-\d{2})", name)
            time_match = re.search(r"(\d{2}:\d{2}:\d{2})$", name)
            if not date_match or not time_match:
                log.warning("Cannot parse filename: %s", basename)
                return

            file_date = datetime.datetime.strptime(
                f"{date_match.group(1)}T{time_match.group(1)}", "%Y-%m-%dT%H:%M:%S"
            )
            week = file_date.isocalendar()[1]  # stored as-is; see birdnet_week()

            # Read raw audio once (shared between models)
            raw_sig, raw_sr = sf.read(file_path, dtype="float32", always_2d=False)
            if raw_sig.ndim > 1:
                raw_sig = raw_sig.mean(axis=1)

            # Sound-level snapshot (dBFS, uncalibrated) — pre-gain/pre-filter
            try:
                leq_db, peak_db = compute_sound_level(raw_sig)
                duration = len(raw_sig) / float(raw_sr) if raw_sr else 0.0
                record_sound_level(leq_db, peak_db, duration, basename)
            except Exception as e:
                log.debug("[sound-level] compute failed: %s", e)

            # ── YAMNet pre-filter (privacy + dog) ─────────────────────
            # Runs BEFORE adaptive gain so we classify the original audio
            # the user actually recorded — gain shouldn't change YAMNet's
            # mind, but we don't want to risk it amplifying speech to the
            # detection threshold either.
            if self._yamnet is not None:
                try:
                    voice, dog, top_label, top_score = self._yamnet.analyze(raw_sig, raw_sr)
                    if (self.privacy_filter_enabled
                            and voice >= self.privacy_threshold):
                        log.info("[privacy] DROP %s — voice=%.2f (top=%s %.2f)",
                                 basename, voice, top_label, top_score)
                        if self.privacy_delete_audio:
                            try:
                                os.unlink(file_path)
                                log.info("[privacy] deleted %s (RGPD)", basename)
                            except OSError as e:
                                log.warning("[privacy] could not delete %s: %s", basename, e)
                        else:
                            self._move_to_dropped(file_path, source)
                        self._quality_inc("privacy_dropped")
                        self.processed_files.add(basename)
                        return
                    if (self.dog_filter_enabled
                            and dog >= self.dog_threshold):
                        self._dog_silence_until = time.time() + self.dog_cooldown_sec
                        log.info("[dog] DROP %s — bark=%.2f (top=%s %.2f) cooldown %.0fs",
                                 basename, dog, top_label, top_score,
                                 self.dog_cooldown_sec)
                        self._move_to_dropped(file_path, source)
                        self._quality_inc("dog_dropped")
                        self.processed_files.add(basename)
                        return
                except Exception as e:
                    log.warning("[yamnet] analyze failed on %s: %s — proceeding without filter", basename, e)

            # If we're inside a dog-bark cooldown from a previous file,
            # skip detection entirely (dogs bark in bursts that span
            # multiple recording windows).
            if self._yamnet is not None and time.time() < self._dog_silence_until:
                remaining = self._dog_silence_until - time.time()
                log.info("[dog] cooldown active — skip %s (%.0fs remaining)",
                         basename, remaining)
                self._move_to_dropped(file_path, source)
                self._quality_inc("dog_cooldown_skipped")
                self.processed_files.add(basename)
                return

            # Apply adaptive gain if enabled (Phase 2)
            raw_sig, gain_applied = apply_adaptive_gain(raw_sig)
            if gain_applied != 0:
                log.info("Adaptive gain applied: %+.1f dB", gain_applied)

            # Apply audio filters (highpass, lowpass, denoise, RMS normalize)
            audio_conf = load_audio_config()
            raw_sig = apply_filters(raw_sig, raw_sr, audio_conf)

            # Primary model (fast, synchronous). When dual-confirm is active
            # we lower the inference filter to the echo threshold so Perch
            # has a pool of sub-confidence BirdNET candidates to cross-check
            # against — those will be flagged _echo_only and never reach the
            # DB.
            echo_threshold = None
            if self._dual_confirm_active():
                echo_threshold = float(self.config["detection"].get(
                    "birdnet_echo_confidence", 0.15))
            all_dets = self._analyze_with_model(
                self.primary_model, file_path, file_date, week,
                self.primary_model.name,
                raw_sig=raw_sig, raw_sr=raw_sr, source=source,
                echo_threshold=echo_threshold)
            # Split: db_dets are the user-visible detections that already
            # went through write_detection; echo_pool stays in-memory only
            # and travels with the WAV through the queue.
            detections = [d for d in all_dets if not d.get("_echo_only")]
            echo_pool = [d for d in all_dets if d.get("_echo_only")]

            elapsed = time.time() - start_time
            self.files_processed += 1
            self.detections_total += len(detections)
            log.info("[%s] Done: %d detections in %.1fs [total: %d files, %d det]%s%s",
                     self.primary_model.name, len(detections), elapsed,
                     self.files_processed, self.detections_total,
                     f" [source: {source}]" if source else "",
                     f" [echo pool: {len(echo_pool)}]" if echo_pool else "")

            self.processed_files.add(basename)

            # Move to processed/<source>/ to keep multi-source captures
            # cleanly separated and avoid basename collisions when two
            # sources happen to rotate at the same second.
            processed_dir = self.config["audio"]["processed_dir"]
            target_dir = os.path.join(processed_dir, source) if source else processed_dir
            os.makedirs(target_dir, exist_ok=True)
            dest = os.path.join(target_dir, basename)
            shutil.move(file_path, dest)

            # Post-processing in background thread (uses dest path, after file move)
            if detections:
                def _post_process(dets, fpath, cfg):
                    try:
                        for d in dets:
                            clip_name = extract_clip(fpath, d, cfg)
                            if clip_name:
                                mp3 = os.path.join(
                                    os.path.expanduser("~"), "BirdSongs", "Extracted", "By_Date",
                                    d["date"], d["com_name"].replace("'", "").replace(" ", "_"),
                                    clip_name)
                                if compute_and_write_bbox(mp3, d["sci_name"], clip_name):
                                    enqueue_for_check(clip_name, d["confidence"])
                        upload_to_birdweather(fpath, dets, cfg)
                    except Exception as e:
                        log.warning("Post-processing error: %s", e)

                t = threading.Thread(target=_post_process,
                                     args=(detections, dest, self.config),
                                     daemon=True)
                t.start()
                with self._post_lock:
                    self._post_threads[:] = [pt for pt in self._post_threads if pt.is_alive()]
                    self._post_threads.append(t)

            # Queue for secondary model with raw audio (avoids re-reading file).
            # The primary's full detection list (DB + echo pool) travels with
            # the WAV so dual-confirm has per-file isolation — never reuse
            # this across files.
            if self.secondary_model and self._secondary_queue is not None:
                primary_full = detections + echo_pool if echo_pool else detections
                self._secondary_queue.put((dest, file_date, week, raw_sig, raw_sr, source, primary_full))

            # Quality counter — fires only on a fully-processed file (after
            # primary inference + move + post-processing kick-off). Files
            # rejected upstream by privacy/dog/cooldown are not counted here.
            self._quality_inc("files_processed")

        except Exception as e:
            log.exception("Error processing %s: %s", file_path, e)

    def _quality_inc(self, key, n=1):
        """Increment a quality counter. Thread-safe; the helper acquires
        the lock briefly so the secondary worker + main thread can both
        emit without losing increments."""
        with self._quality_lock:
            self._quality_acc[key] += n

    def _quality_flush(self):
        """Drain the in-memory accumulator into the quality_events table.

        Called from the 5-min periodic loop in run() AND on shutdown.
        Per-hour bucket: UPSERT adds to the existing row, so multiple
        flushes in the same hour just sum up. Hour transitions handled
        by the date/hour computed at flush time (the accumulator itself
        is not hour-aware — we trust that flushes happen often enough
        that the bulk of counts land in the correct hour bucket).
        """
        with self._quality_lock:
            if not self._quality_acc:
                return
            snap = dict(self._quality_acc)
            self._quality_acc.clear()
        dt = datetime.datetime.now()
        date = dt.strftime("%Y-%m-%d")
        hour = dt.hour
        try:
            with self._db_lock:
                upsert_quality_events(self.db, date, hour, snap)
            log.debug("[quality] flushed %s @ %s h%d", snap, date, hour)
        except Exception as e:
            log.warning("[quality] flush failed: %s — restoring counters", e)
            with self._quality_lock:
                for k, v in snap.items():
                    self._quality_acc[k] += v

    def _wal_checkpoint(self):
        """Force a TRUNCATE checkpoint on birds.db so the WAL file stays bounded.

        journal_size_limit only kicks in when a checkpoint actually
        completes — and long-lived readers (birdash, stability worker)
        can prevent autocheckpoints from finalising for hours. We force
        one every ~15 min from the engine (the only writer) to make sure
        the cap takes effect. Returns busy=1 if readers were holding the
        WAL during the call; that's logged so a stuck WAL is visible in
        the journal.
        """
        try:
            with self._db_lock:
                row = self.db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
            if row:
                busy, log_frames, ckpt = row
                if busy:
                    log.warning("[wal] checkpoint busy: %d frames in WAL, %d checkpointed", log_frames, ckpt)
                else:
                    log.info("[wal] checkpoint OK: %d frames, %d checkpointed", log_frames, ckpt)
        except Exception as e:
            log.warning("[wal] checkpoint failed: %s", e)

    def _db_optimize(self):
        """Run PRAGMA optimize so the query planner has fresh stats.

        On 2026-05-10 we found that the planner was scanning idx_sci_name
        (full table) for `WHERE Date >= ? GROUP BY/DISTINCT Sci_Name`
        instead of using idx_date_sci — multi-second on 345k rows. Stale
        sqlite_stat1 was a contributing factor (last ANALYZE was at 727k
        rows; current is 345k after purges).

        PRAGMA optimize is cheap by design: it only re-analyzes indexes
        whose stats have drifted enough to matter, and it short-circuits
        when there's nothing to do. Safe to call hourly.
        """
        try:
            with self._db_lock:
                self.db.execute("PRAGMA optimize")
            log.debug("[db] optimize OK")
        except Exception as e:
            log.warning("[db] optimize failed: %s", e)

    def _clear_orphan_filenames(self):
        """Clear File_Name on detection rows whose audio file is gone from disk.

        BirdNET-Pi prunes audio clips for disk space, but the corresponding
        detection rows persist forever — measured ~30 % orphan rate on
        recent data (2026-05-10). The recordings.html "best" view groups
        by Com_Name + MAX(Confidence) and was surfacing these orphans as
        the top pick for a species, leading to an empty spectro modal.

        We clear File_Name (not the row) so:
          - count / confidence statistics stay correct
          - File_Name != '' filter at query time excludes the row
          - the row drops out of "best" / recent-recordings views
        Pairs with a lazy POST /api/recordings/clear-orphan that birdash
        fires when the modal hits 404 — both routes converge on the same
        cleanup; this batch one catches rows nobody clicks on.

        Skips today's local date to avoid racing with active extraction.
        """
        songs_root = os.path.join(os.path.expanduser("~"), "BirdSongs",
                                  "Extracted", "By_Date")
        if not os.path.isdir(songs_root):
            return
        today = datetime.date.today().strftime("%Y-%m-%d")

        # Union of dates with files on disk and dates with rows in DB —
        # catches dates where the directory was wholly purged.
        try:
            disk_dates = {d for d in os.listdir(songs_root)
                          if os.path.isdir(os.path.join(songs_root, d)) and d < today}
        except OSError as e:
            log.warning("[orphan-clear] cannot read %s: %s", songs_root, e)
            return
        try:
            with self._db_lock:
                db_dates = {r[0] for r in self.db.execute(
                    "SELECT DISTINCT Date FROM detections "
                    "WHERE File_Name != '' AND Date < ?", (today,)).fetchall()}
        except Exception as e:
            log.warning("[orphan-clear] DB date scan failed: %s", e)
            return

        cleared_total = 0
        dates_with_orphans = 0
        for date in sorted(disk_dates | db_dates):
            if self.shutdown:
                return
            # Build the on-disk filename set for this date (across species).
            present = set()
            date_path = os.path.join(songs_root, date)
            if os.path.isdir(date_path):
                try:
                    for sp_dir in os.listdir(date_path):
                        sp_path = os.path.join(date_path, sp_dir)
                        if not os.path.isdir(sp_path):
                            continue
                        try:
                            for f in os.listdir(sp_path):
                                if f.endswith(".mp3"):
                                    present.add(f)
                        except OSError:
                            pass
                except OSError:
                    pass

            try:
                with self._db_lock:
                    rows = self.db.execute(
                        "SELECT File_Name FROM detections "
                        "WHERE Date = ? AND File_Name != ''", (date,)).fetchall()
            except Exception as e:
                log.warning("[orphan-clear] DB query failed for %s: %s", date, e)
                continue

            orphan_names = list({r[0] for r in rows if r[0] not in present})
            if not orphan_names:
                continue

            # Batch the UPDATE so we don't hold the write lock too long
            # under dawn-chorus contention (cleared at startup is fine,
            # but the daily run can hit a busy DB).
            BATCH = 500
            for i in range(0, len(orphan_names), BATCH):
                if self.shutdown:
                    return
                chunk = orphan_names[i:i + BATCH]
                placeholders = ",".join("?" for _ in chunk)
                try:
                    with self._db_lock:
                        cur = self.db.execute(
                            f"UPDATE detections SET File_Name = '' "
                            f"WHERE File_Name IN ({placeholders})", chunk)
                        self.db.commit()
                        cleared_total += cur.rowcount
                except Exception as e:
                    log.warning("[orphan-clear] UPDATE failed on %s: %s", date, e)
                    break
            dates_with_orphans += 1

        if cleared_total:
            log.info("[orphan-clear] cleared %d orphan File_Name ref(s) "
                     "across %d date(s)", cleared_total, dates_with_orphans)
        else:
            log.debug("[orphan-clear] no orphans found")

    def _reload_perch_ebird(self):
        """Load (or reload if stale) the eBird presence map used to filter
        Perch detections. Map lives at ~/birdash/config/ebird-frequency.json
        — refreshed daily by birdash from the eBird API.
        """
        candidates = [
            os.path.expanduser("~/birdash/config/ebird-frequency.json"),
            os.path.join(os.path.dirname(__file__), "..", "config",
                         "ebird-frequency.json"),
        ]
        path_used = next((p for p in candidates if os.path.exists(p)), None)
        if not path_used:
            log.warning("[range-perch] ebird-frequency.json not found — "
                        "Perch range filter disabled until birdash refreshes it")
            self.perch_ebird_set = set()
            return
        try:
            mtime = os.path.getmtime(path_used)
            if (path_used == self._perch_ebird_path
                    and mtime == self._perch_ebird_mtime):
                return
            with open(path_used) as f:
                data = json.load(f)
            # File is { sciName: 1, _ts: <epoch> }. Skip the _ts marker.
            # eBird and BirdNET name some common species differently (Nannus /
            # Troglodytes troglodytes): accept both spellings.
            self.perch_ebird_set = expand_with_synonyms(
                (k for k in data if not k.startswith("_")),
                load_taxonomy_synonyms())
            self._perch_ebird_path = path_used
            self._perch_ebird_mtime = mtime
            log.info("[range-perch] eBird filter: %d species loaded from %s",
                     len(self.perch_ebird_set), path_used)
        except Exception as e:
            log.warning("[range-perch] failed to load %s: %s", path_used, e)
            self.perch_ebird_set = set()

    def _should_throttle(self, com_name, confidence, now=None, model=None):
        """Return True if this detection should be dropped by the noisy-species
        throttle. Reads fresh config from birdnet.conf on each call — cheap
        (it's already cached in-process) and lets the user toggle the feature
        without restarting the engine.

        Logic:
          1. Feature off (NOISY_THROTTLE_ENABLED != 1) → never throttle.
          2. Confidence ≥ THROTTLE_BYPASS_CONFIDENCE → always keep (clear call).
          3. Same species inserted within THROTTLE_COOLDOWN_SECONDS → drop.
          4. Otherwise → keep, update last-seen timestamp.

        `now` is the time of the recording, not of the processing: catching
        up on a backlog must not compress hours of song into one cooldown.
        """
        conf = self._read_birdnet_conf()
        if str(conf.get("NOISY_THROTTLE_ENABLED", "0")) != "1":
            return False
        try:
            bypass = float(conf.get("THROTTLE_BYPASS_CONFIDENCE",
                                    DEFAULT_THROTTLE_BYPASS))
        except ValueError:
            bypass = DEFAULT_THROTTLE_BYPASS
        if confidence >= bypass:
            return False
        try:
            cooldown = int(conf.get("THROTTLE_COOLDOWN_SECONDS",
                                    DEFAULT_THROTTLE_COOLDOWN_S))
        except ValueError:
            cooldown = DEFAULT_THROTTLE_COOLDOWN_S
        if cooldown <= 0:
            return False
        if now is None:
            now = time.time()
        key = (model, com_name)
        last = self._throttle_last.get(key)
        if last is not None and abs(now - last) < cooldown:
            self._throttle_dropped += 1
            self._quality_inc("throttle_dropped")
            return True
        self._throttle_last[key] = now
        return False

    def _read_birdnet_conf(self):
        """Parse birdnet.conf and return a dict of key=value pairs."""
        birdnet_conf = "/etc/birdnet/birdnet.conf"
        if not os.path.exists(birdnet_conf):
            return {}
        result = {}
        with open(birdnet_conf) as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, val = line.split("=", 1)
                    result[key] = val.strip('"')
        return result

    @staticmethod
    def _overlay_birdnet_conf(det, conf):
        """Apply birdnet.conf threshold overrides on top of the config.toml [detection] dict.

        Keys mapped (conf is authoritative when present):
          BIRDNET_CONFIDENCE → birdnet_confidence
          PERCH_CONFIDENCE   → perch_confidence
          PERCH_MIN_MARGIN   → perch_min_margin
          SENSITIVITY        → sensitivity
          OVERLAP            → overlap
          SF_THRESH          → sf_thresh
        """
        mapping = {
            "BIRDNET_CONFIDENCE":          "birdnet_confidence",
            "PERCH_CONFIDENCE":            "perch_confidence",
            "PERCH_MIN_MARGIN":            "perch_min_margin",
            "SENSITIVITY":                 "sensitivity",
            "OVERLAP":                     "overlap",
            "SF_THRESH":                   "sf_thresh",
            # Dual-model cross-confirmation — only honored when
            # BirdNET is primary and Perch is secondary (see
            # _dual_confirm_active). Cast: confidence floats, enabled int.
            "DUAL_CONFIRM_ENABLED":        "dual_confirm_enabled",
            "PERCH_STANDALONE_CONFIDENCE": "perch_standalone_confidence",
            "BIRDNET_ECHO_CONFIDENCE":     "birdnet_echo_confidence",
        }
        for conf_key, det_key in mapping.items():
            if conf_key in conf:
                try:
                    det[det_key] = float(conf[conf_key])
                except (ValueError, TypeError):
                    pass

    def _overlay_station(self, conf):
        """Take the position and BirdWeather ID from birdnet.conf.

        The installer and the Settings page write them there. config.toml
        only holds the template values (0.0/0.0), which used to point the
        geographic filter at the Gulf of Guinea on fresh installs.
        """
        station = self.config.setdefault("station", {})
        try:
            lat, lon = float(conf["LATITUDE"]), float(conf["LONGITUDE"])
        except (KeyError, TypeError, ValueError):
            lat = lon = None
        if lat is not None and not (lat == 0 and lon == 0):
            if (station.get("latitude"), station.get("longitude")) != (lat, lon):
                log.info("Station position updated from birdnet.conf")
            station["latitude"], station["longitude"] = lat, lon
        # Uploading takes the station's token. The dashboard field often holds
        # the public number instead (it also builds the link to the station
        # page), so a token already set in config.toml always wins.
        bw = self.config.setdefault("birdweather", {})
        if bw.get("station_id") and not getattr(self, "_bw_from_conf", False):
            return
        bw_id = (conf.get("BIRDWEATHER_ID") or "").strip()
        if bw_id.isdigit():
            if not getattr(self, "_bw_number_warned", False):
                self._bw_number_warned = True
                log.warning("BirdWeather: %s is a station number; uploading "
                            "needs the station token", bw_id)
            bw_id = ""
        bw["station_id"], bw["enabled"] = bw_id, bool(bw_id)
        self._bw_from_conf = bool(bw_id)

    def _check_model_change(self):
        """Hot-reload birdnet.conf each loop: threshold overlays, model swaps,
        and model rebuilds when sensitivity / sf_thresh change.

        Without the rebuild, sensitivity edits in birdnet.conf would mutate
        the in-memory dict (and the DB-stored Sens column) but the running
        model object stays at its boot value — producing detections whose
        recorded Sens contradicts the inference setting.
        """
        try:
            conf = self._read_birdnet_conf()
            det = self.config["detection"]
            self._overlay_birdnet_conf(det, conf)
            self._overlay_station(conf)

            # Hot-reload species-name language if DATABASE_LANG changed
            new_lang = (conf.get("DATABASE_LANG") or "")[:2]
            if new_lang and new_lang != getattr(self, "_current_lang", None):
                try:
                    self.names = load_language(new_lang, self.models_dir)
                    self._current_lang = new_lang
                    log.info("Species-name language reloaded: %s", new_lang)
                except FileNotFoundError:
                    log.warning("Language '%s' not available", new_lang)

            sens = det.get("sensitivity", 1.0)
            sf_val = det.get("sf_thresh", 0.03)
            mdv = det.get("mdata_version", 2)

            # Primary: rebuild if name OR sens OR sf_thresh changed since last load
            new_primary = conf.get("MODEL", self._primary_params[0])
            new_primary_params = (new_primary, sens, sf_val, mdv)
            if new_primary_params != self._primary_params:
                log.info("Primary model params change: %s -> %s",
                         self._primary_params, new_primary_params)
                self.primary_model = get_model(new_primary, self.models_dir, sens, sf_val, mdv)
                self._primary_params = new_primary_params
                log.info("Primary model reloaded: %s (sr=%d, chunk=%ds, sens=%.2f, sf=%.3f)",
                         new_primary, self.primary_model.sample_rate,
                         self.primary_model.chunk_duration, sens, sf_val)

            # Check dual-model toggle + secondary model
            dual_enabled = conf.get("DUAL_MODEL_ENABLED", "1") == "1"
            new_secondary = conf.get("SECONDARY_MODEL", "")

            if dual_enabled and new_secondary:
                new_secondary_params = (new_secondary, sens, sf_val, mdv)
                if new_secondary_params != self._secondary_params:
                    log.info("Secondary model params change: %s -> %s",
                             self._secondary_params, new_secondary_params)
                    # Drain queue before swapping model
                    if self._secondary_queue:
                        self._secondary_queue.join()
                    self.secondary_model = get_model(new_secondary, self.models_dir, sens, sf_val, mdv)
                    self._secondary_params = new_secondary_params
                    if not self._secondary_queue:
                        from queue import Queue
                        self._secondary_queue = Queue()
                        self._secondary_thread = threading.Thread(
                            target=self._secondary_worker, daemon=True)
                        self._secondary_thread.start()
                    log.info("Secondary model reloaded: %s (sr=%d, chunk=%ds, sens=%.2f, sf=%.3f)",
                             new_secondary, self.secondary_model.sample_rate,
                             self.secondary_model.chunk_duration, sens, sf_val)
            elif not dual_enabled and self.secondary_model:
                log.info("Dual-model disabled, stopping secondary model")
                self.secondary_model = None
                self._secondary_params = None

        except Exception as e:
            log.warning("Error checking model change: %s", e)

    def _purge_processed(self, max_age_seconds=7200):
        """Delete processed WAV files older than max_age_seconds. Also trim processed_files set.

        Walks processed_dir recursively so per-source subdirs (processed/garden/,
        processed/feeder/) are purged the same as flat legacy layout.
        """
        # Trim the in-memory set to prevent unbounded growth
        if len(self.processed_files) > 5000:
            self.processed_files.clear()
            log.info("Cleared processed_files set (was > 5000)")
        processed_dir = self.config["audio"]["processed_dir"]
        if not os.path.isdir(processed_dir):
            return
        now = time.time()
        count = 0
        for root, _dirs, files in os.walk(processed_dir):
            for fname in files:
                if not fname.endswith(".wav"):
                    continue
                fpath = os.path.join(root, fname)
                try:
                    if now - os.path.getmtime(fpath) > max_age_seconds:
                        os.remove(fpath)
                        count += 1
                except OSError:
                    pass
        if count:
            log.info("Purged %d old processed WAV files", count)

    def _pickup_orphans(self):
        """Re-scan incoming/ for WAVs the watcher missed.

        Why this exists: the watchdog Observer only sees on_created events
        fired AFTER it started, and processes one file per event (the
        previous _pending). Files that landed in incoming/ during the
        startup scan window — or any time the watcher missed an event —
        are otherwise stuck there forever.

        Called from the main loop every ~5 min as a defense in depth.
        Cheap (one os.walk) and safe (filters by mtime so in-flight
        arecord writes are left alone).
        """
        incoming_dir = self.config["audio"]["incoming_dir"]
        handler = getattr(self, "_handler", None)
        pending_path = handler._pending if handler else None
        orphans = _find_orphans(incoming_dir, pending_path)
        if not orphans:
            return
        log.info("Picking up %d orphan WAV(s) the watcher missed", len(orphans))
        for path in orphans:
            if self.shutdown:
                return
            try:
                self.process_file(path)
            except Exception as e:
                log.warning("[orphan] failed on %s: %s", os.path.basename(path), e)

    def _sweep_empty_clips(self):
        """Remove 0-byte MP3/PNG files in BirdSongs/Extracted — leftovers
        from ffmpeg crashes (OOM, SD-card I/O contention). Without this
        sweep, the dashboard keeps showing "Erreur de décodage audio" for
        detections that will never have a usable clip.
        """
        root = os.path.join(os.path.expanduser("~"), "BirdSongs", "Extracted", "By_Date")
        if not os.path.isdir(root):
            return
        removed = 0
        for date_dir in os.listdir(root):
            date_path = os.path.join(root, date_dir)
            if not os.path.isdir(date_path):
                continue
            for sp_dir in os.listdir(date_path):
                sp_path = os.path.join(date_path, sp_dir)
                if not os.path.isdir(sp_path):
                    continue
                for f in os.listdir(sp_path):
                    if not (f.endswith(".mp3") or f.endswith(".png")):
                        continue
                    fp = os.path.join(sp_path, f)
                    try:
                        if os.path.getsize(fp) == 0:
                            os.unlink(fp)
                            removed += 1
                    except OSError:
                        pass
        if removed:
            log.info("Swept %d empty clip files (ffmpeg leftovers)", removed)

    def _has_location(self):
        st = self.config.get("station", {})
        try:
            return not (float(st.get("latitude", 0)) == 0
                        and float(st.get("longitude", 0)) == 0)
        except (TypeError, ValueError):
            return False

    def wait_for_location(self, poll_s=30):
        """Hold analysis until the station has a position.

        At 0/0 the geographic filter would accept African species and reject
        local ones. We wait instead of exiting so that saving the position in
        the dashboard is enough to start. Recordings older than 2 h are
        discarded meanwhile, so a forgotten setup cannot fill the SD card.
        Returns False when asked to shut down.
        """
        announced = False
        while not self._has_location():
            if not announced:
                log.error("Station position is not set (0/0) — analysis on hold. "
                          "Set it in Settings -> Station.")
                announced = True
            if self._shutdown_event.wait(timeout=poll_s):
                return False
            self._overlay_station(self._read_birdnet_conf())
            for path in _find_orphans(self.config["audio"]["incoming_dir"],
                                      None, max_age_seconds=7200):
                try:
                    os.remove(path)
                except OSError:
                    pass
        return not self.shutdown

    def run(self):
        """Main loop: rsync + watch for new files."""
        incoming_dir = self.config["audio"]["incoming_dir"]
        os.makedirs(incoming_dir, exist_ok=True)

        # One-shot startup cleanup of any 0-byte MP3/PNG files left behind
        # by previous ffmpeg crashes — these are otherwise sticky errors
        # in the dashboard.
        try:
            self._sweep_empty_clips()
        except Exception as e:
            log.debug("[startup-sweep] %s", e)

        # Build the watcher first so we can seed its "pending" with an
        # in-progress file if the engine restarted mid-recording.
        # Saved on self so _pickup_orphans() can read its current _pending.
        handler = WavHandler(self.process_file)
        self._handler = handler

        # Start secondary model worker thread
        if self.secondary_model:
            self._secondary_thread = threading.Thread(
                target=self._secondary_worker, daemon=True)
            self._secondary_thread.start()
            log.info("Secondary model worker started")

        # Start the watcher BEFORE the initial scan. The old order (scan
        # then start) had a fatal race: any WAV created during the scan
        # (typically minutes long for a fresh restart) was invisible to
        # both the snapshot and the not-yet-running observer, and stayed
        # stranded in incoming/ forever. Reversing the order means the
        # observer buffers events from T0; the scan happens at T1; and
        # any file in both is harmless because process_file is idempotent
        # via the processed_files set (engine.py line ~467).
        #
        # Watcher uses on_closed (inotify IN_CLOSE_WRITE) so we no longer
        # need the "process previous on next" trick — files are processed
        # the moment arecord finishes writing them. Files mid-write at
        # startup will fire on_closed when arecord rotates them next; until
        # then, _pickup_orphans (every 5 min) is the safety net.
        observer = Observer()
        observer.schedule(handler, incoming_dir, recursive=True)
        observer.start()
        log.info("Watching %s for new WAV files (recursive — multi-source aware)", incoming_dir)

        # Initial scan: process anything already on disk that arecord finished
        # before the engine started. Files arecord is still writing get a
        # mtime-fresh check so we don't grab a half-written WAV; on_closed
        # will pick those up on the next rotation.
        existing = []
        for root, _dirs, files in os.walk(incoming_dir):
            for fname in files:
                if fname.endswith(".wav"):
                    existing.append(os.path.join(root, fname))
        existing.sort()
        # Skip the most recent file if it's < 3 s old — arecord is probably
        # still writing it. on_closed will fire when the next rotation closes it.
        if existing:
            last_path = existing[-1]
            try:
                last_age = time.time() - os.path.getmtime(last_path)
            except OSError:
                last_age = 999
            if last_age < 3.0:
                log.info("Deferring in-progress file: %s (age=%.1fs)",
                         os.path.relpath(last_path, incoming_dir), last_age)
                existing = existing[:-1]
        if existing:
            log.info("Processing %d existing files...", len(existing))
            for fpath in existing:
                if self.shutdown:
                    return
                self.process_file(fpath)

        # Main loop
        rsync_interval = self.config["audio"].get("rsync_interval", 30)

        purge_counter = 0
        checkpoint_counter = 0
        optimize_counter = 0
        # ~24 h worth of cycles at rsync_interval — see _clear_orphan_filenames.
        # Seed near-trigger so we run within ~5 min of startup the first time
        # (catches all the orphans accumulated before this version shipped),
        # then settle into the daily cadence.
        orphan_counter = max(0, (24 * 3600 // max(rsync_interval, 1)) - 10)
        try:
            while not self.shutdown:
                # Every 10 cycles (~5 min): purge old WAVs + check model change
                purge_counter += 1
                if purge_counter >= 10:
                    self._purge_processed()
                    self._pickup_orphans()
                    self._check_model_change()
                    self._quality_flush()
                    purge_counter = 0
                # Every 30 cycles (~15 min): force a TRUNCATE checkpoint so
                # journal_size_limit (set in db.init_db) can actually fire.
                checkpoint_counter += 1
                if checkpoint_counter >= 30:
                    self._wal_checkpoint()
                    checkpoint_counter = 0
                # Every 120 cycles (~1 h): keep the planner stats fresh.
                optimize_counter += 1
                if optimize_counter >= 120:
                    self._db_optimize()
                    optimize_counter = 0
                # Daily: scrub orphan File_Name refs (audio pruned but row kept).
                orphan_counter += 1
                if orphan_counter >= (24 * 3600 // max(rsync_interval, 1)):
                    try:
                        self._clear_orphan_filenames()
                    except Exception as e:
                        log.warning("[orphan-clear] unhandled: %s", e)
                    orphan_counter = 0
                self._shutdown_event.wait(timeout=rsync_interval)
        except KeyboardInterrupt:
            log.info("Interrupted")
        finally:
            observer.stop()
            observer.join()
            # Drain secondary queue
            if self._secondary_queue:
                log.info("Waiting for secondary model to finish...")
                self._secondary_queue.put(None)
                self._secondary_thread.join(timeout=120)
            # Wait for post-processing threads (both primary and secondary
            # model post-processing append to this list now). Each thread
            # loops over detections → ffmpeg + spectrogram, so 30 s total is
            # comfortably over the worst observed case on Pi 5.
            with self._post_lock:
                active = [t for t in self._post_threads if t.is_alive()]
            if active:
                log.info("Waiting for %d post-processing threads...", len(active))
                for t in active:
                    t.join(timeout=30)
            # Final quality flush before closing the DB so in-flight counters
            # since the last 5-min flush land on disk.
            try: self._quality_flush()
            except Exception: pass
            self.db.close()
            log.info("Shutdown complete. Processed %d files, %d detections.",
                     self.files_processed, self.detections_total)


def main():
    logging.basicConfig(
        level=logging.INFO,
        format="[%(asctime)s][%(name)s][%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )

    config_path = sys.argv[1] if len(sys.argv) > 1 else "config.toml"
    config_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), config_path)

    # Missing model files are a configuration problem, not a transient
    # failure — restarting won't fix it. Exit with 78 (EX_CONFIG); the
    # systemd unit lists this in RestartPreventExitStatus so journal/CPU
    # aren't flooded with retries on a fresh install that skipped the
    # download step. Operator sees one clear line and can act.
    try:
        engine = BirdEngine(config_path)
    except FileNotFoundError as e:
        path = getattr(e, "filename", "") or str(e)
        log.error("Missing model file: %s", path)
        log.error("Run install.sh step 7 (Perch download) or use the dashboard "
                  "Settings -> Detection to fetch the missing files, then "
                  "'systemctl start birdengine'.")
        sys.exit(78)

    def handle_signal(sig, frame):
        log.info("Received signal %d, shutting down...", sig)
        engine.shutdown = True
        engine._shutdown_event.set()

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    if engine.wait_for_location():
        engine.run()


if __name__ == "__main__":
    main()
