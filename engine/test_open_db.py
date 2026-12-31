#!/usr/bin/env python3
"""The engine without its database, or with a damaged one. Run: python engine/test_open_db.py"""
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db


class OpenDbTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.path = os.path.join(self.tmp, "data", "birds.db")
        self.naps = 0

    def open(self, meanwhile=None):
        def sleep(_s):
            self.naps += 1
            if self.naps > 3:
                raise TimeoutError
            if meanwhile and self.naps == 2:
                meanwhile()
        return db.open_db(self.path, self.tmp, sleep=sleep)

    def lived(self):
        with open(os.path.join(self.tmp, "db-stats.json"), "w") as f:
            f.write("{}")

    def test_a_new_station_gets_its_database_at_once(self):
        self.open().close()
        self.assertEqual(self.naps, 0)
        self.assertTrue(os.path.getsize(self.path) > 0)

    def test_a_station_that_had_one_waits_for_it(self):
        self.lived()
        with self.assertRaises(TimeoutError):
            self.open()
        self.assertFalse(os.path.exists(self.path), "no empty database in its place")
        self.naps = 0
        self.open(lambda: db.init_db(self.path).close()).close()
        self.assertEqual(self.naps, 2)

    def test_a_damaged_one_is_left_as_it_is(self):
        os.makedirs(os.path.dirname(self.path))
        with open(self.path, "wb") as f:
            f.write(b"\x07" * 9000)
        with self.assertRaises(TimeoutError):
            self.open()
        self.assertEqual(os.path.getsize(self.path), 9000 * len(b"\x07"))

    def test_locked_or_full_is_not_waited_for_here(self):
        os.makedirs(self.path)       # cannot be opened: OperationalError
        with self.assertRaises(sqlite3.OperationalError):
            self.open()


if __name__ == "__main__":
    unittest.main()
