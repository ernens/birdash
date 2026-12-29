"""BirdEngine — MP3 clip extraction, and a spectrogram picture on request.

The pages draw their spectrograms from the sound. The picture (<clip>.mp3.png)
is only made with SPECTRO_IMAGES=1 in birdnet.conf: it takes several times the
room of the sound and 0.4 s per detection on a Pi 5.
"""

import logging
import os
import re
import subprocess

import numpy as np
import soundfile as sf

log = logging.getLogger("birdengine")

# A short clip (CLIP_LENGTH=short): the analysed window and this much around it.
MARGIN_S = 1.5
# A long one (CLIP_LENGTH=15): what a person needs to recognise a bird that
# calls again. The bird comes soon after the start: nobody waits for it.
LONG_S = 15.0
LEAD_S = 3.0          # before the window
MAX_LEAD_S = 6.0      # the same when the end of the recording leaves room for less after it

# Where the window lies in the clip, written in the file itself (ID3 tag):
# "birdash_window" then "3.000-8.000". The clips made before 1.143.0 have no
# tag: their length tells (locate.window_start, modelWindow in bird-shared.js).
WINDOW_TAG = "birdash_window"
_WINDOW = re.compile(WINDOW_TAG.encode() + rb"\0(\d+\.\d+)-(\d+\.\d+)")


def clip_span(start, stop, total, long=False):
    """(begin, end) of the clip in its recording, for a window start-stop."""
    if not long:
        return max(0.0, start - MARGIN_S), min(total, stop + MARGIN_S)
    begin = max(0.0, start - LEAD_S)
    end = min(total, begin + LONG_S)
    return max(0.0, min(begin, max(end - LONG_S, start - MAX_LEAD_S))), end


def tagged_window(path):
    """(start, end) of the analysed window in a clip, s; None without a tag."""
    try:
        with open(path, "rb") as f:
            m = _WINDOW.search(f.read(1024))
    except OSError:
        return None
    return (float(m[1]), float(m[2])) if m else None


def cut_clip(wav_path, start, stop, out_path, long=False):
    """Cut the clip of a window out of its recording. Returns ffmpeg's result.

    48 kHz since 1.143.0. At 24 kHz nothing was left above 12 kHz, and BirdNET
    listening again to the clip gave a score 0.14 away from the first one, on
    average, against 0.03 now; the bit rate, so the size of a second, is the same.
    """
    begin, end = clip_span(start, stop, sf.info(wav_path).duration, long)
    return subprocess.run(
        ["ffmpeg", "-y", "-i", wav_path, "-ss", f"{begin:.3f}", "-to", f"{end:.3f}",
         "-ac", "1", "-ar", "48000", "-b:a", "128k",
         "-metadata", f"{WINDOW_TAG}={start - begin:.3f}-{min(stop, end) - begin:.3f}",
         "-loglevel", "error", out_path],
        capture_output=True, text=True, timeout=30)


def _generate_clip_spectrogram(audio_path, png_path, width=940, height=611):
    """Generate a spectrogram PNG matching the dashboard plasma colormap.

    Uses percentile 5%-99.5% normalization and 0-12 kHz range,
    identical to bird-shared.js renderSpectrogram().
    """
    from matplotlib.colors import LinearSegmentedColormap
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from scipy.signal import stft as scipy_stft

    plasma_stops = [
        (0.00, (0, 0, 0)), (0.10, (20, 0, 50)), (0.25, (80, 0, 100)),
        (0.42, (180, 20, 80)), (0.58, (230, 70, 20)), (0.75, (255, 155, 0)),
        (0.90, (255, 230, 70)), (1.00, (255, 255, 255)),
    ]
    cmap = LinearSegmentedColormap.from_list("birdash_plasma", [
        (pos, (r / 255, g / 255, b / 255)) for pos, (r, g, b) in plasma_stops
    ], N=256)

    sig, sr = sf.read(audio_path, dtype="float32", always_2d=False)
    if sig.ndim > 1:
        sig = sig.mean(axis=1)

    f, t, Zxx = scipy_stft(sig, fs=sr, nperseg=1024, noverlap=768)
    mag_db = 20 * np.log10(np.abs(Zxx) + 1e-10)

    max_hz = 12000
    max_bin = int(max_hz / (sr / 2) * len(f))
    mag_db = mag_db[:max_bin, :]

    flat = mag_db.ravel().copy()
    flat.sort()
    vmin = flat[int(len(flat) * 0.05)]
    vmax = flat[int(len(flat) * 0.995)]
    if vmax <= vmin:
        vmax = vmin + 1

    max_bin = int(max_hz / (sr / 2) * len(f))
    mag_db = mag_db[:max_bin, :]

    dpi = 96
    fig, ax = plt.subplots(1, 1, figsize=(width / dpi, height / dpi), dpi=dpi)
    ax.imshow(mag_db, aspect="auto", origin="lower", cmap=cmap,
              vmin=vmin, vmax=vmax, interpolation="nearest")
    ax.axis("off")
    fig.subplots_adjust(left=0, right=1, top=1, bottom=0)
    fig.savefig(png_path, dpi=dpi, bbox_inches="tight", pad_inches=0)
    plt.close(fig)


def extract_clip(wav_path, det, config):
    """Extract an audio clip for a detection and store locally.

    Uses det["file_name"] as the clip filename (already set by the caller).
    Stored:  ~/BirdSongs/Extracted/By_Date/YYYY-MM-DD/Espece/
    """
    com_name_safe = det["com_name"].replace("'", "").replace(" ", "_")
    clip_name = det["file_name"]
    local_dir = os.path.join(
        os.path.expanduser("~"), "BirdSongs", "Extracted", "By_Date",
        det["date"], com_name_safe)
    os.makedirs(local_dir, exist_ok=True)

    start = det.get("_start", 0)
    stop = det.get("_stop", start + 3)

    mp3_path = os.path.join(local_dir, clip_name)
    png_path = mp3_path + ".png"

    def _cleanup_empty():
        # ffmpeg can leave a 0-byte file behind when it crashes mid-write
        # (OOM killer on Pi 3, SD card I/O contention, broken pipe). Don't
        # leave that around — the dashboard would just show "Erreur de
        # décodage audio" and the entry would never self-heal.
        for p in (mp3_path, png_path):
            try:
                if os.path.exists(p) and os.path.getsize(p) == 0:
                    os.unlink(p)
            except OSError:
                pass

    try:
        # Extract MP3 clip
        result = cut_clip(wav_path, start, stop, mp3_path, config.get("long_clips", False))
        if result.returncode != 0:
            log.error("ffmpeg extract failed: %s", result.stderr.strip())
            _cleanup_empty()
            return None
        # Defensive: on slow / contended I/O, ffmpeg sometimes returns 0 but
        # writes nothing measurable. Treat that as a failure too.
        try:
            if os.path.getsize(mp3_path) == 0:
                log.warning("ffmpeg produced empty MP3 for %s — discarding", clip_name)
                _cleanup_empty()
                return None
        except OSError:
            return None

        if config.get("spectro_images"):
            try:
                _generate_clip_spectrogram(mp3_path, png_path)
            except Exception as e:
                log.warning("Spectrogram generation failed: %s", e)

        _cleanup_empty()  # In case the spectrogram step left a 0-byte PNG
        return clip_name
    except subprocess.TimeoutExpired:
        log.error("ffmpeg timeout (>30s) extracting %s — likely SD-card I/O saturation", clip_name)
        _cleanup_empty()
        return None
    except Exception as e:
        log.error("Extract clip error: %s", e)
        _cleanup_empty()
        return None
