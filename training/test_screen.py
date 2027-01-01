"""Local source and control checks without network access or cached music."""
import unittest
from collections import Counter
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from training import keyboard, lower_staff, screen


class Sources(unittest.TestCase):
    def test_separate_review_groups_and_no_audio_leakage(self):
        records = screen.reviewed()
        self.assertEqual(Counter(r['group'] for r in records), {'fit': 92, 'english': 26, 'chromatic': 9})
        sources = keyboard.study_sources()
        ids = set(keyboard.STUDIES + keyboard.CHECKS + tuple(keyboard.TEMPOS))
        self.assertEqual(len(ids), 26)
        self.assertEqual(len({sources[k]['imslp'] for k in keyboard.STUDIES}), 12)
        self.assertEqual(sum(sources[k]['group'] == 'fit' for k in keyboard.STUDIES), 8)
        for name in (*keyboard.CHECKS, *keyboard.TEMPOS):
            self.assertIn(sources[name]['group'], ('validation', 'test', 'english', 'chromatic'))
        with patch.object(keyboard, 'CHECKS', keyboard.CHECKS + (keyboard.STUDIES[0],)):
            with self.assertRaisesRegex(ValueError, 'Repeated'):
                keyboard.study_sources()

    def test_swapping_works_across_splits_preserves_counts_but_is_rejected(self):
        text = screen.CANDIDATES.read_text()
        with TemporaryDirectory() as folder:
            path = Path(folder)/'changed.tsv'
            path.write_text(text.replace('\tfit\t342985', '\tenglish\t342985', 1)
                            .replace('\tenglish\t285334', '\tfit\t285334', 1))
            with patch.object(screen, 'CANDIDATES', path):
                with self.assertRaisesRegex(ValueError, 'edition'):
                    screen.reviewed()

    def test_duplicate_check_is_independent_of_key_and_pickup(self):
        def line(start, key, step):
            empty = set()
            return [(start, ({key}, empty, empty)), (start+1, (empty, {60}, empty)),
                    (start+2, ({key+step}, empty, empty))]
        self.assertEqual(screen.melody_key(line(0, 60, 4)), screen.melody_key(line(3, 57, 4)))
        self.assertNotEqual(screen.melody_key(line(0, 60, 4)), screen.melody_key(line(3, 57, 5)))

    def test_bootstrap_resamples_whole_works(self):
        import numpy as np
        old = np.array([[0, 1], [1, 0], [1, 0]])
        new = old[:, ::-1]
        result = screen.by_work([0, 0, 0], old, new, [1, 2])
        self.assertEqual(result['meanDelta'], 0)
        self.assertEqual(result['better'], 1)
        self.assertEqual(result['worse'], 1)
        self.assertEqual(result['bootstrap95'], [-1, 1])


class Studies(unittest.TestCase):
    def test_grouping_and_labels_see_only_the_lowest_sounding_key(self):
        events = [(0, ({70}, {64, 60}, {45, 52})), (Fraction(1, 32), (set(), {66}, set())),
                  (1, ({61}, set(), set())), (2, (set(), {50}, {55}))]
        groups, labels = lower_staff.attacks(events)
        self.assertEqual(groups, [dict(tick=0, keys=[45, 52, 60, 64, 66]), dict(tick=8, keys=[50, 55])])
        self.assertEqual(labels, [1, 0])

    def test_unison_reattack_speed_and_end_of_clip(self):
        events = [(0, ({60}, {42, 60}, {42})), (Fraction(1, 4), ({60}, set(), {42})),
                  (70, ({65}, {52}, {37}))]
        notes = keyboard.attacks(events, 120)
        self.assertEqual(len(notes), 5)
        self.assertEqual(sum(n['part'] == 1 and n['pitch'] == 42 for n in notes), 0)
        self.assertEqual({n['start'] for n in notes}, {.2, .325})
        self.assertTrue(all(n['duration'] < .125 for n in notes if n['start'] == .2 and n['part'] != 1))

    def test_synthetic_voice_rejects_chords(self):
        with self.assertRaisesRegex(ValueError, 'unison'):
            keyboard.attacks([(0, ({60, 62}, set(), set()))])
