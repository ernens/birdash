#!/usr/bin/env python3
"""BirdEngine unit tests. Run: python -m pytest test_engine.py -v"""

import json
import os
import sys
import tempfile
import time
import unittest

import numpy as np

# Add engine directory to path
sys.path.insert(0, os.path.dirname(__file__))


class TestLoadConfig(unittest.TestCase):
    def test_load_valid_toml(self):
        from engine import load_config
        with tempfile.NamedTemporaryFile(mode='w', suffix='.toml', delete=False) as f:
            f.write('[station]\nname = "Test"\nlatitude = 50.0\nlongitude = 4.0\n')
            f.flush()
            config = load_config(f.name)
            self.assertEqual(config['station']['name'], 'Test')
            self.assertEqual(config['station']['latitude'], 50.0)
        os.unlink(f.name)


class TestSplitSignal(unittest.TestCase):
    def test_basic_split(self):
        from engine import split_signal
        sig = np.zeros(48000 * 10, dtype=np.float32)  # 10s at 48kHz
        chunks = split_signal(sig, 48000, 0.5, seconds=3.0)
        self.assertGreater(len(chunks), 0)
        self.assertEqual(len(chunks[0]), 48000 * 3)

    def test_short_signal(self):
        from engine import split_signal
        sig = np.zeros(1000, dtype=np.float32)  # Too short
        chunks = split_signal(sig, 48000, 0.0, seconds=3.0)
        self.assertEqual(len(chunks), 0)

    def test_zero_padding(self):
        from engine import split_signal
        sig = np.ones(48000 * 4, dtype=np.float32)  # 4s
        chunks = split_signal(sig, 48000, 0.0, seconds=3.0)
        self.assertEqual(len(chunks), 1)  # Only 1 full chunk, remainder too short

    def test_overlap(self):
        from engine import split_signal
        sig = np.zeros(48000 * 10, dtype=np.float32)
        chunks_no_overlap = split_signal(sig, 48000, 0.0, seconds=3.0)
        chunks_overlap = split_signal(sig, 48000, 1.0, seconds=3.0)
        self.assertGreater(len(chunks_overlap), len(chunks_no_overlap))


class TestLoadLabels(unittest.TestCase):
    def test_load_and_strip(self):
        from engine import load_labels
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, 'Test_Labels.txt'), 'w') as f:
                f.write('Pica pica_Eurasian Magpie\nTurdus merula_Common Blackbird\n')
            labels = load_labels('Test', d)
            self.assertEqual(labels[0], 'Pica pica')
            self.assertEqual(labels[1], 'Turdus merula')

    def test_no_strip_when_no_underscore(self):
        from engine import load_labels
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, 'Test_Labels.txt'), 'w') as f:
                f.write('Pica pica\nTurdus merula\n')
            labels = load_labels('Test', d)
            self.assertEqual(labels[0], 'Pica pica')


class TestWriteDetection(unittest.TestCase):
    def test_no_duplicate(self):
        from engine import init_db, write_detection
        with tempfile.NamedTemporaryFile(suffix='.db', delete=False) as f:
            db_path = f.name
        conn = init_db(db_path)
        det = {
            'date': '2026-01-01', 'time': '12:00:00',
            'sci_name': 'Pica pica', 'com_name': 'Pie bavarde',
            'confidence': 0.95, 'lat': 50.0, 'lon': 4.0,
            'cutoff': 0.65, 'week': 1, 'sens': 1.0, 'overlap': 0.5,
            'file_name': 'test.mp3', 'model': 'TestModel',
        }
        result1 = write_detection(conn, det)
        result2 = write_detection(conn, det)
        self.assertTrue(result1)  # First insert succeeds
        self.assertFalse(result2)  # Duplicate blocked
        # Verify only 1 row
        count = conn.execute('SELECT COUNT(*) FROM detections').fetchone()[0]
        self.assertEqual(count, 1)
        # Source column defaults to NULL when det['source'] is absent
        src = conn.execute('SELECT Source FROM detections').fetchone()[0]
        self.assertIsNone(src)
        conn.close()
        os.unlink(db_path)

    def test_clip_name_taken_gets_a_suffix(self):
        """Same species, recording and percent: each detection its own clip (1.92.0)."""
        from engine import init_db, write_detection
        with tempfile.NamedTemporaryFile(suffix='.db', delete=False) as f:
            db_path = f.name
        conn = init_db(db_path)
        name = 'Grive_litorne-98-2026-12-21-birdnet-11:31:45.mp3'
        def det(time, model, date='2026-12-21'):
            return {
                'date': date, 'time': time,
                'sci_name': 'Turdus pilaris', 'com_name': 'Grive litorne',
                'confidence': 0.98, 'lat': 50.0, 'lon': 4.0,
                'cutoff': 0.65, 'week': 51, 'sens': 1.0, 'overlap': 0.5,
                'file_name': name, 'model': model,
            }
        perch, birdnet, later = det('11:32:16', 'perch_v2_original'), det('11:32:17', 'BirdNET'), det('11:32:20', 'BirdNET')
        for d in (perch, birdnet, later):
            self.assertTrue(write_detection(conn, d))
        self.assertEqual([perch['file_name'], birdnet['file_name'], later['file_name']],
                         [name, name[:-4] + '_2.mp3', name[:-4] + '_3.mp3'])
        rows = [r[0] for r in conn.execute('SELECT File_Name FROM detections ORDER BY Time')]
        self.assertEqual(rows, [perch['file_name'], birdnet['file_name'], later['file_name']])
        # Past midnight, still the same recording
        night = det('00:00:05', 'BirdNET', date='2026-12-22')
        self.assertTrue(write_detection(conn, night))
        self.assertEqual(night['file_name'], name[:-4] + '_4.mp3')
        # Another species keeps its name
        other = dict(det('11:32:16', 'BirdNET'), sci_name='Turdus merula', com_name='Merle noir',
                     file_name='Merle_noir-98-2026-12-21-birdnet-11:31:45.mp3')
        self.assertTrue(write_detection(conn, other))
        self.assertEqual(other['file_name'], 'Merle_noir-98-2026-12-21-birdnet-11:31:45.mp3')
        # Seen again after a restart: no row, and the clip keeps the row's name
        again = det('11:32:17', 'BirdNET')
        self.assertFalse(write_detection(conn, again))
        self.assertEqual(again['file_name'], name[:-4] + '_2.mp3')
        self.assertEqual(conn.execute('SELECT COUNT(*) FROM detections').fetchone()[0], 5)
        conn.close()
        os.unlink(db_path)

    def test_source_persisted(self):
        """Multi-source: det['source'] lands in the Source column."""
        from engine import init_db, write_detection
        with tempfile.NamedTemporaryFile(suffix='.db', delete=False) as f:
            db_path = f.name
        conn = init_db(db_path)
        det = {
            'date': '2026-04-23', 'time': '08:00:00',
            'sci_name': 'Turdus merula', 'com_name': 'Merle noir',
            'confidence': 0.88, 'lat': 50.0, 'lon': 4.0,
            'cutoff': 0.65, 'week': 17, 'sens': 1.0, 'overlap': 0.5,
            'file_name': 'merle.mp3', 'model': 'BirdNET',
            'source': 'garden',
        }
        self.assertTrue(write_detection(conn, det))
        row = conn.execute('SELECT Sci_Name, Source FROM detections').fetchone()
        self.assertEqual(row, ('Turdus merula', 'garden'))
        conn.close()
        os.unlink(db_path)

    def test_init_db_idempotent_migration(self):
        """init_db on a pre-multi-source schema adds the Source column."""
        import sqlite3
        from engine import init_db
        with tempfile.NamedTemporaryFile(suffix='.db', delete=False) as f:
            db_path = f.name
        # Build the OLD schema (no Source column) by hand
        old = sqlite3.connect(db_path)
        old.execute("""
            CREATE TABLE detections (
                Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL,
                Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT,
                Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT,
                Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL,
                Model VARCHAR(50)
            )
        """)
        old.execute("INSERT INTO detections VALUES ('2025-12-25','10:00:00','Pica pica','Pie',0.9,0,0,0.65,52,1.0,0.5,'a.mp3','M')")
        old.commit(); old.close()
        # init_db should ALTER TABLE non-destructively
        conn = init_db(db_path)
        cols = {r[1] for r in conn.execute('PRAGMA table_info(detections)').fetchall()}
        self.assertIn('Source', cols)
        # Pre-existing row stays intact, Source = NULL
        row = conn.execute('SELECT Sci_Name, Source FROM detections').fetchone()
        self.assertEqual(row, ('Pica pica', None))
        conn.close()
        os.unlink(db_path)


# NOTE: Removed TestDetToSql + TestNotifier — they referenced symbols
# (_det_to_sql, Notifier) that were dropped from engine.py long before
# the modular split (notifications now live in server/lib/notification-watcher.js,
# and write_detection uses parameterized queries instead of SQL building).


class TestReadAudio(unittest.TestCase):
    def test_read_wav(self):
        import soundfile as sf
        from engine import read_audio
        with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
            data = np.random.randn(48000).astype(np.float32)
            sf.write(f.name, data, 48000)
            result = read_audio(f.name, 48000)
            self.assertEqual(len(result), 48000)
        os.unlink(f.name)

    def test_stereo_to_mono(self):
        import soundfile as sf
        from engine import read_audio
        with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
            data = np.random.randn(48000, 2).astype(np.float32)
            sf.write(f.name, data, 48000)
            result = read_audio(f.name, 48000)
            self.assertEqual(result.ndim, 1)
        os.unlink(f.name)


class TestWavHandler(unittest.TestCase):
    """The watcher now uses on_closed (inotify IN_CLOSE_WRITE) instead of
    the legacy "process previous on next" trick. on_created is no longer
    wired — only on_closed and on_moved (rsync) dispatch to process_fn."""

    def setUp(self):
        from watcher import WavHandler  # noqa: F401
        self.tmpdir = tempfile.mkdtemp()
        self.processed = []
        self.handler = WavHandler(lambda p: self.processed.append(p))

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def _make_event(self, path, kind="closed", is_dir=False, dest=None):
        """Build a minimal event-shaped object the handler can consume.
        Avoid pulling watchdog event classes here — keeps the test
        independent of watchdog internals."""
        class _E:
            pass
        e = _E()
        e.is_directory = is_dir
        e.src_path = path
        e.dest_path = dest or path
        return e

    def test_on_closed_dispatches(self):
        """The new fast path: on_closed → process immediately."""
        wav = os.path.join(self.tmpdir, 'a.wav')
        open(wav, 'wb').close()
        self.handler.on_closed(self._make_event(wav))
        self.assertEqual(self.processed, [wav])

    def test_on_closed_ignores_directories(self):
        self.handler.on_closed(self._make_event(self.tmpdir, is_dir=True))
        self.assertEqual(self.processed, [])

    def test_on_closed_ignores_non_wav(self):
        path = os.path.join(self.tmpdir, 'note.txt')
        open(path, 'wb').close()
        self.handler.on_closed(self._make_event(path))
        self.assertEqual(self.processed, [])

    def test_on_closed_skips_missing_file(self):
        """File deleted between event and dispatch — silent skip, no crash."""
        self.handler.on_closed(self._make_event(os.path.join(self.tmpdir, 'gone.wav')))
        self.assertEqual(self.processed, [])

    def test_on_moved_dispatches_dest(self):
        """rsync from another Pi: atomic rename creates an on_moved event."""
        wav = os.path.join(self.tmpdir, 'a.wav')
        open(wav, 'wb').close()
        e = self._make_event('/tmp/somewhere.wav', dest=wav)
        self.handler.on_moved(e)
        self.assertEqual(self.processed, [wav])


class TestFindOrphans(unittest.TestCase):
    """Regression tests for the watcher-orphan pickup helper.

    Reproduces the bug where files created during the startup-scan window
    (or any time the watchdog Observer hadn't fired yet) sit forever in
    incoming/. _find_orphans() lets the main loop sweep them up.
    """

    def setUp(self):
        from engine import _find_orphans  # noqa: F401 — import side-effect check
        self.tmpdir = tempfile.mkdtemp()

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def _make_wav(self, name, age_seconds):
        """Create an empty .wav and backdate its mtime."""
        path = os.path.join(self.tmpdir, name)
        with open(path, 'wb') as f:
            f.write(b'')
        old = time.time() - age_seconds
        os.utime(path, (old, old))
        return path

    def test_returns_only_old_wavs(self):
        """Old WAVs are orphans; ones still being written by arecord are not."""
        from engine import _find_orphans
        old = self._make_wav('old.wav', age_seconds=120)
        self._make_wav('fresh.wav', age_seconds=1)  # arecord still writing
        orphans = _find_orphans(self.tmpdir, pending_path=None, max_age_seconds=60)
        self.assertEqual(orphans, [old])

    def test_excludes_pending_path(self):
        """The watcher's _pending file isn't an orphan — next event handles it."""
        from engine import _find_orphans
        pending = self._make_wav('pending.wav', age_seconds=120)
        other   = self._make_wav('other.wav',   age_seconds=120)
        orphans = _find_orphans(self.tmpdir, pending_path=pending, max_age_seconds=60)
        self.assertEqual(orphans, [other])

    def test_walks_subdirs(self):
        """Multi-source layout (incoming/garden/, incoming/feeder/) is covered."""
        from engine import _find_orphans
        sub = os.path.join(self.tmpdir, 'garden')
        os.makedirs(sub)
        path = os.path.join(sub, 'g.wav')
        with open(path, 'wb') as f: f.write(b'')
        old = time.time() - 120
        os.utime(path, (old, old))
        orphans = _find_orphans(self.tmpdir, pending_path=None, max_age_seconds=60)
        self.assertEqual(orphans, [path])

    def test_ignores_non_wav(self):
        """Non-.wav files in incoming/ are not orphans."""
        from engine import _find_orphans
        with open(os.path.join(self.tmpdir, 'log.txt'), 'w') as f: f.write('x')
        wav = self._make_wav('a.wav', age_seconds=120)
        orphans = _find_orphans(self.tmpdir, pending_path=None, max_age_seconds=60)
        self.assertEqual(orphans, [wav])

    def test_missing_dir_returns_empty(self):
        """Defensive: no incoming dir yet → empty list, no exception."""
        from engine import _find_orphans
        self.assertEqual(_find_orphans('/nonexistent', None), [])


if __name__ == '__main__':
    unittest.main()
