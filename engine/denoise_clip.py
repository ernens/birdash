#!/usr/bin/env python3
"""Advanced cleaning of one detection clip, for listening in the dashboard.

Usage: denoise_clip.py <clip_path> <strength 0.2..1>
Writes a 16-bit WAV of the cleaned clip to stdout. Nothing is written to disk.

noisereduce in non-stationary mode: the noise profile follows the clip over
time (wind gusts, a passing car), unlike the quick cleaning done in the
browser, which takes one profile from the quietest moments.
"""
import io
import sys

import numpy as np
import soundfile as sf
import noisereduce as nr


def main():
    path, strength = sys.argv[1], float(sys.argv[2])
    if not 0.2 <= strength <= 1.0:
        raise SystemExit("strength must be between 0.2 and 1")
    y, sr = sf.read(path, dtype="float32", always_2d=False)
    if y.ndim > 1:
        y = y.mean(axis=1)
    out = nr.reduce_noise(y=y, sr=sr, stationary=False, prop_decrease=strength,
                          n_fft=1024, hop_length=256).astype(np.float32)
    peak = float(np.max(np.abs(out))) if out.size else 0.0
    if peak > 0.999:                      # never clip on the way out
        out *= 0.999 / peak
    buf = io.BytesIO()
    sf.write(buf, out, sr, format="WAV", subtype="PCM_16")
    sys.stdout.buffer.write(buf.getvalue())


if __name__ == "__main__":
    main()
