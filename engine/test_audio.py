"""Sound cleaning (Settings > Audio). Run: python engine/test_audio.py"""
import os
import sys
import unittest

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from audio import apply_filters  # noqa: E402

SR = 48000
T = np.arange(SR * 2) / SR


def tone(hz, level=0.1):
    return (level * np.sin(2 * np.pi * hz * T)).astype(np.float32)


def level(sig):
    return float(np.sqrt(np.mean(sig[SR // 2:] ** 2)))


class SoundCleaning(unittest.TestCase):
    def test_nothing_asked_nothing_changed(self):
        sig = tone(3000)
        np.testing.assert_array_equal(apply_filters(sig, SR, {}), sig)

    def test_low_and_high_cuts(self):
        cfg = {"highpass_enabled": True, "highpass_cutoff_hz": 200, "lowpass_enabled": True, "lowpass_cutoff_hz": 8000}
        kept = level(apply_filters(tone(3000), SR, cfg)) / level(tone(3000))
        self.assertAlmostEqual(kept, 1, delta=0.05)
        for hz in (50, 16000):
            self.assertLess(level(apply_filters(tone(hz), SR, cfg)), 0.1 * level(tone(hz)))

    def test_even_volume(self):
        for loud in (0.001, 0.5):
            out = apply_filters(tone(3000, loud), SR, {"rms_normalize": True, "rms_target": 0.05})
            self.assertAlmostEqual(level(out), 0.05, delta=0.002)

    def test_silence_stays_silent(self):
        out = apply_filters(np.zeros(SR, dtype=np.float32), SR, {"rms_normalize": True})
        self.assertEqual(float(np.abs(out).max()), 0)

    def test_settings_of_older_versions_are_ignored(self):
        sig = tone(3000)
        np.testing.assert_array_equal(apply_filters(sig, SR, {"noise_profile_enabled": True, "noise_profile_path": "gone.wav", "channel_strategy": "vote"}), sig)


if __name__ == "__main__":
    unittest.main()
