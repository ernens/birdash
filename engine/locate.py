#!/usr/bin/env python3
"""Where in a clip the model heard its species, and what happens when the
analysed window is centred on that moment.

The model is asked again, one second at a time: that second is left as it is
and the rest of the window is replaced by the steady noise of the clip. The
second in which it still names the species is where the call is. Looking for
the loudest moment instead was right one time out of two: wind and traffic
are louder than most birds.

    locate.py <clip> <scientific name> <model> <offset, s> [<sensitivity>]

`offset` is how far into its recording the window began.

    locate.py --batch [<sensitivity>]    # a list on the standard input: batch()

    locate.py --best <clip> <scientific name>    # where to begin: best_start()

prints one JSON line: see locate(). Used by the dashboard, on request
(server/routes/refinement.js), and by the recentring check (stability.py).
"""

import json
import os
import subprocess
import sys

import numpy as np

from clips import MARGIN_S, tagged_window

HALF_S = 0.5          # half of the second that is left
STEP_S = 0.5          # first pass; the best place is then refined by half
MIN_HEARD = 0.2       # below, the model does not name the species again
MIN_SHARE = 0.5       # share of the score one second must keep


def decode(path, sr):
    p = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1",
                        "-ar", str(sr), "-f", "f32le", "-"],
                       capture_output=True, check=True, timeout=30)
    return np.frombuffer(p.stdout, dtype=np.float32).copy()


def score(model, chunk, sci_name):
    return next((float(p) for name, p in model.predict(chunk) if name == sci_name), 0.0)


def window(audio, start_s, model):
    """The samples the model listens to from start_s, padded when short."""
    n = int(model.sample_rate * model.chunk_duration)
    i = max(0, int(start_s * model.sample_rate))
    w = audio[i:i + n]
    return np.pad(w, (0, n - len(w)))


def steady_noise(w, sr, nfft=1024):
    """Noise with the usual level of `w` at each frequency, and nothing else."""
    hop, win = nfft // 2, np.hanning(nfft + 1)[:-1]
    frames = np.lib.stride_tricks.sliding_window_view(w, nfft)[::hop]
    level = np.median(np.abs(np.fft.rfft(frames * win, axis=1)), axis=0)
    rng = np.random.default_rng(1)
    out = np.zeros(len(w) + nfft, dtype=np.float64)
    for i in range(0, len(w), hop):
        phase = np.exp(2j * np.pi * rng.random(len(level)))
        out[i:i + nfft] += np.fft.irfft(level * phase, nfft) * win
    # Random phases overlap less well than the sound did.
    out = out[:len(w)] * np.sqrt(1 / 0.75)
    return out.astype(np.float32)


def locate(model, audio, sci_name, start_s):
    """{found, heard, share, t0, t1}: seconds in the clip, `heard` the score of
    the whole window, `share` what one second keeps of it. found is False when
    the species is not named again, or when no single second is enough (a long
    drumming, a distant flock)."""
    sr, length = model.sample_rate, model.chunk_duration
    w = window(audio, start_s, model)
    end = min(length, len(audio) / sr - start_s)     # nothing past the clip
    heard = score(model, w, sci_name)
    res = {"found": False, "heard": round(heard, 4), "share": 0.0}
    if heard < MIN_HEARD or end < 2 * HALF_S:
        return res
    noise, t = steady_noise(w, sr), np.arange(len(w)) / sr

    def kept(at):
        g = np.clip((HALF_S + 0.03 - np.abs(t - at)) / 0.06, 0, 1).astype(np.float32)
        return score(model, w * g + noise * (1 - g), sci_name)

    tried = {float(at): kept(at) for at in np.arange(HALF_S, end - HALF_S + 1e-6, STEP_S)}
    best = max(tried, key=tried.get)
    for at in (best - STEP_S / 2, best + STEP_S / 2):
        if HALF_S <= at <= end - HALF_S:
            tried[at] = kept(at)
    # Several places are as good: the middle of the longest run of them.
    top = max(tried.values())
    order = sorted(tried)
    runs, run = [], []
    for at in order:
        if tried[at] >= 0.9 * top:
            run.append(at)
        elif run:
            runs.append(run)
            run = []
    if run:
        runs.append(run)
    run = max(runs, key=len)
    best = run[len(run) // 2]
    res["share"] = round(top / heard, 3)
    if top < MIN_SHARE * heard:
        return res
    res.update(found=True, t0=round(start_s + best - HALF_S, 3), t1=round(start_s + best + HALF_S, 3))
    return res


def recentred(model, audio, sci_name, centre_s):
    """Score of a window of the same length centred on centre_s, kept inside
    the clip: silence added at an edge is something the model never hears."""
    room = len(audio) / model.sample_rate - model.chunk_duration
    return score(model, window(audio, min(max(0.0, centre_s - model.chunk_duration / 2), max(0.0, room)), model), sci_name)


def best_start(model, audio, sci_name, step_s=1.5):
    """{start, heard}: where the species is best heard in a recording of any
    length, the earliest place when several are as good. 0 when the model does
    not name it: the recording may still be the right one."""
    end = max(0.0, len(audio) / model.sample_rate - model.chunk_duration)
    heard = {float(at): score(model, window(audio, at, model), sci_name) for at in np.arange(0, end + 1e-6, step_s)}
    top = max(heard.values())
    if top < MIN_HEARD:
        return {"start": 0.0, "heard": round(top, 4)}
    return {"start": min(at for at, p in heard.items() if p >= 0.9 * top), "heard": round(top, 4)}


def window_start(duration_s, offset_s, chunk_s, clip=None):
    """Where the analysed window begins in a clip: as written in it, or from its
    length for those made before 1.143.0. The engine cut 1.5 s on each side
    of it, less at the edges of the recording. Rows of the first versions carry
    the time of the recording, not of the window: the length of the clip then
    tells them apart."""
    tag = tagged_window(clip) if clip else None
    if tag:
        return tag[0]
    for s in (min(MARGIN_S, max(0.0, offset_s)), MARGIN_S):
        if abs(duration_s - s - chunk_s - MARGIN_S) < 0.2:
            return s
    return MARGIN_S if duration_s > MARGIN_S + 1 else 0.0


def models_dirs():
    here = os.path.dirname(os.path.abspath(__file__))
    return [d for d in (os.path.join(here, "models"),
                        os.path.expanduser("~/birdengine/models")) if os.path.isdir(d)]


def load_model(name, sensitivity=1.0, **thresholds):
    """The model that made the detection, or the BirdNET that ships with the
    repository for an old or unknown BirdNET name. None when it is not here."""
    from models import BirdNETModel, family, get_model
    names = [name] if name else []
    if family(name) == "birdnet":
        names.append(BirdNETModel._FP16)
    for n in names:
        for d in models_dirs():
            # A legacy install keeps the labels in ~/birdengine/models only,
            # while the repository ships the BirdNET model without them.
            try:
                if os.path.exists(os.path.join(d, f"{n}.tflite")):
                    return get_model(n, d, sensitivity=sensitivity, **thresholds)
            except FileNotFoundError:
                continue
    return None


def batch(sensitivity, lines, out):
    """One JSON line per clip in ({file, clip, sci, model, offset}), one out:
    the answer of locate() with `file`, or an error. Clips of one model follow
    each other: only one model is in memory at a time."""
    loaded, model = None, None
    for line in lines:
        if not line.strip():
            continue
        q = json.loads(line)
        try:
            if q["model"] != loaded:
                model, loaded = None, q["model"]
                model = load_model(loaded, sensitivity)
            if model is None:
                r = {"error": "no_model"}
            else:
                audio = decode(q["clip"], model.sample_rate)
                start = window_start(len(audio) / model.sample_rate, float(q["offset"]), model.chunk_duration, q["clip"])
                r = locate(model, audio, q["sci"], start)
        except Exception as e:  # one unreadable clip does not stop the others
            r = {"error": type(e).__name__}
        out.write(json.dumps({"file": q["file"], **r}) + "\n")
        out.flush()


def main():
    if sys.argv[1:2] == ["--batch"]:
        batch(float(sys.argv[2]) if len(sys.argv) > 2 else 1.0, sys.stdin, sys.stdout)
        return 0
    if sys.argv[1:2] == ["--best"]:
        model = load_model("BirdNET")
        print(json.dumps(best_start(model, decode(sys.argv[2], model.sample_rate), sys.argv[3]) if model else {"error": "no_model"}))
        return 0
    path, sci_name, name, offset = sys.argv[1:5]
    model = load_model(name, float(sys.argv[5]) if len(sys.argv) > 5 else 1.0)
    if model is None:
        print(json.dumps({"error": "no_model"}))
        return 0
    audio = decode(path, model.sample_rate)
    start = window_start(len(audio) / model.sample_rate, float(offset), model.chunk_duration, path)
    print(json.dumps(locate(model, audio, sci_name, start)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
