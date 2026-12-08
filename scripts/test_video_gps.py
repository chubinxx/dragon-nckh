from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json

from video_gps_demo import timestamp, position_at, probe_video, read_gpx
from import_video_demo import sql_import


class GPSMatchingTests(unittest.TestCase):
    def setUp(self):
        self.points = [
            {"time": timestamp("2026-12-07T06:00:00Z"), "latitude": 21.0, "longitude": 105.0, "segment": 0},
            {"time": timestamp("2026-12-07T06:00:02Z"), "latitude": 21.002, "longitude": 105.004, "segment": 0},
        ]

    def test_same_absolute_clock_despite_timezone(self):
        self.assertEqual(timestamp("2026-12-07T13:00:00+0700"), self.points[0]["time"])
        with self.assertRaises(ValueError):
            timestamp("2026-12-07T13:00:00")

    def test_interpolates_only_within_short_bounded_interval(self):
        matched = position_at(self.points, timestamp("2026-12-07T06:00:01Z"))
        self.assertAlmostEqual(matched["latitude"], 21.001)
        self.assertAlmostEqual(matched["longitude"], 105.002)
        self.assertEqual(matched["gap_s"], 2)
        self.assertEqual(matched["method"], "linear_interpolation")
        self.assertEqual(matched["age_ms"], 1000)

    def test_never_extrapolates_or_bridges_a_dropout(self):
        for value in ["2026-12-07T05:59:59Z", "2026-12-07T06:00:03Z"]:
            self.assertIsNone(position_at(self.points, timestamp(value)))
        self.points[1]["time"] = timestamp("2026-12-07T06:00:40Z")
        self.assertIsNone(position_at(self.points, timestamp("2026-12-07T06:00:20Z")))

    def test_exact_sample_does_not_need_interpolation(self):
        self.points[1]["time"] = timestamp("2026-12-07T06:00:40Z")
        sample = position_at(self.points, self.points[0]["time"])
        self.assertEqual(sample["method"], "sample")
        self.assertEqual(sample["gap_s"], 0)

    def test_track_segment_break_is_not_interpolated(self):
        self.points[1]["segment"] = 1
        self.assertIsNone(position_at(self.points, timestamp("2026-12-07T06:00:01Z")))

    def test_missing_accuracy_is_not_invented(self):
        sample = position_at(self.points, self.points[0]["time"])
        self.assertNotIn("accuracy", sample)

    def test_duplicate_gpx_timestamps_are_rejected(self):
        text = '<gpx><trk><trkseg><trkpt lat="21" lon="105"><time>2026-12-07T06:00:00Z</time></trkpt><trkpt lat="21.01" lon="105"><time>2026-12-07T06:00:00Z</time></trkpt></trkseg></trk></gpx>'
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "test.gpx";path.write_text(text)
            with self.assertRaises(ValueError):
                read_gpx(path)

    def test_import_preserves_existing_ids_and_accepts_hash_columns(self):
        sql = sql_import([{"id": "one", "source_video_sha256": "abc", "time_sync_note": "camera's timestamp"}])
        self.assertIn("ON CONFLICT (id) DO NOTHING", sql)
        self.assertIn("camera''s timestamp", sql)
        self.assertIn("source_video_sha256", sql)
        self.assertNotIn("DROP TABLE", sql)
        self.assertNotIn("DISABLE ROW LEVEL SECURITY", sql)

    def test_import_rejects_untrusted_column_names(self):
        with self.assertRaises(ValueError):
            sql_import([{"id); DROP TABLE detections; --": "invalid"}])


if __name__ == "__main__":
    unittest.main()
