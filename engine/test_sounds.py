#!/usr/bin/env python3
"""Clips not found, and back. Run: python engine/test_sounds.py"""
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db
import sounds

DAYS = [f"2026-05-{d:02d}" for d in range(1, 31)]
TODAY = "2026-06-01"


class SoundsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = os.path.join(self.tmp, "By_Date")
        self.db = db.init_db(os.path.join(self.tmp, "b", "birds.db"))
        self.addCleanup(self.db.close)
        self.names = []
        for day in DAYS + [TODAY]:
            os.makedirs(os.path.join(self.root, day, "Merle_noir"))
            for i in range(10):
                n = f"Merle_noir-80-{day}-birdnet-05:00:{i:02d}.mp3"
                self.names.append((day, n))
                self.db.execute("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model)"
                                " VALUES (?,?,?,?,.8,?,'BirdNET')", (day, f"05:00:{i:02d}", "Turdus merula", "Merle noir", n))
                open(os.path.join(self.root, day, "Merle_noir", n), "w").close()
        self.db.commit()

    def look(self):
        return sounds.check_sounds(self.db, threading.Lock(), self.root, today=TODAY)

    def linked(self):
        return {tuple(r) for r in self.db.execute("SELECT Date, File_Name FROM detections WHERE File_Name != ''")}

    def test_a_disk_that_leaves_and_returns_loses_no_link(self):
        away = self.root + ".away"
        os.rename(self.root, away)
        self.assertIsNone(self.look(), "no folder: nothing is said")
        self.assertEqual(len(self.linked()), 310)
        # The engine makes the folder again with the first new clip.
        os.makedirs(os.path.join(self.root, TODAY, "Merle_noir"))
        self.assertEqual(self.look(), {"lost": 300, "back": 0, "away": 300})
        self.assertEqual(len(self.linked()), 10, "today is left alone")
        self.assertEqual(self.look(), {"lost": 0, "back": 0, "away": 300})
        shutil.rmtree(self.root)
        os.rename(away, self.root)
        self.assertEqual(self.look(), {"lost": 0, "back": 300, "away": 0})
        self.assertEqual(self.linked(), set(self.names))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM detections WHERE Audio_Missing IS NOT NULL").fetchone()[0], 0)

    def test_a_clip_deleted_by_the_station_is_not_counted_as_missing(self):
        day, name = self.names[0]
        os.unlink(os.path.join(self.root, day, "Merle_noir", name))
        self.db.execute("UPDATE detections SET Audio_Purged_At = 1 WHERE File_Name = ?", (name,))
        self.assertEqual(self.look(), {"lost": 0, "back": 0, "away": 0})
        self.assertNotIn((day, name), self.linked())

    def test_a_name_set_aside_is_still_taken(self):
        self.db.execute("UPDATE detections SET Audio_Missing = File_Name, File_Name = ''")
        det = {"file_name": self.names[0][1], "date": DAYS[0], "sci_name": "Turdus merula"}
        self.assertNotEqual(db.free_clip_name(self.db, det), self.names[0][1])

    def test_many_missing_at_once_are_told_until_they_are_back(self):
        f = os.path.join(self.tmp, sounds.FILE)
        self.assertFalse(sounds.note_missing({"lost": 3, "back": 0, "away": 5000}, self.tmp), "ordinary cleaning")
        self.assertTrue(sounds.note_missing({"lost": 900, "back": 0, "away": 5900}, self.tmp))
        self.assertTrue(sounds.note_missing({"lost": 0, "back": 400, "away": 5500}, self.tmp))
        self.assertEqual(json.load(open(f))["away"], 500)
        self.assertFalse(sounds.note_missing({"lost": 0, "back": 500, "away": 5000}, self.tmp))
        self.assertFalse(os.path.exists(f))
        sounds.note_missing({"lost": 900, "back": 0, "away": 900}, self.tmp)
        old = {**json.load(open(f)), "at": time.time() - 40 * 86400}
        json.dump(old, open(f, "w"))
        self.assertFalse(sounds.note_missing({"lost": 0, "back": 0, "away": 900}, self.tmp), "gone for good")


if __name__ == "__main__":
    unittest.main()
