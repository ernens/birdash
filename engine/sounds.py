"""Clips the database names, and the files on the disk.

A clip can be missing for good (deleted by BirdNET-Pi to make room) or for a
while: a USB disk that is not mounted, a database restored before its sounds.
Until 1.158.0 its name was erased within minutes in both cases, and nothing
could bring it back. Its name now moves from File_Name to Audio_Missing, so
the pages leave the row alone as before, and returns when the file does.
"""
import datetime
import json
import logging
import os
import time

log = logging.getLogger("birdengine")

FORGET_S = 30 * 86400      # then they are taken as gone for good
MANY = 200      # missing at once: more than ordinary cleaning, worth telling
BATCH = 500     # rows per transaction: detections are written meanwhile
FILE = "sounds-missing.json"


def _clips_of(day_dir):
    """Names of the clips of one day; None when the folder cannot be read."""
    names = set()
    try:
        for sp in os.scandir(day_dir):
            if sp.is_dir():
                names.update(f for f in os.listdir(sp.path) if f.endswith(".mp3"))
    except FileNotFoundError:
        return names
    except OSError as e:
        log.warning("[sounds] cannot read %s: %s", day_dir, e)
        return None
    return names


def check_sounds(conn, lock, songs_root, stopping=lambda: False, today=None):
    """Marks the clips not found and unmarks those that are back.

    Today is left out: its clips are being cut. Returns {"lost", "back",
    "away"} (away: missing in all, those deleted on purpose left out), or None
    when nothing could be said, e.g. without the folder of the recordings.
    """
    if not os.path.isdir(songs_root):
        return None
    today = today or datetime.date.today().strftime("%Y-%m-%d")
    with lock:
        days = [r[0] for r in conn.execute(
            "SELECT DISTINCT Date FROM detections WHERE Date < ?"
            " AND (File_Name != '' OR Audio_Missing IS NOT NULL) ORDER BY Date", (today,)).fetchall()]
    lost = back = away = 0
    for day in days:
        if stopping():
            return None
        there = _clips_of(os.path.join(songs_root, str(day)))
        if there is None:
            continue
        with lock:
            rows = conn.execute(
                "SELECT rowid, File_Name, Audio_Missing, Audio_Purged_At FROM detections"
                " WHERE Date = ? AND (File_Name != '' OR Audio_Missing IS NOT NULL)", (day,)).fetchall()
        gone = [(i, purged) for i, name, _m, purged in rows if name and name not in there]
        found = [i for i, name, missing, _p in rows if not name and missing in there]
        away += sum(1 for _i, name, missing, purged in rows if not name and purged is None and missing not in there)
        try:
            for i in range(0, len(gone), BATCH):
                _update(conn, lock, "SET Audio_Missing = File_Name, File_Name = '' WHERE rowid = ? AND File_Name != ''",
                        [g[0] for g in gone[i:i + BATCH]])
            for i in range(0, len(found), BATCH):
                _update(conn, lock, "SET File_Name = Audio_Missing, Audio_Missing = NULL"
                                    " WHERE rowid = ? AND Audio_Missing IS NOT NULL AND File_Name = ''", found[i:i + BATCH])
        except Exception as e:
            log.warning("[sounds] %s not updated: %s", day, e)
            continue
        lost += sum(1 for _i, purged in gone if purged is None)
        back += len(found)
    away += lost
    if lost or back:
        log.info("[sounds] %d clip(s) not found, %d back, %d missing in all", lost, back, away)
    return {"lost": lost, "back": back, "away": away}


def _update(conn, lock, sql, ids):
    with lock:
        try:
            conn.executemany("UPDATE detections " + sql, [(i,) for i in ids])
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def note_missing(res, config_dir):
    """Tells the dashboard when many clips went missing at once.

    config/sounds-missing.json: {"at", "lost", "away", "back"}; removed once
    they are back, or after a month. Returns True while it stands.
    """
    path = os.path.join(config_dir, FILE)
    try:
        with open(path) as f:
            now = json.load(f)
    except (OSError, ValueError):
        now = None
    if res["lost"] >= MANY:
        now = {"at": int(time.time()), "lost": res["lost"], "back": 0, "before": res["away"] - res["lost"]}
    elif now:
        now["back"] = now.get("back", 0) + res["back"]
    if not now:
        return False
    # The clips missing before the event may never come back: do not wait for them.
    now["away"] = max(0, res["away"] - now.get("before", 0))
    try:
        if now["away"] < MANY or time.time() - now["at"] > FORGET_S:
            os.unlink(path)
            return False
        with open(path + ".tmp", "w") as f:
            json.dump(now, f)
        os.replace(path + ".tmp", path)
    except OSError as e:
        log.debug("[sounds] %s", e)
    return True
