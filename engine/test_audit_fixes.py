#!/usr/bin/env python3
"""Regression tests for the December 2026 audit.

Run: python engine/test_audit_fixes.py

They cover the seams the unit tests missed: merging + throttle + dual-confirm
in sequence, the keys written by the dashboard vs the keys read by the engine,
and the calendar / taxonomy conversions. Models are faked; no TFLite needed.
"""

import datetime
import json
import os
import sys
import tempfile
import threading
import types
import unittest
from unittest import mock
from collections import defaultdict, deque

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import engine as E
import models as M
import stability as S

MERLE, PIE = "Turdus merula", "Pica pica"
DAWN = datetime.datetime(2026, 6, 1, 5, 0, 0)
WAV = "2026-06-01-birdnet-05:00:00.wav"
THROTTLE = {"NOISY_THROTTLE_ENABLED": "1"}


class _Fake:
    """Returns a scripted prediction list per window (last one repeats)."""
    def __init__(self, script):
        self.script, self.i = script, 0

    def predict(self, _chunk):
        out = self.script[min(self.i, len(self.script) - 1)]
        self.i += 1
        return out

    def get_species_list(self, lat, lon, week):
        self.asked = (lat, lon, week)
        return [MERLE, PIE]


class FakeBirdNET(_Fake):
    name, sample_rate, chunk_duration = "BirdNET_GLOBAL_6K_V2.4_Model_FP16", 48000, 3


class FakePerch(_Fake, M.PerchModel):
    name, sample_rate, chunk_duration = "perch_v2_fp16", 32000, 5


def make_engine(conf=None):
    e = E.BirdEngine.__new__(E.BirdEngine)
    e.conf = dict(conf or {})
    e._read_birdnet_conf = lambda: e.conf
    e.config = {"station": {"latitude": 50.0, "longitude": 5.0}, "audio": {},
                "detection": {"birdnet_confidence": .65, "perch_confidence": .25,
                              "perch_min_margin": 0, "overlap": .5, "sensitivity": 1.0,
                              "perch_standalone_confidence": .85,
                              "birdnet_echo_confidence": .15}}
    e._throttle_last, e._throttle_dropped = {}, 0
    e._quality_acc, e._quality_lock = defaultdict(int), threading.Lock()
    e._listening_acc = {}
    e._agreement_acc = defaultdict(int)
    e._db_lock = threading.Lock()
    e._analysis_lock, e._second_lock = threading.Lock(), threading.Lock()
    e._shutdown_event, e.shutdown = threading.Event(), False
    e.names = {}
    e._dog_quiet, e._yamnet, e._filter_error = deque(maxlen=8), None, None
    e._started, e._settings_error, e._conf_mtime = 0, None, 0
    e._seconds, e._infer = {}, {}
    e.base_dir = e.models_dir = tempfile.mkdtemp()
    e.primary_model = FakeBirdNET([[(MERLE, .9)]])
    e.secondary_model = e._secondary_params = None
    e._secondary_queue = e._secondary_thread = None
    e._get_user_species_lists = lambda: {"include": set(), "exclude": set()}
    e.db = E.init_db(os.path.join(tempfile.mkdtemp(), "birds.db"))
    return e


def run(e, model, seconds=45, when=DAWN, **kw):
    sr = model.sample_rate
    return e._analyze_with_model(model, WAV, when, when.isocalendar()[1], "t",
                                 raw_sig=np.zeros(sr * seconds, dtype="float32"),
                                 raw_sr=sr, **kw)


def rows(e):
    return e.db.execute("SELECT Time, Sci_Name, Confidence, Model FROM detections "
                        "ORDER BY Time").fetchall()


class Merging(unittest.TestCase):
    def test_continuous_song_is_one_row_with_best_score(self):
        e = make_engine()
        run(e, FakeBirdNET([[(MERLE, .7)], [(MERLE, .7)], [(MERLE, .93)], [(MERLE, .8)]]))
        got = rows(e)
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0][:3], ("05:00:05", MERLE, .93))

    def test_long_silence_starts_a_new_bout(self):
        e = make_engine()
        run(e, FakeBirdNET([[(MERLE, .9)]] + [[]] * 9 + [[(MERLE, .9)]] + [[]]))
        self.assertEqual(len(rows(e)), 2)

    def test_two_species_stay_separate(self):
        e = make_engine()
        run(e, FakeBirdNET([[(MERLE, .9), (PIE, .8)]]))
        self.assertEqual({r[1] for r in rows(e)}, {MERLE, PIE})

    def test_negative_gap_restores_one_row_per_window(self):
        e = make_engine({"DETECTION_MERGE_GAP_SECONDS": "-1"})
        run(e, FakeBirdNET([[(MERLE, .9)]]))
        self.assertGreater(len(rows(e)), 15)


class ThrottleAndDualConfirm(unittest.TestCase):
    def test_rejected_perch_does_not_arm_the_cooldown(self):
        e = make_engine(THROTTLE)
        run(e, FakePerch([[(MERLE, .5), (PIE, .1)]]), primary_dets=[])
        self.assertEqual(rows(e), [])
        run(e, FakeBirdNET([[(MERLE, .9)]]), when=DAWN + datetime.timedelta(seconds=45))
        self.assertEqual(len(rows(e)), 1)

    def test_throttled_birdnet_still_confirms_perch(self):
        e = make_engine(THROTTLE)
        run(e, FakeBirdNET([[(MERLE, .9)]]))
        later = DAWN + datetime.timedelta(seconds=45)
        dets = run(e, FakeBirdNET([[(MERLE, .9)]]), when=later, echo_threshold=.15)
        self.assertTrue(dets and all(d["_echo_only"] for d in dets))
        run(e, FakePerch([[(MERLE, .5), (PIE, .1)]]), when=later, primary_dets=dets)
        self.assertEqual(sum(r[3].startswith("perch") for r in rows(e)), 1)

    def test_a_recording_that_comes_back_is_not_a_repetition(self):
        # Its rows could not be written (disk full): the same moments again.
        e = make_engine(THROTTLE)
        self.assertFalse(e._should_throttle("Merle", .8, now=1000, model="m"))
        self.assertFalse(e._should_throttle("Merle", .8, now=1000, model="m"))
        self.assertTrue(e._should_throttle("Merle", .8, now=1030, model="m"))

    def test_cooldown_follows_recording_time(self):
        e = make_engine(THROTTLE)
        for minutes in (0, 10, 20):   # processed back to back, recorded apart
            run(e, FakeBirdNET([[(MERLE, .9)]]), when=DAWN + datetime.timedelta(minutes=minutes))
        self.assertEqual(len(rows(e)), 3)

    def test_rejections_reach_the_database(self):
        e = make_engine()
        run(e, FakePerch([[(MERLE, .5), (PIE, .1)]]), seconds=5, primary_dets=[])
        e._quality_flush()
        n = e.db.execute("SELECT cross_confirm_rejected FROM quality_events").fetchone()[0]
        self.assertEqual(n, 1)


    def test_agreement_reaches_the_database(self):
        e = make_engine()
        echo = run(e, FakeBirdNET([[(MERLE, .4)]]), echo_threshold=.15)
        run(e, FakePerch([[(MERLE, .5), (PIE, .1)]]), seconds=5, primary_dets=echo)
        run(e, FakePerch([[(PIE, .95), (MERLE, .1)]]), seconds=5, primary_dets=echo)
        e._quality_flush()
        e._quality_flush()   # nothing left: nothing counted twice
        got = {r[0]: r[1:] for r in e.db.execute(
            "SELECT Sci_Name, confirmed, unconfirmed, sure_heard, sure_alone FROM quality_agreement")}
        self.assertEqual(got[MERLE], (1, 0, 0, 0))
        self.assertEqual(got[PIE], (0, 0, 0, 1))

    def test_birdnet_is_checked_by_perch(self):
        """Each BirdNET row, never its echoes; decisions unchanged."""
        e = make_engine()
        perch = FakePerch([[(MERLE, .3), (PIE, .2)]])
        perch.knows = lambda sci: sci != "Corvus monedula"
        base = [{"sci_name": s, "_start": a, "_stop": a + 3} for s, a in
                ((MERLE, 0.0), (PIE, 0.0), ("Strix aluco", 0.0), ("Corvus monedula", 0.0), (MERLE, 90.0))]
        run(e, perch, seconds=5, primary_dets=[], birdnet_rows=base)
        self.assertEqual(rows(e), [], "0.3 without an echo is still refused")
        e._quality_flush()
        got = {r[0]: r[1:] for r in e.db.execute("SELECT Sci_Name, bn_heard, bn_faint, bn_alone FROM quality_agreement")}
        self.assertEqual(got[MERLE], (1, 0, 0), "the one at 90 s was not analysed by Perch")
        self.assertEqual(got[PIE], (0, 1, 0))
        self.assertEqual(got["Strix aluco"], (0, 0, 1))
        self.assertNotIn("Corvus monedula", got, "Perch has no name for it: it cannot disagree")


class SettingsJournal(unittest.TestCase):
    def test_written_once_then_on_change(self):
        import json
        e = make_engine(THROTTLE)
        stamp = iter(f"2026-12-23 10:00:0{i}" for i in range(9))
        def note():
            return E.note_engine_settings(e.db, next(stamp), e._settings_snapshot())
        self.assertEqual(note(), [])
        self.assertIsNone(note(), "nothing changed, nothing written")
        e.config["detection"]["birdnet_confidence"] = .7
        self.assertEqual(note(), ["birdnet_confidence"])
        got = e.db.execute("SELECT Kind, Changed, Settings FROM engine_settings ORDER BY At").fetchall()
        self.assertEqual([g[0] for g in got], ["start", "change"])
        self.assertEqual(json.loads(got[1][2])["birdnet_confidence"], .7)

    def test_second_model_and_its_rules(self):
        e = make_engine()
        self.assertIsNone(e._settings_snapshot()["perch_confidence"])
        e.secondary_model = FakePerch([[]])
        e.config["detection"]["dual_confirm_enabled"] = 1
        s = e._settings_snapshot()
        self.assertEqual((s["secondary"], s["perch_confidence"], s["perch_standalone"]), ("perch_v2_fp16", .25, .85))

    def test_an_older_table_gets_the_new_counters(self):
        import sqlite3
        p = os.path.join(tempfile.mkdtemp(), "birds.db")
        E.init_db(p).close()
        db = sqlite3.connect(p)
        db.execute("DROP TABLE quality_agreement")
        db.execute("CREATE TABLE quality_agreement (Date TEXT, Sci_Name TEXT, confirmed INTEGER DEFAULT 0, unconfirmed INTEGER "
                   "DEFAULT 0, sure_heard INTEGER DEFAULT 0, sure_alone INTEGER DEFAULT 0, PRIMARY KEY (Date, Sci_Name))")
        db.execute("INSERT INTO quality_agreement VALUES ('2026-12-23', 'Turdus merula', 3, 1, 0, 0)")
        db.commit(); db.close()
        db = E.init_db(p)
        self.assertEqual(db.execute("SELECT confirmed, bn_heard FROM quality_agreement").fetchone(), (3, 0))


class PerchNames(unittest.TestCase):
    SYN = {"Corvus monedula": "Coloeus monedula", "Acanthis cabaret": "Acanthis flammea",
           "Acanthis hornemanni": "Acanthis flammea", "Turdus merula": "Turdus merulus"}

    def test_same_bird_same_name(self):
        perch = ["Coloeus monedula", "Acanthis flammea", "Turdus merula", "Turdus merulus", "Pica pica"]
        birdnet = ["Corvus monedula", "Acanthis cabaret", "Acanthis hornemanni", "Turdus merula", "Pica pica"]
        self.assertEqual(M.birdnet_names(perch, birdnet, self.SYN), {"Coloeus monedula": "Corvus monedula"},
                         "one name for two birds, or a name both know: left alone")

    def test_the_file_is_found(self):
        self.assertEqual(M.load_synonyms()["Corvus monedula"], "Coloeus monedula")


class Calendar(unittest.TestCase):
    def test_four_weeks_per_month(self):
        d = datetime.date
        self.assertEqual(E.birdnet_week(d(2026, 1, 1)), 1)
        self.assertEqual(E.birdnet_week(d(2026, 9, 26)), 36)
        self.assertEqual(E.birdnet_week(d(2026, 12, 31)), 48)

    def test_model_gets_birdnet_week_db_keeps_iso(self):
        e, m = make_engine(), FakeBirdNET([[(MERLE, .9)]])
        run(e, m, when=datetime.datetime(2026, 9, 26, 6, 0))
        self.assertEqual(m.asked[2], 36)
        self.assertEqual(e.db.execute("SELECT Week FROM detections").fetchone()[0], 39)


class DashboardKeys(unittest.TestCase):
    """Every setting below is written by the dashboard into birdnet.conf."""
    def test_position_and_birdweather_id_are_used(self):
        e = make_engine()
        e.config["station"] = {"latitude": 0.0, "longitude": 0.0}
        self.assertFalse(e._has_location())
        e._overlay_station({"LATITUDE": "50.6", "LONGITUDE": "5.5", "BIRDWEATHER_ID": "abc"})
        self.assertEqual(e.config["station"]["latitude"], 50.6)
        self.assertEqual(e.config["birdweather"], {"station_id": "abc", "enabled": True})
        e._overlay_station({"BIRDWEATHER_ID": ""})
        self.assertFalse(e.config["birdweather"]["enabled"])

    def test_birdweather_token_is_not_replaced_by_the_public_number(self):
        e = make_engine()
        e.config["birdweather"] = {"station_id": "tok3n", "enabled": True}
        for value in ("1234", "other", ""):
            e._overlay_station({"BIRDWEATHER_ID": value})
            self.assertEqual(e.config["birdweather"], {"station_id": "tok3n", "enabled": True})
        e.config["birdweather"] = {}
        e._overlay_station({"BIRDWEATHER_ID": "1234"})
        self.assertFalse(e.config["birdweather"]["enabled"])

    def test_zero_position_never_overrides_a_real_one(self):
        e = make_engine()
        e._overlay_station({"LATITUDE": "0.0000", "LONGITUDE": "0.0000"})
        self.assertEqual(e.config["station"]["latitude"], 50.0)

    def test_analysis_waits_for_a_position(self):
        e = make_engine()
        e.config["station"] = {"latitude": 0.0, "longitude": 0.0}
        e.config["audio"]["incoming_dir"] = tempfile.mkdtemp()
        threading.Timer(.05, lambda: e.conf.update(LATITUDE="50.6", LONGITUDE="5.5")).start()
        self.assertTrue(e.wait_for_location(poll_s=.1))


class LiveSettings(unittest.TestCase):
    """Saved settings apply without a restart, and the status tells the truth."""

    def setUp(self):
        self.status = os.path.join(tempfile.mkdtemp(), "status.json")
        fake = types.ModuleType("yamnet_filter")
        fake.YAMNetFilter = lambda *a: "yamnet"
        fake.find_default_paths = lambda d: (d, None)
        self.yamnet = fake
        for p in (mock.patch.dict(os.environ, {"BIRDENGINE_STATUS": self.status}),
                  mock.patch.dict(sys.modules, {"yamnet_filter": fake})):
            p.start()
            self.addCleanup(p.stop)

    def engine(self, conf):
        e = make_engine({"MODEL": "birdnet", "DUAL_MODEL_ENABLED": "0", **conf})
        e._primary_params = ("birdnet", 1.0, .03, 2)
        return e

    def apply(self, e, **conf):
        e.conf.update(conf)
        e._check_model_change()
        with open(self.status) as f:
            return json.load(f)

    def test_voice_filter_switches_on_and_off(self):
        e = self.engine({})
        self.assertFalse(self.apply(e)["privacy"])
        st = self.apply(e, PRIVACY_FILTER_ENABLED="1", PRIVACY_FILTER_THRESHOLD="0.3")
        self.assertTrue(st["privacy"])
        self.assertFalse(st["dog"])
        self.assertEqual(e.privacy_threshold, .3)
        self.assertFalse(self.apply(e, PRIVACY_FILTER_ENABLED="0")["privacy"])

    def test_voice_filter_is_never_reported_on_without_its_model(self):
        def missing(*_):
            raise FileNotFoundError("yamnet.tflite")
        self.yamnet.YAMNetFilter = missing
        st = self.apply(self.engine({}), PRIVACY_FILTER_ENABLED="1")
        self.assertFalse(st["privacy"])
        self.assertIn("yamnet.tflite", st["filter_error"])

    def test_second_model_can_be_switched_off_and_on_again(self):
        e = self.engine({})
        with mock.patch.object(E, "get_model", lambda n, *a: FakePerch([[(PIE, .9)]])):
            for _ in range(2):
                st = self.apply(e, DUAL_MODEL_ENABLED="1", SECONDARY_MODEL="perch_v2_fp16")
                self.assertEqual(st["secondary"]["name"], "perch_v2_fp16")
                # Switched off with a file still waiting: the worker must survive.
                e.conf["DUAL_MODEL_ENABLED"] = "0"
                e._check_model_change()
                e._secondary_queue.put((WAV, DAWN, 22, np.zeros(10, "float32"), 32000, None, []))
                e._secondary_queue.join()
                self.assertTrue(e._secondary_thread.is_alive())
        self.assertIsNone(self.apply(e)["secondary"])

    def test_a_model_that_does_not_load_leaves_the_other_settings_working(self):
        def get_model(name, *_):
            raise FileNotFoundError(name)
        e = self.engine({})
        with mock.patch.object(E, "get_model", get_model):
            st = self.apply(e, MODEL="absent", PRIVACY_FILTER_ENABLED="1")
        self.assertEqual(st["primary"]["name"], FakeBirdNET.name)
        self.assertIn("absent", st["error"])
        self.assertTrue(st["privacy"])


class AfterABark(unittest.TestCase):
    def test_only_the_delay_is_ignored_and_only_on_that_microphone(self):
        e = make_engine()
        t0 = DAWN.timestamp()
        e._dog_quiet.append((None, t0, t0 + 15))
        starts = lambda src: [d["_start"] for d in run(e, FakeBirdNET([[(MERLE, .9)]]), source=src)]
        self.assertEqual(min(starts(None)), 15.0)
        self.assertEqual(min(starts("garden")), 0.0)

    def test_a_late_second_model_keeps_what_came_before_the_bark(self):
        e = make_engine()
        end = DAWN.timestamp() + 45
        e._dog_quiet.append((None, end, end + 15))
        self.assertEqual(run(e, FakePerch([[(MERLE, .9)]]))[0]["_start"], 0.0)


class Models(unittest.TestCase):
    def test_missing_model_is_a_configuration_error(self):
        with self.assertRaises(FileNotFoundError):
            M.create_interpreter("/nonexistent/perch_v2_int8.tflite")

    def test_a_missing_model_is_none_for_the_check(self):
        with mock.patch.object(S.locate, "models_dirs", lambda: []):
            self.assertIsNone(S.Models({})("perch_v2_original"))

    def test_a_folder_without_labels_is_passed_over(self):
        a, b = tempfile.mkdtemp(), tempfile.mkdtemp()
        for d in (a, b):
            open(os.path.join(d, "BirdNET_X.tflite"), "w").close()

        def get_model(name, d, **_):
            if d == a:
                raise FileNotFoundError("labels")
            return d
        with mock.patch.object(S.locate, "models_dirs", lambda: [a, b]), mock.patch.object(M, "get_model", get_model):
            self.assertEqual(S.locate.load_model("BirdNET_X"), b)


class ListeningJournal(unittest.TestCase):
    def test_levels(self):
        sr, t = 48000, np.arange(48000 * 6) / 48000
        tone = lambda hz, a: (a * np.sin(2 * np.pi * hz * t)).astype(np.float32)
        noise, hum = E.background_levels(tone(4000, 0.1), sr)
        self.assertAlmostEqual(noise, -23.0, delta=0.5)      # a sine of 0.1: -23 dBFS
        self.assertLess(hum, -80)
        noise, hum = E.background_levels(tone(50, 0.1), sr)
        self.assertAlmostEqual(hum, -23.0, delta=0.5)
        self.assertLess(noise, -80)
        self.assertAlmostEqual(E.background_levels(tone(60, 0.1), sr)[1], -23.0, delta=0.5)
        # A song during half of the recording does not raise the background.
        song = np.where(t < 3, tone(4000, 0.1), 0).astype(np.float32) + tone(5000, 0.001)
        self.assertLess(E.background_levels(song, sr)[0], -60)
        for bad in (None, np.zeros(10, np.float32)):
            self.assertIsNone(E.background_levels(bad, sr))
        self.assertEqual(E.background_levels(np.zeros(sr * 2, np.float32), sr), (-120.0, -120.0))
        self.assertEqual(len(E.background_levels(tone(4000, 0.1)[:44100 * 5], 44100)), 2)

    def test_hours_are_those_of_the_recordings(self):
        e = make_engine()
        at = lambda h, m: datetime.datetime(2026, 12, 28, h, m)
        e._listened(at(9, 59), None, seconds=45, levels=(-80, -40))
        e._listened(at(9, 0), None, seconds=45, levels=(-70, -42))
        e._listened(at(10, 0), "garden", dropped=45)
        e._listening_flush()
        e._listened(at(9, 30), None, seconds=45, levels=None)
        e._listening_flush(); e._listening_flush()
        rows = e.db.execute("SELECT Date, Hour, Source, seconds, dropped, files, noise_sum, hum_sum FROM listening_hours ORDER BY Hour").fetchall()
        self.assertEqual([tuple(r) for r in rows], [("2026-12-28", 9, "", 135, 0, 2, -150, -82), ("2026-12-28", 10, "garden", 0, 45, 0, 0, 0)])

    def test_nothing_is_lost_when_the_database_is_busy(self):
        e = make_engine()
        when = datetime.datetime(2026, 12, 28, 9, 0)
        e._listened(when, None, seconds=45, levels=(-80, -40))
        with mock.patch.object(E, "upsert_listening", side_effect=OSError("busy")):
            e._listening_flush()
        e._listened(when, None, seconds=45)
        self.assertEqual(e._listening_acc[("2026-12-28", 9, "")]["seconds"], 90)
        self.assertEqual(e._listening_acc[("2026-12-28", 9, "")]["files"], 1)


class BestStart(unittest.TestCase):
    def test_begins_where_the_species_is_heard(self):
        sr = 8000
        t = np.arange(12 * sr) / sr
        tone = np.sin(2 * np.pi * 1000 * t).astype(np.float32)
        late = np.where((t >= 7) & (t < 7.4), tone, 0).astype(np.float32)
        r = S.locate.best_start(HearsBetween(), late, "Turdus merula")
        self.assertTrue(r["start"] <= 7 and r["start"] + 3 >= 7.4, r)
        self.assertEqual(S.locate.best_start(HearsBetween(), late * 0, "Turdus merula")["start"], 0.0)
        # The earliest of several, and a recording shorter than a window.
        self.assertEqual(S.locate.best_start(HearsBetween(), tone, "Turdus merula")["start"], 0.0)
        self.assertEqual(S.locate.best_start(HearsBetween(), tone[:2 * sr], "Turdus merula")["start"], 0.0)


class HearsBetween:
    """Names the species when the sound of 3 to 3.3 s of the clip is there."""
    name, sample_rate, chunk_duration = "BirdNET", 8000, 3

    def __init__(self, tone=1000.0):
        self.tone, self.calls = tone, 0

    def predict(self, chunk):
        self.calls += 1
        t = np.arange(len(chunk)) / self.sample_rate
        amp = np.abs(np.convolve(chunk * np.exp(-2j * np.pi * self.tone * t), np.ones(800) / 800, "valid")).max()
        return [("Turdus merula", 0.9 if amp > 0.05 else 0.01)]


class WhereTheModelHeard(unittest.TestCase):
    SR = 8000

    def clip(self, at=3.0, seconds=6):
        rng = np.random.default_rng(3)
        x = 0.02 * rng.standard_normal(self.SR * seconds)
        x[int(self.SR * 4.2):int(self.SR * 4.4)] += 0.3 * rng.standard_normal(int(self.SR * 4.4) - int(self.SR * 4.2))  # a gust, louder
        if at is not None:
            i = int(at * self.SR)
            x[i:i + 2400] += 0.3 * np.sin(2 * np.pi * 1000 * np.arange(2400) / self.SR)
        return x.astype("float32")

    def test_the_call_not_the_loudest_moment(self):
        r = S.locate.locate(HearsBetween(), self.clip(), "Turdus merula", 1.5)
        self.assertTrue(r["found"])
        self.assertLess(r["t0"], 3.1)
        self.assertGreater(r["t1"], 3.2)
        self.assertLess(r["t1"], 4.2)

    def test_nothing_heard_again_is_said(self):
        r = S.locate.locate(HearsBetween(), self.clip(at=None), "Turdus merula", 1.5)
        self.assertEqual((r["found"], "t0" in r), (False, False))

    def test_batch_one_model_at_a_time_and_one_bad_clip_does_not_stop(self):
        import io
        import json as J
        loaded = []

        def load(name, sens):
            loaded.append(name)
            return HearsBetween() if name != "gone" else None

        def decode(path, sr):
            if path == "bad":
                raise ValueError("unreadable")
            return self.clip()
        qs = [("a", "ok", "P"), ("b", "bad", "P"), ("c", "ok", "P"), ("d", "ok", "gone")]
        lines = [J.dumps({"file": f, "clip": c, "sci": "Turdus merula", "model": m, "offset": 9}) for f, c, m in qs] + [""]
        out = io.StringIO()
        with mock.patch.object(S.locate, "load_model", load), mock.patch.object(S.locate, "decode", decode):
            S.locate.batch(1.0, lines, out)
        r = [J.loads(x) for x in out.getvalue().splitlines()]
        self.assertEqual([x["file"] for x in r], ["a", "b", "c", "d"])
        self.assertEqual(loaded, ["P", "gone"])
        self.assertTrue(r[0]["found"] and r[2]["found"])
        self.assertEqual((r[1]["error"], r[3]["error"]), ("ValueError", "no_model"))

    def test_window_start(self):
        w = S.locate.window_start
        self.assertEqual([w(8, 9, 5), w(6.5, 0, 5), w(4.5, 1, 3), w(8, 0, 5), w(6, 40, 5), w(6, 12, 3)], [1.5, 0, 1.5, 1.5, 1.5, 1.5])
        self.assertEqual(w(5.5, 1, 3), 1.0)

    def test_window_written_in_the_clip(self):
        import tempfile
        with tempfile.NamedTemporaryFile(suffix=".mp3") as f:
            f.write(b"ID3\x04\0\0\0\0\0\x20TXXX\0\0\0\x1d\0\0\x03birdash_window\x006.000-11.000\0" + b"\xff" * 500)
            f.flush()
            self.assertEqual(S.locate.window_start(11, 12, 5, f.name), 6.0)
        self.assertEqual(S.locate.window_start(8, 9, 5, "/nowhere.mp3"), 1.5, "no tag: the length tells")

    def test_the_check_compares_the_same_model_with_itself(self):
        import sqlite3
        db = sqlite3.connect(":memory:")
        db.executescript("""CREATE TABLE detections (Date, Time, Com_Name, Sci_Name, Confidence, Model, File_Name);
          CREATE TABLE detection_bbox_v1 (file_name TEXT PRIMARY KEY, t_min_s, t_max_s, f_min_hz, f_max_hz, peak_t_s, peak_energy, snr_estimate, truncated, algorithm_version, created_at);
          CREATE TABLE detection_stability_v1 (file_name TEXT PRIMARY KEY, recentered_confidence, ratio_to_original, stability_status, algorithm_version, inference_ms, created_at);""")
        f = "Merle_noir-55-2026-12-23-birdnet-10:00:00.mp3"
        db.execute("INSERT INTO detections VALUES ('2026-12-23','10:00:12','Merle noir','Turdus merula',0.55,'BirdNET',?)", (f,))
        asked = []
        with mock.patch.object(S.locate, "decode", lambda *a: self.clip()), mock.patch.object(S.Path, "exists", lambda p: True):
            r = S.check_one(lambda name: asked.append(name) or HearsBetween(), db, f)
        self.assertEqual((asked, r["stability_status"]), (["BirdNET"], "stable"))
        self.assertAlmostEqual(r["ratio_to_original"], 1.0)
        self.assertEqual(db.execute("SELECT algorithm_version FROM detection_bbox_v1").fetchone()[0], "model_v1")
        self.assertEqual(db.execute("SELECT algorithm_version FROM detection_stability_v1").fetchone()[0], "stability_v2")


class OldDatabase(unittest.TestCase):
    def test_a_database_of_birdnet_pi_gets_its_model_column(self):
        import sqlite3
        import db as D
        p = os.path.join(tempfile.mkdtemp(), "birds.db")
        c = sqlite3.connect(p)
        c.execute("""CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT,
          Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL)""")
        c.execute("INSERT INTO detections VALUES ('2024-01-01','08:00:00','Turdus merula','Merle noir',.9,0,0,.7,1,1,0,'a.mp3')")
        c.commit(); c.close()
        conn = D.init_db(p)
        self.assertEqual(conn.execute("SELECT Model FROM detections").fetchone()[0], "BirdNET")
        self.assertTrue(D.write_detection(conn, dict(date="2026-12-23", time="10:00:00", sci_name="Turdus merula", com_name="Merle noir", confidence=.9, lat=0, lon=0,
            cutoff=.5, week=52, sens=1, overlap=0, file_name="b.mp3", model="BirdNET", source=None)))


class Privacy(unittest.TestCase):
    def test_whole_recording_is_covered(self):
        from yamnet_filter import YAMNetFilter, YAMNET_WINDOW
        f, seen = YAMNetFilter.__new__(YAMNetFilter), []
        f._classify_window = lambda w: (seen.append((w[0], w[-1])), np.zeros(521, "float32"))[1]
        x = np.arange(16000 * 45, dtype="float32")
        f.classify_chunk(x, 16000)
        self.assertEqual(seen[0][0], 0)
        self.assertEqual(seen[-1][1], x[-1])
        for (_, end), (start, _) in zip(seen, seen[1:]):
            self.assertLessEqual(start, end + 1)
        self.assertEqual(len(seen), -(-len(x) // YAMNET_WINDOW))


class OneAnalysisAtATime(unittest.TestCase):
    """The watcher and the main loop both hand recordings over: the model
    must never see two at once (TFLite: "reference to internal data")."""

    def test_two_threads_never_overlap(self):
        e = make_engine()
        busy, worst, lock = [0], [0], threading.Lock()

        def slow(path):
            with lock:
                busy[0] += 1
                worst[0] = max(worst[0], busy[0])
            threading.Event().wait(0.05)
            with lock:
                busy[0] -= 1

        e._process_file = slow
        threads = [threading.Thread(target=e.process_file, args=(f"f{i}.wav",)) for i in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(worst[0], 1)

    def test_lock_is_created_with_the_engine(self):
        src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "engine.py")).read()
        self.assertIn("self._analysis_lock = threading.Lock()", src)


if __name__ == "__main__":
    unittest.main()
