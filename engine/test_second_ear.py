"""Does another detector hear the same bird? The windows, the order, the failures."""
import unittest
import numpy as np
import second_ear


class Model:
    sample_rate, chunk_duration = 10, 3

    def __init__(self, at=None, score=0.9):
        self.at, self.score, self.asked = at, score, 0

    def predict(self, w):
        self.asked += 1
        assert len(w) == 30
        return [("Corvus corax", self.score if self.at is not None and self.at in w else 0.02), ("Corvus corone", 0.6)]


class SecondEar(unittest.TestCase):
    def test_the_whole_clip_is_heard(self):
        late = np.arange(80, dtype=np.float32)
        m = Model(at=79)
        self.assertEqual(second_ear.loudest(m, late, "Corvus corax"), 0.9)
        self.assertEqual(m.asked, 6)                       # 0 to 5 s, the last one at the very end
        self.assertEqual(second_ear.loudest(Model(), np.zeros(12, np.float32), "Corvus corax"), 0.02)   # shorter than a window

    def test_stops_at_the_first_who_hears_it(self):
        first, second = Model(at=5), Model(at=5)
        models = {"a": first, "b": second}
        out = second_ear.listen([{"id": 1, "clip": "x", "sci": "Corvus corax"}], ["a", "gone", "b"], 1.0,
                                load=lambda n, s: models.get(n), decode=lambda p, sr: np.arange(80, dtype=np.float32))
        self.assertEqual(out, [{"id": 1, "heard": 0.9, "by": "a"}])
        self.assertEqual(second.asked, 0)

    def test_nobody_to_ask_says_nothing(self):
        self.assertEqual(second_ear.listen([{"id": 1, "clip": "x", "sci": "S"}], ["gone"], 1.0, load=lambda n, s: None), [])

    def test_an_unreadable_clip_is_not_an_answer(self):
        def decode(p, sr):
            if p == "bad":
                raise ValueError
            return np.zeros(80, np.float32)
        out = second_ear.listen([{"id": 1, "clip": "bad", "sci": "S"}, {"id": 2, "clip": "ok", "sci": "Corvus corax"}], ["a"], 1.0,
                                load=lambda n, s: Model(), decode=decode)
        self.assertEqual(out, [{"id": 1, "error": "ValueError"}, {"id": 2, "heard": 0.02, "by": "a"}])


if __name__ == "__main__":
    unittest.main()
