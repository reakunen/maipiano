"""Fit a separate staff-assignment classifier, excluding every audio study."""
import argparse
import json
import math
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import precision_recall_fscore_support

from training.keyboard import STUDIES, study_sources
from training.prepare import ROOT, sha
from training.screen import additional, melody_key, trainer

# Compute features with the identical implementation used on inferred attacks.
FEATURES = """
import {readFileSync} from 'node:fs'
import {staffFeatures} from './training/lower-staff.ts'
const pieces = JSON.parse(readFileSync(0, 'utf8'))
process.stdout.write(JSON.stringify(pieces.map(groups => groups.map((_, i) => staffFeatures(groups, i)))))
"""
PROBABILITIES = """
import {readFileSync} from 'node:fs'
import {lowerProbability} from './training/lower-staff.ts'
const {trees, rows} = JSON.parse(readFileSync(0, 'utf8'))
process.stdout.write(JSON.stringify(rows.map(row => lowerProbability(trees, row))))
"""


def attacks(events):
    by_tick = defaultdict(lambda: [set(), set()])
    for time, (_, upper, lower) in events:
        if upper or lower:
            hands = by_tick[math.floor(time*4+.5)]
            hands[0].update(upper)
            hands[1].update(lower)
    groups, labels = [], []
    for tick, (upper, lower) in sorted(by_tick.items()):
        keys = sorted(upper | lower)
        groups.append(dict(tick=tick, keys=keys))
        labels.append(int(keys[0] in lower))
    return groups, labels


def rows(original, cache):
    study_sources()  # Ensure both extra audio checks are still in evaluation groups.
    seen, pieces = set(), defaultdict(list)
    for split, events in trainer.data(original, False):
        seen.add(melody_key(events))
        pieces[split].append(attacks(events))
    for split, events in additional(cache, False, seen, exclude=STUDIES):
        pieces['train' if split == 'fit' else split].append(attacks(events))
    counts = {k: len(v) for k, v in pieces.items()}
    if counts != {'train': 142, 'validation': 26, 'test': 20, 'english': 23, 'chromatic': 8}:
        raise ValueError('Unexpected staff classifier split')
    for name, works in pieces.items():
        groups, labels = zip(*works)
        features = json.loads(subprocess.check_output(
            ['node', '--import', 'tsx', '--input-type=module', '-e', FEATURES],
            input=json.dumps(groups).encode(), cwd=ROOT))
        yield name, len(works), [f for track in features for f in track], [v for track in labels for v in track]


def fit(original, cache):
    samples = {name: (count, x, y) for name, count, x, y in rows(original, cache)}
    works, x, y = samples.pop('train')
    model = GradientBoostingClassifier(n_estimators=32, learning_rate=.12, max_depth=3,
                                      min_samples_leaf=70, init='zero', random_state=23).fit(x, y)
    print('Fit', works, 'works,', len(y), 'attacks', Counter(y))
    for split, (count, x, y) in samples.items():
        print(split, count, 'works,', len(y), 'attacks')
        for tag, decisions in [
            ('simultaneous', [a[0] <= 54 and a[2] >= 5 for a in x]),
            ('low key', [a[0] <= 54 for a in x]),
            ('learned', model.predict_proba(x)[:, 1] >= .8),
        ]:
            prf = precision_recall_fscore_support(y, decisions, average='binary', zero_division=0)
            print(tag, *(round(v, 4) for v in prf[:3]))

    def pack(t, i=0):
        if t.children_left[i] == -1:
            return round(float(t.value[i, 0, 0])*model.learning_rate, 6)
        return [int(t.feature[i]), math.floor(t.threshold[i]), pack(t, t.children_left[i]),
                pack(t, t.children_right[i])]

    trees = [pack(t.tree_) for t in model.estimators_.ravel()]
    validation = [row for _, x, _ in samples.values() for row in x]
    exported = json.loads(subprocess.check_output(
        ['node', '--import', 'tsx', '--input-type=module', '-e', PROBABILITIES],
        input=json.dumps(dict(trees=trees, rows=validation)).encode(), cwd=ROOT))
    expected = model.predict_proba(validation)[:, 1]
    if any(abs(a-b) > 1e-5 for a, b in zip(exported, expected, strict=True)):
        raise ValueError('Exported probabilities diverged from the fit')
    return dict(version='lower-1', trees=trees)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('original', type=Path)
    parser.add_argument('cache', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.resolve().is_relative_to(ROOT):
        parser.error('Keep experimental weights outside the repository')
    result = fit(args.original, args.cache)
    data = (json.dumps(result, separators=(',', ':'))+'\n').encode()
    args.output.write_bytes(data)
    print('Experimental model', sha(data))
