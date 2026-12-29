"""Length of the clips, and the place of the analysed window in them."""

import os
import shutil
import sys
import tempfile
import unittest

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clips  # noqa: E402


class Span(unittest.TestCase):
    def test_short(self):
        s = clips.clip_span
        self.assertEqual([s(9, 14, 45), s(0, 3, 45), s(40, 45, 45), s(42.5, 45.5, 45)],
                         [(7.5, 15.5), (0, 4.5), (38.5, 45), (41, 45)])

    def test_long(self):
        def s(a, b, total=45):
            return clips.clip_span(a, b, total, True)
        self.assertEqual([s(9, 14), s(0, 3), s(33, 38)], [(6, 21), (0, 15), (30, 45)])
        # Near the end: a little earlier, but the bird never waits more than 6 s.
        self.assertEqual([s(35, 38), s(40, 45), s(42.5, 45.5)], [(30, 45), (34, 45), (36.5, 45)])
        self.assertEqual([s(3, 6, 9), s(2, 7, 6)], [(0, 9), (0, 6)])       # a short recording
        for a in np.arange(0, 43, .5):
            b, e = s(a, a + 3)
            self.assertTrue(b <= a <= b + clips.MAX_LEAD_S and 8 < e - b <= 15 and e >= min(45, a + 3), (a, b, e))


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg")
class Cut(unittest.TestCase):
    def test_the_window_is_where_the_tag_says(self):
        sr = 48000
        t = np.arange(45 * sr) / sr
        x = 0.001 * np.random.default_rng(1).standard_normal(len(t))
        on = (t >= 41) & (t < 41.5)
        x[on] += 0.3 * np.sin(2 * np.pi * 13500 * t[on])            # above what 24 kHz can hold
        with tempfile.TemporaryDirectory() as d:
            wav, out = os.path.join(d, "a.wav"), os.path.join(d, "a.mp3")
            sf.write(wav, np.column_stack([x, x]), sr)
            for long, start, window in ((True, 40, (6.0, 11.0)), (False, 40, (1.5, 6.5)), (False, 0.5, (0.5, 5.5))):
                self.assertEqual(clips.cut_clip(wav, start, start + 5, out, long).returncode, 0)
                self.assertEqual(clips.tagged_window(out), window)
                if start != 40:
                    continue
                y, r = sf.read(out)
                self.assertEqual((r, y.ndim), (48000, 1))
                loud = np.abs(y).reshape(-1)[:len(y) // 480 * 480].reshape(-1, 480).max(1) > 0.1
                self.assertAlmostEqual(np.argmax(loud) / 100, window[0] + 1, delta=0.06)

    def test_no_tag(self):
        self.assertIsNone(clips.tagged_window("/nowhere.mp3"))
        self.assertIsNone(clips.tagged_window(__file__))


if __name__ == "__main__":
    unittest.main()
