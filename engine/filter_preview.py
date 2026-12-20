#!/usr/bin/env python3
"""Spectrograms of a recording before and after the sound cleaning.

Usage: filter_preview.py <wav_path> <json_settings>
Outputs JSON: {"before": "data:image/png;base64,...", "after": "...", "start": s, "seconds": s}

The whole recording goes through the engine's own apply_filters(), then the
liveliest passage is drawn: what is shown is what the models receive.
"""
import base64
import io
import json
import sys

import numpy as np
import soundfile as sf
import matplotlib
matplotlib.use("Agg")
from matplotlib.colors import LinearSegmentedColormap
import matplotlib.pyplot as plt
from scipy.signal import stft

from audio import apply_filters

# ── Plasma colormap matching bird-shared.js buildColorLUT() ──────────────
_PLASMA_STOPS = [
    (0.00, (0, 0, 0)),
    (0.10, (20, 0, 50)),
    (0.25, (80, 0, 100)),
    (0.42, (180, 20, 80)),
    (0.58, (230, 70, 20)),
    (0.75, (255, 155, 0)),
    (0.90, (255, 230, 70)),
    (1.00, (255, 255, 255)),
]

_CMAP = LinearSegmentedColormap.from_list("birdash_plasma", [
    (pos, (r / 255, g / 255, b / 255)) for pos, (r, g, b) in _PLASMA_STOPS
], N=256)

MAX_HZ = 16000
SECONDS = 12
N_FFT, HOP = 1024, 512


def spectrum(samples, sr):
    """(times, dB matrix) of a signal, up to MAX_HZ."""
    f, t, z = stft(samples, fs=sr, nperseg=N_FFT, noverlap=N_FFT - HOP)
    return t, 20 * np.log10(np.abs(z[f <= MAX_HZ]) + 1e-10)


def liveliest(samples, sr):
    """Start, in seconds, of the passage with the most going on where birds sing."""
    f, t, z = stft(samples, fs=sr, nperseg=N_FFT, noverlap=N_FFT - HOP)
    level = np.log10((np.abs(z[(f >= 1500) & (f <= 9000)]) ** 2).sum(axis=0) + 1e-12)
    width = int(SECONDS * sr / HOP)
    if len(level) <= width:
        return 0.0
    activity = np.convolve(np.abs(level - np.median(level)), np.ones(width), "valid")
    return float(t[int(np.argmax(activity))])


def png(t, db, vmin, vmax, width=720, height=300, dpi=96):
    fig, ax = plt.subplots(figsize=(width / dpi, height / dpi), dpi=dpi)
    ax.imshow(db, aspect="auto", origin="lower", cmap=_CMAP, vmin=vmin, vmax=vmax,
              interpolation="antialiased", extent=[0, t[-1], 0, MAX_HZ / 1000])
    ax.set_ylabel("kHz", fontsize=8)
    ax.set_xlabel("s", fontsize=8)
    ax.tick_params(labelsize=7)
    fig.tight_layout(pad=0.3)
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=dpi)
    plt.close(fig)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def main():
    raw, sr = sf.read(sys.argv[1], dtype="float32", always_2d=False)
    if raw.ndim > 1:
        raw = raw.mean(axis=1)
    # The even volume would only make the second picture brighter or darker.
    settings = {**json.loads(sys.argv[2]), "rms_normalize": False}
    cleaned = apply_filters(raw, sr, settings)

    start = liveliest(raw, sr)
    part = slice(int(start * sr), int((start + SECONDS) * sr))
    t, before = spectrum(raw[part], sr)
    _, after = spectrum(cleaned[part], sr)
    # Same scale for both, taken from the untouched sound.
    vmin, vmax = np.percentile(before, [5, 99.7])
    vmax = max(vmax, vmin + 1)
    json.dump({"before": png(t, before, vmin, vmax), "after": png(t, after, vmin, vmax),
               "start": round(start, 1), "seconds": round(len(raw[part]) / sr, 1)}, sys.stdout)


if __name__ == "__main__":
    main()
