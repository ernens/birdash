#!/usr/bin/env python3
"""BirdNET V3: names, birds only, geographic model, pairs, trial, installation.

Run: python engine/test_birdnet_v3.py
No model file is needed: the interpreters are scripted.
"""

import csv
import datetime
import hashlib
import json
import os
import sys
import tempfile
import types
import unittest
from unittest import mock

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine as E
import get_birdnet_v3 as G
import locate
import models as M
import trial as T
from test_audit_fixes import DAWN, MERLE, PIE, FakeBirdNET, FakePerch, make_engine, rows, run

WREN, DAW = "Troglodytes troglodytes", "Corvus monedula"
V3 = M.BirdNET3Model.name


class FakeV3(FakeBirdNET):
    name, family, sample_rate = V3, "birdnet3", 32000

    def knows(self, _sci):
        return True


# ix, id, name, group — a cricket and a chainsaw sit among the birds, as in the real file
CLASSES = [("BN1", "Nannus troglodytes", "Aves", "Troglodyte mignon"), ("BN2", "Roeseliana roeselii", "Insecta", "Decticelle"),
           ("BN3", "Turdus merula", "Aves", "Merle noir"), ("", "Chainsaw", "Anthropogenic", ""),
           ("BN4", "Bubo virginianus", "Aves", "Grand-duc d'Amérique"), ("BN9", "Cyanopsitta spixii", "Aves", "Ara de Spix")]


class Scripted:
    """An interpreter that answers what the test says."""
    scores = np.zeros(len(CLASSES), dtype="float32")
    places = np.zeros(4, dtype="float32")
    asked = []

    def __init__(self, path):
        self.geo = M.GEOMODEL in path

    def get_input_details(self):
        return [{"index": 0}]

    def get_output_details(self):
        return [{"index": 1, "shape": [1, 4]}] if self.geo else [
            {"index": 7, "shape": [1, 1280]}, {"index": 1, "shape": [1, len(CLASSES)]}]

    def resize_tensor_input(self, *_a):
        pass
    allocate_tensors = invoke = lambda self: None

    def set_tensor(self, _i, x):
        Scripted.asked.append((self.geo, x.copy()))

    def get_tensor(self, _i):
        return np.array([Scripted.places if self.geo else Scripted.scores])


def models_dir():
    d = tempfile.mkdtemp()
    with open(os.path.join(d, f"{V3}_Labels.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["ix", "birdnet_id", "scientific_name", "common_name", "taxon_group", "common_name_en", "common_name_fr"])
        for i, (ident, sci, group, fr) in enumerate(CLASSES):
            w.writerow([i, ident, sci, sci, group, "", fr])
    with open(os.path.join(d, f"{M.GEOMODEL}_Labels.txt"), "w") as f:
        f.write("BN3\tTurdus merula\tx\nBN4\tBubo virginianus\tx\nBN1\tNannus troglodytes\tx\nBN2\tRoeseliana roeselii\tx\n")
    return d


def build(**kw):
    with mock.patch.object(M, "create_interpreter", lambda p, **_k: Scripted(p)):
        return M.get_model(V3, models_dir(), **kw)


class Interpreters(unittest.TestCase):
    def test_the_length_of_the_sound_is_given_before_anything_is_prepared(self):
        # ai-edge-litert 2.2 and later refuse to prepare the 1 sample V3's file says.
        size = [1]

        class Strict:
            def __init__(self, **_k): size[0] = 1
            def get_input_details(self): return [{"index": 5}]
            def resize_tensor_input(self, i, shape): size[0] = shape[1] if i == 5 else 0
            def allocate_tensors(self):
                if size[0] < 1537:
                    raise RuntimeError("MirrorPad paddings must be no greater than the input dimension size")

        module = types.ModuleType("ai_edge_litert.interpreter")
        module.Interpreter = Strict
        with mock.patch.dict(sys.modules, {"ai_edge_litert": types.ModuleType("ai_edge_litert"), "ai_edge_litert.interpreter": module}):
            M.create_interpreter(__file__, 2, input_shape=[1, 96000])
            self.assertEqual(size[0], 96000)
            with self.assertRaises(RuntimeError):
                M.create_interpreter(__file__)
        with mock.patch.object(M, "create_interpreter", side_effect=lambda p, **k: asked.append(k.get("input_shape")) or Scripted(p)):
            asked = []
            M.get_model(V3, models_dir())
        self.assertEqual(asked[0], [1, 96000])


class Names(unittest.TestCase):
    def test_the_table(self):
        t = M.birdnet3_names()
        self.assertEqual(t["Nannus troglodytes"], WREN)
        self.assertEqual(t["Coloeus monedula"], DAW)
        self.assertEqual(len(set(t.values())), len(t), "one stored name, one bird")
        self.assertFalse(set(t) & set(t.values()), "a name is never both renamed and a target")
        self.assertTrue(all(len(n.split()) == 2 for pair in t.items() for n in pair))

    def test_families(self):
        for name, kind in ((V3, "birdnet3"), ("BirdNET+_V3.0_Global_12K_FP16", "birdnet3"), ("perch_v2_fp16", "perch"),
                           ("BirdNET_GLOBAL_6K_V2.4_Model_FP16", "birdnet"), ("BirdNET_6K_GLOBAL_MODEL", "birdnet"), (None, "birdnet")):
            self.assertEqual(M.family(name), kind, name)


class Model(unittest.TestCase):
    def setUp(self):
        self.m = build()
        Scripted.scores = np.array([.8, .99, .3, .95, .6, .1], dtype="float32")
        Scripted.places = np.array([.9, .02, .5, .9], dtype="float32")
        self.sound = np.ones(96000, dtype="float32")

    def test_only_birds_under_their_stored_name(self):
        said = self.m.predict(self.sound)
        self.assertEqual([s for s, _ in said], [WREN, "Bubo virginianus", MERLE, "Cyanopsitta spixii"])
        self.assertAlmostEqual(said[0][1], .8, places=5)
        self.assertTrue(self.m.knows(WREN) and not self.m.knows("Nannus troglodytes"))

    def test_silence_is_not_a_bird(self):
        self.assertEqual(self.m.predict(np.zeros(96000, dtype="float32")), [])

    def test_place_and_week(self):
        self.assertEqual(set(self.m.get_species_list(49.7, 5.7, 48)), {WREN, MERLE},
                         "the owl is not from here, and the macaw has no line")
        n = len(Scripted.asked)
        self.m.get_species_list(49.7, 5.7, 48)
        self.assertEqual(len(Scripted.asked), n, "asked once a week, not at each recording")

    def test_its_own_threshold(self):
        self.assertIn("Bubo virginianus", build(sf_thresh=.5, sf_thresh_v3=.01).get_species_list(49.7, 5.7, 48))

    def test_not_without_its_geographic_model(self):
        d = models_dir()
        def only_audio(p, **_k):
            if M.GEOMODEL in p:
                raise FileNotFoundError(2, "missing", p)
            return Scripted(p)
        with mock.patch.object(M, "create_interpreter", only_audio), self.assertRaises(FileNotFoundError):
            M.get_model(V3, d)


class Pairs(unittest.TestCase):
    def engine(self, first, second, on=1, **det):
        e = make_engine()
        e.primary_model, e.secondary_model = first, second
        e.config["detection"].update(dual_confirm_enabled=on, **det)
        return e

    def test_who_checks_whom(self):
        b, v, p = FakeBirdNET([[]]), FakeV3([[]]), FakePerch([[]])
        for first, second, rules in ((b, p, (.15, .85)), (v, p, (.5, .85)), (b, v, (.15, .85)), (p, b, None), (v, b, None), (p, v, None), (v, None, None)):
            e = self.engine(first, second)
            self.assertEqual(e._dual_confirm_active(), rules is not None)
            self.assertEqual(e._check_rules(), rules)
            self.assertFalse(self.engine(first, second, on=0)._dual_confirm_active())

    def test_v3_checks_perch_from_its_own_score(self):
        for heard, kept in ((.45, 0), (.55, 1)):
            e = self.engine(FakeV3([[(MERLE, heard)]]), FakePerch([[(MERLE, .5), (PIE, .1)]]))
            echo = run(e, e.primary_model, seconds=5, echo_threshold=e._check_rules()[0])
            run(e, e.secondary_model, seconds=5, primary_dets=echo)
            self.assertEqual(len(rows(e)), kept)

    def test_v24_checks_v3_and_counts_apart(self):
        e = self.engine(FakeBirdNET([[(MERLE, .3)]]), FakeV3([[(MERLE, .7), (PIE, .7), (DAW, .6)]]))
        e.primary_model.get_species_list = e.secondary_model.get_species_list = lambda *_a: [MERLE, PIE, DAW]
        echo = run(e, e.primary_model, seconds=5, echo_threshold=e._check_rules()[0])
        run(e, e.secondary_model, seconds=5, primary_dets=echo)
        self.assertEqual([(r[1], r[3]) for r in rows(e)], [(MERLE, V3)], "the magpie is alone, the jackdaw under 0.65")
        e._quality_flush()
        read = lambda t: {r[0]: r[1:] for r in e.db.execute(f"SELECT Sci_Name, confirmed, unconfirmed FROM {t}")}
        self.assertEqual(read("quality_agreement_v3"), {MERLE: (2, 0), PIE: (0, 2)}, "two windows")
        self.assertEqual(read("quality_agreement"), {}, "Perch said nothing")

    def test_the_journal_only_speaks_of_v3_when_it_is_there(self):
        old = self.engine(FakeBirdNET([[]]), FakePerch([[]]))._settings_snapshot()
        self.assertFalse([k for k in old if "3" in k], "an update is not a change of settings")
        new = self.engine(FakeV3([[]]), FakePerch([[]]))._settings_snapshot()
        self.assertEqual((new["birdnet3_confidence"], new["birdnet3_echo"], new["birdnet_echo"]), (.65, .5, None))


class Trial(unittest.TestCase):
    def setUp(self):
        self.e = make_engine()
        self.home = tempfile.mkdtemp()
        os.environ["HOME"], self.was = self.home, os.environ.get("HOME")
        self.t = T.Trial(self.e)
        self.t._tidied = datetime.date.today()
        self.clips = []
        self.t._clip = lambda p, d: self.clips.append(d["sci_name"]) or "x.mp3"

    def tearDown(self):
        os.environ["HOME"] = self.was or ""

    def listen(self, model):
        with mock.patch.object(T.sf, "read", lambda *_a, **_k: (np.ones(32000 * 5, dtype="float32") * .1, 32000)), \
             mock.patch.object(T, "apply_filters", lambda s, *_a: s), mock.patch.object(T, "load_audio_config", dict):
            self.t.listen(model, "x.wav", DAWN, 22, None, 5.0)

    def test_it_writes_no_detection(self):
        run(self.e, FakeBirdNET([[(MERLE, .9)]]), seconds=5)
        self.e.db.execute("UPDATE detections SET File_Name = 'station.mp3'")
        before, counts = rows(self.e), dict(self.e._quality_acc)
        self.listen(FakeV3([[(MERLE, .8), (PIE, .55)], [(PIE, .4)]]))
        self.assertEqual(rows(self.e), before)
        self.assertEqual(dict(self.e._quality_acc), counts)
        got = self.e.db.execute("SELECT Sci_Name, Confidence, File_Name FROM trial_heard ORDER BY Sci_Name").fetchall()
        self.assertEqual(got, [(PIE, .55, "x.mp3"), (MERLE, .8, "")])
        self.assertEqual(self.clips, [PIE], "the station has the blackbird already")
        self.assertEqual(self.e.db.execute("SELECT Date, Time, Seconds FROM trial_files").fetchall(), [("2026-06-01", "05:00:00", 5.0)])

    def test_the_station_first(self):
        from queue import Queue
        self.e._secondary_queue = Queue()
        self.assertFalse(self.t._station_busy())
        self.e._secondary_queue.put(1)
        self.assertTrue(self.t._station_busy())
        self.t.model = object()
        for i in range(T.WAITING_MAX + 3):
            self.t.put(str(i), DAWN, 22, None, 45)
        self.assertEqual((len(self.t._waiting), self.t.skipped, self.t._waiting[0][0]), (T.WAITING_MAX, 3, "3"))

    def test_settings(self):
        with mock.patch.object(T, "get_model", lambda n, *_a: FakeV3([[]])):
            self.t.apply({"TRIAL_MODEL": V3})
            self.assertEqual(self.t.status()["name"], V3)
            self.e.primary_model = FakeV3([[]])
            self.t.apply({"TRIAL_MODEL": V3})
            self.assertIsNone(self.t.status(), "in service: not run twice")
        self.t.apply({"TRIAL_MODEL": "absent"})
        self.assertIn("error", self.t.status())
        self.t.apply({})
        self.assertIsNone(self.t.status())
        self.t.stop()


class Locate(unittest.TestCase):
    def test_another_birdnet_does_not_answer_for_v3(self):
        asked = []
        with mock.patch.object(M, "get_model", lambda n, *_a, **_k: asked.append(n)), \
             mock.patch.object(locate, "models_dirs", lambda: ["/x"]), mock.patch.object(locate.os.path, "exists", lambda p: V3 not in p):
            self.assertIsNone(locate.load_model(V3))
            self.assertEqual(asked, [])
            locate.load_model("BirdNET_old")
        self.assertEqual(len(asked), 1)


class Install(unittest.TestCase):
    def setUp(self):
        src = models_dir()
        read = lambda n: open(os.path.join(src, n), "rb").read()
        self.bytes = {f"{V3}_Labels.csv": read(f"{V3}_Labels.csv"), f"{V3}.tflite": b"model" * 100}
        self.files = [("u/" + n, n, len(b), hashlib.sha256(b).hexdigest()) for n, b in self.bytes.items()]
        self.dir, self.said = tempfile.mkdtemp(), []
        self.tampered = False
        for name, new in (("say", lambda **k: self.said.append(k)), ("fetch", self.fetch)):
            p = mock.patch.object(G, name, new)
            p.start()
            self.addCleanup(p.stop)

    def fetch(self, url, out, on_bytes):
        b = self.bytes[url[2:]]
        with open(out, "wb") as f:
            f.write(b[:-1] + b"!" if self.tampered and url.endswith("tflite") else b)
        on_bytes(len(b))

    def test_files_then_names(self):
        self.assertEqual(G.install(self.dir, self.files), 0)
        self.assertEqual(self.said[-1], {"ok": True})
        with open(os.path.join(self.dir, M.V3_NAMES_DIR, "labels_fr.json"), encoding="utf-8") as f:
            names = json.load(f)
        self.assertEqual(names[WREN], "Troglodyte mignon")
        self.assertNotIn("Chainsaw", names)
        self.said.clear()
        with mock.patch.object(G, "fetch", side_effect=AssertionError("nothing to fetch")):
            self.assertEqual(G.install(self.dir, self.files), 0)

    def test_a_wrong_file_never_becomes_a_model(self):
        self.tampered = True
        self.assertEqual(G.install(self.dir, self.files), 1)
        self.assertEqual(self.said[-1]["error"], "checksum")
        self.assertFalse([f for f in os.listdir(self.dir) if "tflite" in f or f.endswith(".part")])

    def test_real_list(self):
        self.assertTrue(all(u.startswith("https://") and len(h) == 64 for u, _n, _s, h in G.FILES))
        self.assertEqual(G.FILES[-1][1], f"{V3}.tflite", "the model last")


if __name__ == "__main__":
    unittest.main(verbosity=1)
