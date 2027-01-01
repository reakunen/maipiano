"""Fit a left-hand texture classifier on historical voice and piano scores."""
import argparse
import csv
import hashlib
import importlib.util
import json
import math
import subprocess
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote

from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import accuracy_score, f1_score, log_loss

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('voices', ROOT / 'scripts/train-voices.py')
voices = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voices)
LABELS = ['space', 'anchor', 'pulse', 'broken', 'chord']


def data(cache, fetch):
    groups = {}
    hashes = set()
    cache.mkdir(exist_ok=True, parents=True)
    for manifest in ('voice-sources.tsv', 'cover-validation.tsv'):
        with Path(__file__).with_name(manifest).open(encoding='utf-8') as f:
            for row in csv.DictReader(f, delimiter='\t'):
                if row['imslp'] == '-':
                    continue
                digest, split = row['sha256'], row['split']
                family = row['path'].rsplit('/', 2)[0]
                if digest in hashes or groups.setdefault(family, split) != split:
                    raise ValueError('Duplicate work or cross-split leakage')
                hashes.add(digest)
                path = cache / (row['id'] + '.mxl')
                if not path.exists() and fetch:
                    url = voices.LIEDER + quote(row['path'])
                    content = subprocess.check_output(['curl', '-fsSL', '--retry', '2', '--max-time', '30', url])
                else:
                    content = path.read_bytes()
                if hashlib.sha256(content).hexdigest() != digest:
                    raise ValueError(f'Source mismatch for {path}')
                if not path.exists():
                    path.write_bytes(content)
                yield split, list(voices.song(content))


def texture(lower):
    if not lower:
        return 0
    if any(len(pitches) > 1 for _, pitches in lower):
        return 4
    if len(lower) == 1:
        return 1
    return 2 if len(set.union(*(p for _, p in lower))) == 1 else 3


def windows(events):
    # Simulate three separated inputs: singer, chord attacks and a monophonic
    # low-frequency tracker. Discard the full voicing but retain low attacks.
    groups = defaultdict(lambda: [[], [], []])
    for t, parts in events:
        for i, pitches in enumerate(parts):
            if pitches:
                groups[int(t // 2)][i].append((t % 2, pitches))
    for i in range(max(groups) + 1):
        lead, harmony, bass = groups[i]
        pitches = [max(p) for _, p in lead]
        upper = [n for _, p in harmony for n in p]
        low = [min(ps) for _, ps in bass if min(ps) <= 54]
        # Low instrument articulation, without access to the other left-hand keys.
        attacks = [offset for offset, ps in bass if min(ps) <= 54]
        yield [
            min(6, len(lead)), min(6, len(harmony)),
            min(6, len({n % 12 for n in upper})),
            min(4, max((len(p) for _, p in harmony), default=0)),
            int(any(offset < .25 for offset, _ in harmony)),
            int(any(offset % 1 >= .25 and offset % 1 <= .75 for offset, _ in harmony)),
            min(12, max(pitches, default=0) - min(pitches, default=0)),
            min(6, len(groups[i-1][1])), min(6, len(groups[i+1][1])),
            min(6, len(groups[i+1][0])),
            min(3, len(set(low))), min(12, max(low, default=0) - min(low, default=0)),
            min(24, min(upper) - min(low)) if low and upper else 24,
            min(24, min(low) - 28) if low else 24,
            min(4, len(attacks)), int(any(.25 <= offset % 1 <= .75 for offset in attacks)),
            min(4, sum(min(p) <= 54 for _, p in groups[i-1][2])),
            min(4, sum(min(p) <= 54 for _, p in groups[i+1][2])),
        ], texture(bass)


def train(cache, fetch):
    rows, counts = defaultdict(list), Counter()
    transitions = [[1]*len(LABELS) for _ in LABELS]
    for split, events in data(cache, fetch):
        counts[split] += 1
        track = list(windows(events))
        rows[split].extend(track)
        if split == 'train':
            for (_, a), (_, b) in zip(track, track[1:]):
                transitions[a][b] += 1
    if counts != {'train': 58, 'validation': 26, 'test': 20}:
        raise ValueError('Unexpected split')
    x, y = zip(*rows['train'])
    model = GradientBoostingClassifier(n_estimators=12, max_depth=2, min_samples_leaf=80,
                                       learning_rate=.1, init='zero', random_state=23).fit(x, y)
    majority = Counter(y).most_common(1)[0][0]
    print('Training label counts', dict(sorted(Counter(y).items())))
    for split in ('train', 'validation', 'test'):
        x, y = zip(*rows[split])
        print(split, counts[split], 'works,', len(y), 'windows, majority / classifier / log loss',
              f'{y.count(majority)/len(y):.4f}', f'{accuracy_score(y, model.predict(x)):.4f}',
              f'{log_loss(y, model.predict_proba(x)):.4f}',
              'macro F1', round(f1_score(y, model.predict(x), average='macro'), 4))

    def pack(tree, node=0):
        if tree.children_left[node] == -1:
            return round(float(tree.value[node, 0, 0]) * model.learning_rate, 6)
        return [int(tree.feature[node]), math.floor(tree.threshold[node]),
                pack(tree, tree.children_left[node]), pack(tree, tree.children_right[node])]

    for features in ([2, 2, 3, 3, 1, 0, 5, 2, 2, 3, 1, 0, 12, 13, 1, 0, 1, 1], [0]*12+[24, 24]+[0]*4):
        print('parity', features, [round(float(p), 5) for p in model.predict_proba([features])[0]])
    return dict(version='cover-1', labels=LABELS, transitions=transitions,
                trees=[[pack(t.tree_) for t in group] for group in model.estimators_.T])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--fetch', action='store_true')
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    result = train(args.cache, args.fetch)
    if args.write:
        (ROOT/'lib/cover-model.json').write_text(json.dumps(result, separators=(',', ':')) + '\n')
