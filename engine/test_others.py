"""What else the models hear in a song (others.py)."""

import os
import sys
import unittest
from unittest import mock

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import others  # noqa: E402


class Model:
    sample_rate = 100

    def __init__(self, said, seconds=3, expected=()):
        self.said, self.chunk_duration, self.expected, self.got = said, seconds, list(expected), []

    def predict(self, chunk):
        self.got.append((len(chunk), float(chunk[0])))
        return self.said

    def get_species_list(self, *place):
        self.place = place
        return self.expected


SAID = [("Passer montanus", .64), ("Passer domesticus", .6), ("Struthio camelus", .5), ("Parus major", .1), ("Pica pica", .09)]


class Others(unittest.TestCase):
    def test_the_rest_expected_here_and_heard_enough(self):
        audio = np.arange(1500, dtype=np.float32)       # 15 s
        m = Model(SAID, 5, ["Passer domesticus", "Parus major", "Pica pica"])
        self.assertEqual(others.others(m, audio, 5.5, "Passer montanus", (50, 4, 48)), [["Passer domesticus", .6], ["Parus major", .1]])
        self.assertEqual((m.got, m.place), ([(500, 300.0)], (50, 4, 48)), "5 s centred on 5.5 s")
        # Without a place, nothing is left out; near an edge, the window stays in the clip.
        self.assertEqual(len(others.others(m, audio, 14.9, "Pica pica", None)), 4)
        self.assertEqual(m.got[-1], (500, 1000.0))

    def test_one_model_that_fails_does_not_silence_the_others(self):
        good = Model(SAID)

        def load(name, sens, **thresholds):
            if name == "broken":
                raise RuntimeError("no")
            return good if name == "good" else None
        q = {"clip": "x.mp3", "offset": 12, "chunk": 5, "sci": "Passer montanus", "date": "2026-12-29", "models": ["broken", "gone", "good"], "lat": 50, "lon": 4}
        with mock.patch.object(others.locate, "load_model", load), mock.patch.object(others.locate, "decode", lambda p, sr: np.zeros(800, np.float32)), mock.patch("sys.stderr"):
            r = others.answer(q)
        self.assertEqual([m["name"] for m in r["models"]], ["good"])
        self.assertEqual(good.place, (50, 4, 48))

    def test_the_week_is_that_of_the_engine(self):
        import datetime
        self.assertEqual([others.birdnet_week(datetime.date(2026, *d)) for d in ((1, 1), (1, 31), (5, 14), (12, 31))], [1, 4, 18, 48])


if __name__ == "__main__":
    unittest.main()
