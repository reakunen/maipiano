"""Local, generated calibration signals only. No checkpoints or network needed."""
import unittest

import numpy as np

from server import vocal_events


class VocalTest(unittest.TestCase):
    def setUp(self):
        self.audio = np.full(16000, .2, dtype=np.float32)
        self.activation = np.zeros((101, 360), dtype=np.float32)
        self.activation[:, 200] = .9

    def notes(self):
        return vocal_events(self.audio, self.activation, .01)

    def test_tracker_dropout_without_fresh_attack(self):
        self.activation[44:49] = 0
        events = self.notes()
        self.assertEqual(len(events), 1)
        self.assertAlmostEqual(events[0]['duration'], 1.)

    def test_silent_gap_preserves_rearticulation(self):
        self.activation[43:49] = 0
        self.audio[43*160:49*160] = 0
        events = self.notes()
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]['pitch'], events[1]['pitch'])
        self.assertLess(events[0]['duration'], events[1]['start'])

    def test_spurious_partial_and_quiet_bleed(self):
        self.activation[30:33, 260] = .99
        self.assertEqual(len(self.notes()), 1)
        self.audio.fill(.001)
        self.assertEqual(self.notes(), [])


if __name__ == '__main__':
    unittest.main()
