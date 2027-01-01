"""The sounds of a recorder left somewhere else, analysed here.

Each place has its own folder in ~/BirdSongs/Places/<id>, and nothing of it is
ever mixed with the detections of the station:

  place.db    written by the server (server/lib/places.js): the place, the cards
              handed in, their files, and what people answered
  birds.db    written here: the detections, the hours listened to, and how far
              each file was analysed (card_files)
  By_Date/    the clips, as for the station
  cards/      copies of files sent from a computer; each is deleted once analysed

The same detectors, thresholds and cleaning of the sound as the station: the
same recording gives the same answer on both sides, and two places can be
compared. Two things differ: the species expected are those of the place, and the
station's own lists of species do not apply. A recording in which somebody speaks
is always dropped, whatever the setting of the station: nobody around a recorder
in a wood was asked. Nothing leaves the station: no BirdWeather, no message.

The station always goes first: a part of a recording is only taken when it has
nothing left to analyse. A card on a reader is read where it is, never written.
"""

import copy
import datetime
import logging
import math
import os
import shutil
import sqlite3
import threading
import time
from collections import defaultdict, deque

import numpy as np
import soundfile as sf

from audio import apply_filters, background_levels, load_audio_config
from clips import cut_clip
from db import init_db, note_engine_settings, upsert_listening

log = logging.getLogger("birdengine")

PART_S = 45            # a long file is analysed in parts of about this length
LEAST_S = 1.5          # what is left at the end, too short for a window
LOOK_S = 10            # seconds between two looks for work
ROOM = 1_000_000_000   # bytes left on the disk: the station needs them more
TRIES = 3              # at the same part, before the file is given up
OPEN = ("SELECT f.n, f.name, f.path, f.epoch, f.seconds, f.device, f.sent, c.reader FROM files f JOIN cards c ON c.id = f.card"
        " WHERE f.card = ? AND f.skip = '' ORDER BY f.epoch, f.n")


def root_dir():
    return os.path.join(os.path.expanduser("~"), "BirdSongs", "Places")


def cleaning(conf, sr):
    """The cleaning of the station, for a recorder told to record lower: a cut
    above what the file holds would be refused."""
    return {**conf, "lowpass_enabled": bool(conf.get("lowpass_enabled")) and conf.get("lowpass_cutoff_hz", 10000) < sr * .49}


class Cut(Exception):
    """The file is shorter than it says."""


class Places:
    def __init__(self, engine, root=None):
        self.engine, self.root = engine, root or root_dir()
        self._wake, self._stopped = threading.Event(), False
        self._thread = self._yamnet = None
        self._id = self._me = None      # the place being analysed, its own engine
        self._now = None                # what the dashboard is told
        self._over = set()              # (place, card) with nothing left to do
        self._tried = {}
        self._pace = deque(maxlen=20)   # (seconds of sound, seconds spent)

    # ── Life ──────────────────────────────────────────────────────────────
    def start(self):
        if self._thread is None:
            self._thread = threading.Thread(target=self._work, daemon=True)
            self._thread.start()

    def stop(self):
        self._stopped = True
        self._wake.set()
        if self._thread:
            self._thread.join(timeout=20)

    def status(self):
        now = self._now
        if not now:
            return None
        sound, spent = (sum(x[i] for x in list(self._pace)) for i in (0, 1))
        return {**now, "pace": round(sound / spent, 2) if spent else None}

    def _say(self, **what):
        was, self._now = self._now, {**(self._now or {}), **what}
        # The dashboard is told at once when it starts, waits or goes on again.
        if not was or any(was.get(k) != self._now.get(k) for k in ("card", "waiting")):
            self.engine._write_status()

    def _work(self):
        while not self._stopped:
            try:
                job = self._next()
                if job is None:
                    self._close()
                    self._wake.wait(LOOK_S)
                    continue
                self._card(*job)
            except Exception as x:
                # A full disk, a database in use: nothing is lost, it is tried again.
                log.exception("[places] %s", x)
                self._say(waiting="error", error=str(x)[:200])
                try:
                    self._close()
                except sqlite3.Error:
                    self._me = self._id = None
                self._wake.wait(60)

    # ── What there is to do ───────────────────────────────────────────────
    def _read(self, place):
        return sqlite3.connect(f"file:{os.path.join(self.root, place, 'place.db')}?mode=ro", uri=True, timeout=30)

    def _next(self):
        """The oldest card that can go on: (place, card), else None."""
        todo = []
        for place in sorted(os.listdir(self.root)) if os.path.isdir(self.root) else []:
            if place.startswith(".") or not os.path.exists(os.path.join(self.root, place, "place.db")):
                continue
            conn = self._read(place)
            try:
                todo += [(at, place, card) for card, at in conn.execute("SELECT id, at FROM cards WHERE state = 'go'")]
            finally:
                conn.close()
        waiting = None
        for _, place, card in sorted(todo):
            if (place, card) in self._over:
                continue
            files, why = self._open_files(place, card)
            if files:
                return place, card
            if why is None:
                self._over.add((place, card))
                shutil.rmtree(os.path.join(self.root, place, "cards", card), ignore_errors=True)
                log.info("[places] card %s of %s is done", card, place)
            else:
                waiting = waiting or {"place": place, "card": card, "waiting": why, "error": None}
        was, self._now = self._now, waiting
        if was != waiting:
            self.engine._write_status()
        return None

    def _open_files(self, place, card):
        """([file], None) of what can be analysed now; ([], why) when it has to
        wait for files or for the card; ([], None) when all is done."""
        conn = self._read(place)
        try:
            rows = conn.execute(OPEN, (card,)).fetchall()
        finally:
            conn.close()
        done = self._done(place, card)
        out, why = [], None
        for n, name, path, epoch, seconds, device, sent, reader in rows:
            at, over = done.get(n, (0.0, 0))
            if over:
                continue
            real = path if reader else os.path.join(self.root, place, "cards", card, f"{n}.wav")
            if (reader or sent) and os.path.exists(real):
                out.append({"n": n, "name": name, "path": real, "own": not reader, "epoch": epoch, "device": device, "from": at})
            else:
                why = "card" if reader else "files"
        return out, None if out else why

    def _done(self, place, card):
        path = os.path.join(self.root, place, "birds.db")
        if not os.path.exists(path):
            return {}
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=30)
        try:
            return {n: (s, d) for n, s, d in conn.execute("SELECT File, Seconds, Done FROM card_files WHERE Card = ?", (card,))}
        except sqlite3.OperationalError:     # made with the first file
            return {}
        finally:
            conn.close()

    def _wanted(self, place, card):
        """Still asked for? A pause is followed within a part of a recording."""
        if self._stopped:
            return False
        try:
            conn = self._read(place)
            try:
                return conn.execute("SELECT state FROM cards WHERE id = ?", (card,)).fetchone() == ("go",)
            finally:
                conn.close()
        except sqlite3.OperationalError:     # the place was deleted
            return False

    # ── The engine of a place ─────────────────────────────────────────────
    def _open(self, place):
        """The station's engine with the position, the database and the counters
        of the place: same rules, other results."""
        if self._id == place:
            return self._me
        self._close()
        conn = self._read(place)
        try:
            lat, lon = conn.execute("SELECT lat, lon FROM place").fetchone()
        finally:
            conn.close()
        host, me = self.engine, copy.copy(self.engine)
        me.config = {**host.config, "station": {**host.config.get("station", {}), "latitude": lat, "longitude": lon}}
        me.db = init_db(os.path.join(self.root, place, "birds.db"))
        me.db.execute("CREATE TABLE IF NOT EXISTS card_files (Card TEXT NOT NULL, File INTEGER NOT NULL, Seconds REAL NOT NULL DEFAULT 0,"
                      " Done INTEGER NOT NULL DEFAULT 0, Error TEXT NOT NULL DEFAULT '', At TEXT NOT NULL, PRIMARY KEY (Card, File))")
        me.db.commit()
        me.trial = me.places = None
        me._db_lock, me._quality_lock = threading.Lock(), threading.Lock()
        me._quality_acc, me._agreement_acc, me._listening_acc = defaultdict(int), defaultdict(int), {}
        me._throttle_last, me._infer, me._seconds = {}, {}, {}
        me._dog_quiet = deque(maxlen=8)
        me._get_user_species_lists = lambda: {"include": set(), "exclude": set()}
        self._id, self._me = place, me
        self._follow()
        note_engine_settings(me.db, datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), me._settings_snapshot())
        return me

    def _follow(self):
        """Models and names may have changed in the settings meanwhile."""
        host, me = self.engine, self._me
        me.primary_model, me.secondary_model, me.names = host.primary_model, host.secondary_model, host.names

    def _close(self):
        if self._me is not None:
            self._me.db.close()
        self._id = self._me = None

    def _voices(self):
        """Its own sound classifier: it runs while the station uses the other."""
        if self._yamnet is None:
            from yamnet_filter import YAMNetFilter, find_default_paths
            self._yamnet = YAMNetFilter(*find_default_paths(self.engine.models_dir))
        return self._yamnet

    # ── The station goes first ────────────────────────────────────────────
    def _busy(self):
        e = self.engine
        q, trial = e._secondary_queue, e.trial
        return (e._analysis_lock.locked() or (q is not None and q.unfinished_tasks > 0)
                or bool(trial and trial.model is not None and trial._waiting))

    def _turn(self):
        t0 = time.time()
        while self._busy() and not self._stopped:
            if time.time() - t0 > 120:
                self._say(waiting="station")
            time.sleep(0.25)
        self._say(waiting=None)
        return not self._stopped

    # ── Work ──────────────────────────────────────────────────────────────
    def _card(self, place, card):
        me = self._open(place)
        files, _ = self._open_files(place, card)
        for f in files:
            if not self._wanted(place, card):
                return
            if shutil.disk_usage(self.root).free < ROOM:
                self._say(place=place, card=card, waiting="room", error=None)
                self._wake.wait(60)
                return
            self._say(place=place, card=card, file=f["n"], name=f["name"], waiting=None, error=None)
            if not self._file(me, place, card, f):
                return

    def _note(self, me, card, n, seconds, done=0, error="", listened=None):
        """How far the file is, with the hours it adds, in one go: a part that
        is done is never counted twice, whenever the power is cut."""
        with me._db_lock:
            me.db.execute("INSERT OR REPLACE INTO card_files (Card, File, Seconds, Done, Error, At) VALUES (?,?,?,?,?,?)",
                          (card, n, round(seconds, 3), done, error[:200], datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")))
            if listened:
                upsert_listening(me.db, listened)
            me.db.commit()

    def _file(self, me, place, card, f):
        """True when the next file can be taken."""
        at = f["from"]
        try:
            with sf.SoundFile(f["path"]) as s:
                sr, total = s.samplerate, len(s) / s.samplerate
                part = total / max(1, round(total / PART_S))
                while total - at >= LEAST_S:
                    t0, key = time.time(), (place, card, f["n"], round(at))
                    if not self._wanted(place, card) or not self._turn():
                        return False
                    s.seek(int(round(at * sr)))
                    want = min(int(math.ceil(part * sr)), len(s) - s.tell())
                    sig = s.read(want, dtype="float32", always_2d=True).mean(axis=1)
                    if len(sig) < want:            # taken out meanwhile, or damaged
                        raise Cut("unexpected end")
                    try:
                        heard = self._part(me, place, sig, sr, f["epoch"] + at, f["device"])
                    except (sqlite3.Error, OSError):
                        raise
                    except Exception:
                        self._tried[key] = self._tried.get(key, 0) + 1
                        if self._tried[key] < TRIES:
                            raise
                        log.exception("[places] %s, %d s: left out", f["name"], at)
                        heard = None
                    self._pace.append((len(sig) / sr, time.time() - t0))
                    at += len(sig) / sr
                    self._note(me, card, f["n"], at, listened=heard)
        except (sf.LibsndfileError, Cut) as x:
            if not os.path.exists(f["path"]):      # the card was taken out
                return False
            log.warning("[places] %s cannot be read: %s", f["name"], x)
            self._note(me, card, f["n"], at, done=1, error=str(x))
        else:
            self._note(me, card, f["n"], at, done=1)
        if f["own"]:
            os.unlink(f["path"])
        return True

    def _part(self, me, place, sig, sr, epoch, device):
        """Analyses a part as the station does a recording. Returns what it adds
        to the hours listened to."""
        host, when, seconds = self.engine, datetime.datetime.fromtimestamp(epoch), len(sig) / sr
        hour = (when.strftime("%Y-%m-%d"), when.hour, device)
        voice, dog, _, _ = self._voices().analyze(sig, sr)
        if voice >= getattr(host, "privacy_threshold", 0.5):
            return {hour: {"dropped": seconds}}
        if host.dog_filter_enabled and dog >= host.dog_threshold:
            end = when.timestamp() + seconds
            me._dog_quiet.append((device, end, end + host.dog_cooldown_sec))
            return {hour: {"dropped": seconds}}
        levels = background_levels(sig, sr)
        # Named like a recording of the station: the clips take their name from it.
        folder = "/dev/shm" if os.access("/dev/shm", os.W_OK) else os.path.join(self.root, place)
        folder = os.path.join(folder, "birdengine-places")
        os.makedirs(folder, exist_ok=True)
        wav = os.path.join(folder, when.strftime("%Y-%m-%d-birdnet-%H:%M:%S.wav"))
        try:
            sf.write(wav, np.clip(sig, -1, 1), sr, subtype="PCM_16")
            heard = apply_filters(sig, sr, cleaning(load_audio_config(), sr))
            for det in self._listen(me, wav, heard, sr, when, device):
                self._clip(place, wav, det)
        finally:
            if os.path.exists(wav):
                os.unlink(wav)
        return {hour: {"seconds": seconds, **({"files": 1, "noise_sum": levels[0], "hum_sum": levels[1]} if levels else {})}}

    def _listen(self, me, wav, sig, sr, when, device):
        """The first model, then the second, which it may check: as in
        BirdEngine._process_file. Each under the lock the station takes."""
        host, week = self.engine, when.isocalendar()[1]
        with host._analysis_lock:
            self._follow()
            first, second, dual = me.primary_model, me.secondary_model, me._dual_confirm_active()
            found = me._analyze_with_model(first, wav, when, week, first.name, raw_sig=sig, raw_sr=sr, source=device,
                                           echo_threshold=me._check_rules()[0] if dual else None)
        kept = [d for d in found if not d.get("_echo_only")]
        if second is not None and self._turn():
            with host._second_lock:
                kept += me._analyze_with_model(second, wav, when, week, second.name, raw_sig=sig, raw_sr=sr, source=device,
                                               primary_dets=found if dual else None)
        return kept

    def _clip(self, place, wav, det):
        folder = os.path.join(self.root, place, "By_Date", det["date"], det["com_name"].replace("'", "").replace(" ", "_"))
        os.makedirs(folder, exist_ok=True)
        out = os.path.join(folder, det["file_name"])
        r = cut_clip(wav, det["_start"], det["_stop"], out, self.engine.config.get("long_clips", False))
        if r.returncode != 0 or not os.path.exists(out) or not os.path.getsize(out):
            log.warning("[places] no clip for %s: %s", det["file_name"], r.stderr.strip()[:200])
