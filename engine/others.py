#!/usr/bin/env python3
"""What else a song could be: each model listens again to the part of a clip
that was analysed, and says which other species it hears.

Reads one JSON object on the standard input:
    {clip, offset, chunk, sci, date, models: [names], lat, lon, sf, sf3, sens}
`offset`: seconds from the start of the recording to the window; `chunk`: length
of that window; `sci`: the species proposed first, left out of the answers.
Prints {"models": [{"name", "heard": [[species, score], ...]}, ...]}: only the
species expected at this place this week, MIN and above, best first. A model
that is not here or cannot be read is left out.

One model in memory at a time. Asked by server/lib/other-birds.js when a person
says that a song is another bird; nobody has to follow what it answers.
"""

import datetime
import json
import sys

import locate

MIN = 0.1
MOST = 5


def birdnet_week(date):
    """48 weeks a year, as in engine.py."""
    return (date.month - 1) * 4 + min(4, (date.day - 1) // 7 + 1)


def around(audio, centre_s, model):
    """A window of this model's length centred there, kept inside the clip."""
    room = len(audio) / model.sample_rate - model.chunk_duration
    return locate.window(audio, min(max(0.0, centre_s - model.chunk_duration / 2), max(0.0, room)), model)


def others(model, audio, centre_s, sci, place):
    """[[species, score]] besides `sci`. place: (lat, lon, week) or None."""
    expected = set(model.get_species_list(*place)) if place else set()
    out = []
    for name, p in model.predict(around(audio, centre_s, model)):
        if p < MIN:
            break
        if name != sci and (not expected or name in expected):
            out.append([name, round(float(p), 4)])
    return out[:MOST]


def answer(q):
    week = birdnet_week(datetime.date.fromisoformat(q["date"]))
    place = (q["lat"], q["lon"], week) if q.get("lat") is not None and q.get("lon") is not None else None
    said = []
    for name in q["models"]:
        model = None        # the one before leaves the memory first
        try:
            model = locate.load_model(name, q.get("sens", 1.0), sf_thresh=q.get("sf", 0.03), sf_thresh_v3=q.get("sf3", 0.1))
            if model is None:
                continue
            audio = locate.decode(q["clip"], model.sample_rate)
            start = locate.window_start(len(audio) / model.sample_rate, float(q["offset"]), q["chunk"], q["clip"])
            said.append({"name": name, "heard": others(model, audio, start + q["chunk"] / 2, q["sci"], place)})
        except Exception as e:  # one model that fails does not silence the others
            print(f"{name}: {type(e).__name__}: {e}", file=sys.stderr)
    return {"models": said}


if __name__ == "__main__":
    print(json.dumps(answer(json.load(sys.stdin))))
