#!/usr/bin/env python3
"""Regression tests for the December 2026 audit.

Run: python engine/test_audit_fixes.py

They cover the seams the unit tests missed: merging + throttle + dual-confirm
in sequence, the keys written by the dashboard vs the keys read by the engine,
and the calendar / taxonomy conversions. Models are faked; no TFLite needed.
"""

import datetime
import os
import sys
import tempfile
import threading
import unittest
from collections import defaultdict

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
    e._db_lock = threading.Lock()
    e._shutdown_event, e.shutdown = threading.Event(), False
    e.perch_ebird_filter, e.names = False, {}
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


class Taxonomy(unittest.TestCase):
    def test_wren_and_jackdaw_pass_the_ebird_filter(self):
        got = E.expand_with_synonyms({"Nannus troglodytes", "Coloeus monedula"},
                                     E.load_taxonomy_synonyms())
        self.assertIn("Troglodytes troglodytes", got)
        self.assertIn("Corvus monedula", got)


class Models(unittest.TestCase):
    def test_missing_model_is_a_configuration_error(self):
        with self.assertRaises(FileNotFoundError):
            M.create_interpreter("/nonexistent/perch_v2_int8.tflite")

    def test_stability_worker_exits_78_without_model(self):
        saved, S._ENGINE_DIRS = S._ENGINE_DIRS, []
        argv, sys.argv = sys.argv, ["stability.py"]
        try:
            self.assertEqual(S.main(), 78)
        finally:
            S._ENGINE_DIRS, sys.argv = saved, argv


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


if __name__ == "__main__":
    unittest.main()
