#!/usr/bin/env python3
"""The sounds of a recorder left elsewhere. Run: python engine/test_places.py

Models are faked: the real sound goes through the files, the databases and the
clips (ffmpeg is needed).
"""
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import unittest
from datetime import datetime
from queue import Queue

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import places as P
from test_audit_fixes import MERLE, PIE, FakeBirdNET, FakePerch, make_engine

HOME, WOOD = (50.0, 5.0), (43.5, 3.9)
PLACE, CARD = "0123456789ab", "c0c0c0c0c0c0"
T0 = datetime(2026, 5, 12, 5, 0, 0).timestamp()


class Voices:
    """Somebody speaks when the sound is loud."""
    def analyze(self, sig, sr):
        loud = float(np.abs(sig).max())
        return (0.9 if loud > .8 else 0.0), (0.9 if .5 < loud < .8 else 0.0), "", 0.0


class PlacesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = os.path.join(self.tmp, "Places")
        os.makedirs(os.path.join(self.root, PLACE, "cards", CARD))
        e = self.e = make_engine({"DUAL_CONFIRM_ENABLED": "1"})
        e.config["detection"]["dual_confirm_enabled"] = 1
        e.names = {MERLE: "Merle noir", PIE: "Pie bavarde"}
        e.primary_model, e.secondary_model = FakeBirdNET([[(MERLE, .9)]]), FakePerch([[(PIE, .95)]])
        e._secondary_queue = Queue()
        e.dog_filter_enabled, e.dog_threshold, e.dog_cooldown_sec, e.privacy_threshold = True, .5, 15, .5
        e._write_status = lambda: None
        e.db = sqlite3.connect(":memory:")          # the station's own: anything written there fails
        self.p = P.Places(e, self.root)
        self.p._yamnet = Voices()
        self.own = sqlite3.connect(os.path.join(self.root, PLACE, "place.db"))
        self.addCleanup(self.own.close)
        self.own.executescript("""CREATE TABLE place (id, name, lat, lon, at); CREATE TABLE cards (id, at, state, reader);
            CREATE TABLE files (card, n, name, path, epoch, seconds, device, sent, skip);""")
        self.own.execute("INSERT INTO place VALUES (?, 'Bois', ?, ?, '')", (PLACE, *WOOD))
        self.own.execute("INSERT INTO cards VALUES (?, '2026', 'go', 0)", (CARD,))
        self.own.commit()

    def give(self, n, at, seconds, level=.1, sr=48000, sent=1, skip="", path=""):
        out = path or os.path.join(self.root, PLACE, "cards", CARD, f"{n}.wav")
        t = np.arange(int(seconds * sr)) / sr
        sf.write(out, (level * np.sin(2 * np.pi * 3000 * t)).astype("float32"), sr, subtype="PCM_16")
        self.own.execute("INSERT INTO files VALUES (?,?,?,?,?,?,?,?,?)", (CARD, n, f"f{n}.WAV", path, T0 + at, seconds, "AudioMoth 24", sent, skip))
        self.own.commit()
        return out

    def work(self):
        job = self.p._next()
        if job:
            self.p._card(*job)
        return job

    def birds(self, sql):
        c = sqlite3.connect(os.path.join(self.root, PLACE, "birds.db"))
        try:
            return c.execute(sql).fetchall()
        finally:
            c.close()

    def test_a_card_is_analysed_as_the_station_would_and_written_apart(self):
        f1, f2 = self.give(1, 0, 55), self.give(2, 600, 55)
        self.assertEqual(self.work(), (PLACE, CARD))
        rows = self.birds("SELECT Date, Time, Sci_Name, Model, Source, Lat, Lon FROM detections ORDER BY Date, Time, Model")
        self.assertEqual([r[:3] for r in rows], [("2026-05-12", "05:00:00", MERLE), ("2026-05-12", "05:00:00", PIE),
                                                 ("2026-05-12", "05:10:00", MERLE), ("2026-05-12", "05:10:00", PIE)])
        self.assertEqual({r[4:] for r in rows}, {("AudioMoth 24", *WOOD)})
        # The species expected are those of the place, not of the station.
        self.assertEqual(self.e.primary_model.asked[:2], WOOD)
        self.assertEqual(self.e.config["station"]["latitude"], HOME[0])
        self.assertEqual(self.e._quality_acc, {})
        self.assertEqual(self.birds("SELECT Date, Hour, Source, round(seconds), files FROM listening_hours"), [("2026-05-12", 5, "AudioMoth 24", 110.0, 2)])
        for name, in self.birds("SELECT File_Name FROM detections"):
            species = name.split("-")[0]
            self.assertGreater(os.path.getsize(os.path.join(self.root, PLACE, "By_Date", "2026-05-12", species, name)), 1000)
        # The copies leave once they were heard; the card is over.
        self.assertFalse(os.path.exists(f1) or os.path.exists(f2))
        self.assertIsNone(self.work())
        self.assertFalse(os.path.exists(os.path.join(self.root, PLACE, "cards", CARD)))
        self.assertIsNone(self.p.status())

    def test_a_long_file_is_taken_in_parts_and_goes_on_where_it_was(self):
        self.give(1, 0, 180)
        part, calls = self.p._part, []

        def cut(*a):
            if len(calls) == 2:
                raise OSError("No space left on device")
            calls.append(a[4] - T0)
            return part(*a)
        self.p._part = cut
        with self.assertRaises(OSError):
            self.work()
        self.assertEqual(self.birds("SELECT Seconds, Done, Error FROM card_files"), [(90.0, 0, "")])
        self.p._part = part
        self.p._close()
        self.work()
        self.assertEqual(calls, [0, 45])
        self.assertEqual(self.birds("SELECT round(SUM(seconds)) FROM listening_hours"), [(180.0,)], "no part counted twice")
        self.assertEqual([t for t, in self.birds(f"SELECT Time FROM detections WHERE Sci_Name = '{MERLE}' ORDER BY Time")], ["05:00:00", "05:00:45", "05:01:30", "05:02:15"])

    def test_a_voice_is_dropped_whatever_the_station_says(self):
        self.give(1, 0, 20, level=.95)
        self.give(2, 60, 20, level=.6)       # a dog
        self.e.privacy_filter_enabled = False
        self.work()
        self.assertEqual(self.birds("SELECT COUNT(*) FROM detections"), [(0,)])
        self.assertEqual(self.birds("SELECT round(seconds), round(dropped) FROM listening_hours"), [(0.0, 40.0)])
        self.assertFalse(os.path.exists(os.path.join(self.root, PLACE, "By_Date")))

    def test_the_station_goes_first(self):
        self.give(1, 0, 20)
        done = threading.Event()
        self.e._analysis_lock.acquire()
        t = threading.Thread(target=lambda: (self.work(), done.set()), daemon=True)
        t.start()
        self.assertFalse(done.wait(1.0), "it waits for the recording of the station")
        self.e._analysis_lock.release()
        self.assertTrue(done.wait(20))
        self.e._secondary_queue.put("a recording for the second model")
        self.assertTrue(self.p._busy())

    def test_it_waits_for_files_and_stops_when_asked(self):
        self.give(1, 0, 20, sent=0)
        self.assertIsNone(self.work())
        self.assertEqual(self.p.status()["waiting"], "files")
        self.own.execute("UPDATE files SET sent = 1")
        self.own.execute("UPDATE cards SET state = 'pause'")
        self.own.commit()
        self.assertIsNone(self.work())
        self.assertIsNone(self.p.status())
        self.assertFalse(os.path.exists(os.path.join(self.root, PLACE, "birds.db")))

    def test_a_card_on_a_reader_is_left_as_it_is(self):
        card = os.path.join(self.tmp, "card")
        os.makedirs(card)
        f = self.give(1, 0, 20, path=os.path.join(card, "20260512_030000.WAV"))
        self.give(2, 60, 20, path=os.path.join(card, "20260512_030100.WAV"))
        self.own.execute("UPDATE cards SET reader = 1")
        self.own.commit()
        os.rename(card, card + ".out")
        self.assertIsNone(self.work())
        self.assertEqual(self.p.status()["waiting"], "card")
        os.rename(card + ".out", card)
        before = open(f, "rb").read()
        self.work()
        self.assertEqual(open(f, "rb").read(), before)
        self.assertEqual(self.birds("SELECT SUM(Done) FROM card_files"), [(2,)])

    def test_the_cleaning_of_the_station_reaches_the_models_and_not_the_clips(self):
        conf = {"lowpass_enabled": True, "lowpass_cutoff_hz": 12000, "rms_normalize": True, "rms_target": .2}
        self.assertTrue(P.cleaning(conf, 48000)["lowpass_enabled"])
        self.assertFalse(P.cleaning(conf, 16000)["lowpass_enabled"], "above what the file holds")
        was, P.load_audio_config = P.load_audio_config, lambda: conf
        self.addCleanup(setattr, P, "load_audio_config", was)
        peaks, predict = [], self.e.primary_model.predict
        self.e.primary_model.predict = lambda c: (peaks.append(float(np.abs(c).max())), predict(c))[1]
        self.give(1, 0, 20, level=.02, sr=16000)
        self.work()
        self.assertGreater(max(peaks), .25)

    def test_a_damaged_file_does_not_hold_the_others(self):
        f = self.give(1, 0, 20)
        with open(f, "r+b") as h:
            h.write(b"not a sound")
        self.give(2, 60, 20, skip="known")
        self.give(3, 120, 20)
        self.work()
        rows = self.birds("SELECT File, Done, Error <> '' FROM card_files ORDER BY File")
        self.assertEqual(rows, [(1, 1, 1), (3, 1, 0)])
        self.assertIsNone(self.work())


if __name__ == "__main__":
    unittest.main()
