"""Local, generated calibration signals only. No checkpoints or network needed."""
import unittest

import numpy as np

from server import bass_attacks, reliable_beats, vocal_events


class VocalTest(unittest.TestCase):
    def setUp(self):
        self.audio = np.full(16000, .2, dtype=np.float32)
        self.activation = np.zeros((101, 360), dtype=np.float32)
        self.activation[:, 200] = .9

    def notes(self):
        return vocal_events(self.audio, self.activation, .01)

    def test_bass_onset_needs_energy_and_a_quiet_gap(self):
        event = dict(start=.26, duration=.48)
        self.assertAlmostEqual(bass_attacks(self.audio, [event])[0]['start'], .26)
        self.audio[:3200] = 0
        note = bass_attacks(self.audio, [event])[0]
        self.assertAlmostEqual(note['start'], .20)
        self.assertAlmostEqual(note['start']+note['duration'], .74)
        self.assertEqual(event['start'], .26)

    def test_cover_timing_rejects_noisy_downbeat_clusters(self):
        pulse = np.arange(0, 16, .5)
        self.assertTrue(reliable_beats(pulse, pulse[::4]))
        self.assertFalse(reliable_beats(pulse, pulse))
        self.assertFalse(reliable_beats(pulse / 3, pulse[::4] / 3))
        self.assertFalse(reliable_beats(pulse[:3], []))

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
