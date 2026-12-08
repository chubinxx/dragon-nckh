import unittest
import uuid
import numpy as np
from ultralytics.engine.results import Boxes
from service import TrackingSessions

NAMES = {0: 'Nut_luoi', 1: 'O_ga'}


def boxes(class_id=1, offset=0):
    return Boxes(np.array([[10 + offset, 30, 100 + offset, 90, 0.95, class_id]], dtype=np.float32), (100, 200))


class TrackingTests(unittest.TestCase):
    def test_same_object_keeps_id_and_accumulates_hits(self):
        tracker = TrackingSessions()
        session = str(uuid.uuid4())
        first, _ = tracker.update(boxes(), NAMES, session, 1000)
        second, _ = tracker.update(boxes(offset=2), NAMES, session, 2000)
        self.assertEqual(first[0][1], second[0][1])
        self.assertEqual(second[0][2], 2)

    def test_new_camera_does_not_recycle_an_existing_cameras_ids(self):
        tracker = TrackingSessions()
        a, b = str(uuid.uuid4()), str(uuid.uuid4())
        first, _ = tracker.update(boxes(), NAMES, a, 1000)
        other, _ = tracker.update(boxes(), NAMES, b, 1000)
        second, _ = tracker.update(boxes(offset=2), NAMES, a, 2000)
        self.assertNotEqual(first[0][1], other[0][1])
        self.assertEqual(first[0][1], second[0][1])

    def test_long_gap_breaks_identity_instead_of_merging_unrelated_defects(self):
        tracker = TrackingSessions()
        session = str(uuid.uuid4())
        first, _ = tracker.update(boxes(), NAMES, session, 1000)
        second, interrupted = tracker.update(boxes(), NAMES, session, 4001)
        self.assertTrue(interrupted)
        self.assertNotEqual(first[0][1], second[0][1])
        self.assertEqual(second[0][2], 1)

    def test_out_of_order_and_duplicate_frames_are_rejected(self):
        tracker = TrackingSessions()
        session = str(uuid.uuid4())
        tracker.update(boxes(), NAMES, session, 2000)
        for timestamp in [1000, 2000]:
            with self.assertRaises(ValueError):
                tracker.update(boxes(), NAMES, session, timestamp)

    def test_class_change_cannot_inherit_track_id(self):
        tracker = TrackingSessions()
        session = str(uuid.uuid4())
        first, _ = tracker.update(boxes(0), NAMES, session, 1000)
        tracker.update(boxes(1), NAMES, session, 2000)
        third, _ = tracker.update(boxes(1), NAMES, session, 3000)
        self.assertTrue(third)
        self.assertNotEqual(first[0][1], third[0][1])


if __name__ == '__main__':
    unittest.main()
