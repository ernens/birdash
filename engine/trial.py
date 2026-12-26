"""A model on trial: it hears every recording, and writes no detection.

Choosing a model from someone else's figures says little about one garden.
With TRIAL_MODEL in birdnet.conf, a third model analyses the recordings after
the station's own ones. What it would have kept goes to `trial_heard`, the
recordings it had to `trial_files`; the Models page compares both with the
detections of the station over exactly these recordings.

It never delays the station: it waits until the second model has nothing left
to do, reads the recording again from the processed folder, and lets the
oldest ones go when it cannot follow.
"""

import collections
import datetime
import logging
import os
import subprocess
import threading
import time

import soundfile as sf

from audio import apply_filters, load_audio_config
from models import get_model

log = logging.getLogger("birdengine")

LEAST = 0.5            # stored from this score, so that a threshold can be chosen
WAITING_MAX = 80       # recordings: an hour of 45 s ones; they are deleted after two
KEEP_DAYS = 60         # rows
CLIPS_DAYS = 30        # sounds
SAME_S = 15            # as the pages: one song heard twice


def clips_dir():
    return os.path.join(os.path.expanduser("~"), "BirdSongs", "Extracted", "Trial")


class Trial:
    def __init__(self, engine):
        self.engine, self.model, self.error = engine, None, None
        self._params, self._thread = None, None
        self._waiting = collections.deque()
        self._wake, self._stop = threading.Condition(), False
        self.skipped, self._tidied = 0, None

    # ── Settings ──────────────────────────────────────────────────────────
    def apply(self, conf):
        """Take TRIAL_MODEL from birdnet.conf. A model already in service has
        nothing to prove: it is not run twice."""
        name = (conf.get("TRIAL_MODEL") or "").strip()
        e, det = self.engine, self.engine.config["detection"]
        if name in {m.name for m in (e.primary_model, e.secondary_model) if m}:
            name = ""
        params = (name, det.get("sensitivity", 1.0), det.get("sf_thresh", 0.03),
                  det.get("mdata_version", 2), det.get("birdnet3_sf_thresh", 0.1)) if name else None
        if params == self._params and (params or not self.error):
            return
        if not params:
            self.model = self._params = self.error = None
            self._waiting.clear()
            log.info("[trial] off")
            return
        try:
            model = get_model(name, e.models_dir, *params[1:])
        except Exception as x:
            if self.error != str(x):
                log.error("[trial] %s cannot be loaded: %s", name, x)
            self.error = str(x)
            return
        self.model, self._params, self.error = model, params, None
        log.info("[trial] %s listens beside the others", name)
        if self._thread is None:
            self._thread = threading.Thread(target=self._work, daemon=True)
            self._thread.start()

    def status(self):
        if self.model is None and not self.error:
            return None
        s = self.engine._model_status(self.model) if self.model else {}
        return {**s, "error": self.error, "waiting": len(self._waiting), "skipped": self.skipped}

    # ── Work ──────────────────────────────────────────────────────────────
    def put(self, path, file_date, week, source, seconds):
        if self.model is None:
            return
        with self._wake:
            self._waiting.append((path, file_date, week, source, seconds))
            while len(self._waiting) > WAITING_MAX:
                self._waiting.popleft()
                self.skipped += 1
            self._wake.notify()

    def stop(self):
        with self._wake:
            self._stop = True
            self._wake.notify()
        if self._thread:
            self._thread.join(timeout=20)

    def _station_busy(self):
        q = self.engine._secondary_queue
        return q is not None and q.unfinished_tasks > 0

    def _work(self):
        while not self._stop:
            with self._wake:
                if not self._waiting:
                    self._wake.wait(timeout=30)
                if self._stop:
                    return
                if not self._waiting:
                    continue
            if self._station_busy():
                time.sleep(1)
                continue
            try:
                item = self._waiting.popleft()
            except IndexError:       # switched off meanwhile
                continue
            model = self.model
            if model is None:
                continue
            try:
                self.listen(model, *item)
            except FileNotFoundError:
                self.skipped += 1
            except Exception as x:
                log.exception("[trial] %s: %s", os.path.basename(item[0]), x)

    def listen(self, model, path, file_date, week, source, seconds):
        e, t0 = self.engine, time.time()
        sig, sr = sf.read(path, dtype="float32", always_2d=False)
        if sig.ndim > 1:
            sig = sig.mean(axis=1)
        sig = apply_filters(sig, sr, load_audio_config())
        songs = e._analyze_with_model(model, path, file_date, week, model.name,
                                      raw_sig=sig, raw_sr=sr, source=source, trial_from=LEAST)
        for d in songs:
            d["file_name"] = "" if self._heard_by_station(d) else self._clip(path, d)
        at = file_date.strftime("%Y-%m-%d"), file_date.strftime("%H:%M:%S")
        with e._db_lock:
            e.db.executemany(
                "INSERT OR IGNORE INTO trial_heard (Date, Time, Sci_Name, Com_Name, Confidence, Model, Source, File_Name)"
                " VALUES (?,?,?,?,?,?,?,?)",
                [(d["date"], d["time"], d["sci_name"], d["com_name"], d["confidence"], model.name,
                  source or "", d["file_name"]) for d in songs])
            e.db.execute("INSERT OR REPLACE INTO trial_files (Date, Time, Seconds, Model, Source) VALUES (?,?,?,?,?)",
                         (*at, round(seconds, 1), model.name, source or ""))
            e.db.commit()
        e._seconds[model.name] = round(time.time() - t0, 1)
        self._tidy()

    def _heard_by_station(self, d):
        """The station's own clip of this song serves then."""
        at = datetime.datetime.strptime(f"{d['date']} {d['time']}", "%Y-%m-%d %H:%M:%S")
        near = [at + datetime.timedelta(seconds=s) for s in (-SAME_S, SAME_S)]
        with self.engine._db_lock:
            return self.engine.db.execute(
                "SELECT 1 FROM detections WHERE Date IN (?, ?) AND Sci_Name = ? AND File_Name != ''"
                " AND Date || ' ' || Time BETWEEN ? AND ? LIMIT 1",
                (near[0].strftime("%Y-%m-%d"), near[1].strftime("%Y-%m-%d"), d["sci_name"],
                 *[n.strftime("%Y-%m-%d %H:%M:%S") for n in near])).fetchone() is not None

    def _clip(self, path, d):
        """The sound of a song the station did not keep, in its own folder:
        By_Date only holds detections."""
        name = f"{d['date']}-{d['time'].replace(':', '')}-{d['sci_name'].replace(' ', '_')}.mp3"
        folder = os.path.join(clips_dir(), d["date"])
        os.makedirs(folder, exist_ok=True)
        out = os.path.join(folder, name)
        r = subprocess.run(["ffmpeg", "-y", "-i", path, "-ss", str(max(0, d["_start"] - 1.5)), "-to", str(d["_stop"] + 1.5),
                            "-ac", "1", "-ar", "24000", "-b:a", "128k", "-loglevel", "error", out],
                           capture_output=True, text=True, timeout=30)
        if r.returncode != 0 or not os.path.exists(out) or not os.path.getsize(out):
            log.warning("[trial] no clip for %s: %s", name, r.stderr.strip()[:200])
            return ""
        return name

    def _tidy(self):
        """Once a day: old rows, then old sounds."""
        today = datetime.date.today()
        if self._tidied == today:
            return
        self._tidied = today
        rows, sounds = ((today - datetime.timedelta(days=n)).isoformat() for n in (KEEP_DAYS, CLIPS_DAYS))
        with self.engine._db_lock:
            for t in ("trial_heard", "trial_files"):
                self.engine.db.execute(f"DELETE FROM {t} WHERE Date < ?", (rows,))
            self.engine.db.execute("UPDATE trial_heard SET File_Name = '' WHERE Date < ? AND File_Name != ''", (sounds,))
            self.engine.db.commit()
        root = clips_dir()
        for day in sorted(os.listdir(root)) if os.path.isdir(root) else []:
            if len(day) == 10 and day < sounds:
                folder = os.path.join(root, day)
                for f in os.listdir(folder):
                    if f.endswith(".mp3"):
                        os.unlink(os.path.join(folder, f))
                try:
                    os.rmdir(folder)
                except OSError:
                    pass
