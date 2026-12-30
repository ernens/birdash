#!/usr/bin/env python3
"""Does another detector hear the same bird? Each model given listens to whole
clips and says how surely it hears the species there, wherever in the clip.

    second_ear.py SENSITIVITY MODEL [MODEL ...]
Reads one JSON object a line: {id, clip, sci}. Prints one a line, once every
model has listened: {id, heard, by}, the best score and the model that gave it,
or {id, error}. A clip one model hears well enough (SURE) is not given to the
next. A model that is not here is left out; without any, nothing is printed.

One model in memory at a time. Asked by server/lib/set-aside.js.
"""

import json
import sys

import locate

SURE = 0.5
STEP_S = 1.0


def loudest(model, audio, sci):
    """Best score of the species over the clip, a window every second."""
    room = max(0.0, len(audio) / model.sample_rate - model.chunk_duration)
    best, at = 0.0, 0.0
    while True:
        best = max(best, locate.score(model, locate.window(audio, min(at, room), model), sci))
        if best >= SURE or at >= room:
            return best
        at += STEP_S


def listen(asked, names, sensitivity, load=None, decode=None):
    load, decode = load or locate.load_model, decode or locate.decode
    out, listened = {q["id"]: {"id": q["id"], "heard": 0.0, "by": ""} for q in asked}, 0
    for name in names:
        model = None        # the one before leaves the memory first
        try:
            model = load(name, sensitivity)
        except Exception as e:
            print(f"{name}: {type(e).__name__}: {e}", file=sys.stderr)
        if model is None:
            continue
        listened += 1
        for q in asked:
            r = out[q["id"]]
            if "error" in r or r["heard"] >= SURE:
                continue
            try:
                heard = loudest(model, decode(q["clip"], model.sample_rate), q["sci"])
                if heard >= r["heard"]:
                    r.update(heard=round(heard, 4), by=name)
            except Exception as e:  # one unreadable clip does not stop the others
                out[q["id"]] = {"id": q["id"], "error": type(e).__name__}
    return list(out.values()) if listened else []


if __name__ == "__main__":
    for answer in listen([json.loads(x) for x in sys.stdin if x.strip()], sys.argv[2:], float(sys.argv[1])):
        print(json.dumps(answer))
