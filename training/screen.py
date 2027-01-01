"""Offline data ablation. No AWS access, model writes or automatic promotion."""
import argparse
import csv
import json
import re
import subprocess
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import accuracy_score, f1_score, log_loss

from training.prepare import ROOT, sha, verified
from training.run import predict, trainer

CANDIDATES = Path(__file__).with_name('source-review.tsv')
GROUPS = {'fit': 92, 'english': 26, 'chromatic': 9, 'review-layout': 4, 'review-voice': 22}
EDITIONS = {'fit': {'342985', '23172', '25057', '23607', '97709', '88147', '621374', '109659'},
            'english': {'239744', '529227', '285334'}, 'chromatic': {'23662'}}


def melody_key(events):
    # Catch exact repeats even after a global pitch shift or a different pickup.
    voice = [(time, max(parts[0])) for time, parts in events if parts[0]]
    start, pitch = voice[0]
    return tuple((t-start, p-pitch) for t, p in voice)


def reviewed():
    with CANDIDATES.open(encoding='utf8') as f:
        records = list(csv.DictReader(f, delimiter='\t'))
    if Counter(r['group'] for r in records) != GROUPS:
        raise ValueError('Unexpected source review groups')
    if any(len({r[k] for r in records}) != len(records) for k in ('id', 'sha256', 'path')):
        raise ValueError('Repeated candidate')
    families = {}
    for row in records:
        group, ref, source, edition = row['group'], row['id'], row['path'], row['imslp']
        if (not re.fullmatch(r'[0-9]+', ref) or not re.fullmatch(r'[a-f0-9]{64}', row['sha256'])
                or not source.startswith('scores/') or '..' in source.split('/')
                or not source.endswith(f'/lc{ref}.mxl')):
            raise ValueError('Invalid candidate path')
        family = source.rsplit('/', 2)[0]
        if (families.setdefault(family, edition) != edition or
                edition not in EDITIONS.get(group, set.union(*EDITIONS.values()))):
            raise ValueError('Unexpected edition or split family')
    return [r for r in records if not r['group'].startswith('review-')]


def additional(cache, fetch, seen, exclude=()):
    cache.mkdir(parents=True, exist_ok=True)
    for row in reviewed():
        group, ref, source = row['group'], row['id'], row['path']
        file = cache/(ref+'.mxl')
        if not file.exists() and fetch:
            data = subprocess.check_output(['curl', '-fsSL', '--max-time', '30', '--retry', '2',
                                            trainer.voices.LIEDER + quote(source)])
            if sha(data) != row['sha256']:
                raise ValueError('Unexpected download for '+ref)
            with file.open('xb') as f:
                f.write(data)
        events = list(trainer.voices.song(verified(file, row['sha256'])))
        if (not all(any(parts[i] for _, parts in events) for i in range(3))
                or any(len(parts[0]) > 1 for _, parts in events)):
            raise ValueError('Ambiguous or incomplete staves in '+ref)
        key = melody_key(events)
        if key in seen:
            raise ValueError('Repeated vocal line in '+ref)
        seen.add(key)
        if ref not in exclude:
            yield group, events


def fit(windows):
    # Match the December classifier settings. The only experimental variable
    # is the set of input works. Transition counts and playback are out of scope.
    x, y = zip(*windows)
    return GradientBoostingClassifier(n_estimators=12, max_depth=2, min_samples_leaf=80,
                                      learning_rate=.1, init='zero', random_state=23).fit(x, y)


def measure(y, probabilities):
    predicted = probabilities.argmax(axis=1)
    labels = list(range(len(trainer.LABELS)))
    return dict(accuracy=accuracy_score(y, predicted),
                macroF1=f1_score(y, predicted, labels=labels, average='macro', zero_division=0),
                logLoss=log_loss(y, probabilities, labels=labels))


def by_work(y, reference, candidate, lengths):
    # Adjacent windows share context. Compare matched works, giving each
    # work equal weight, and never resample individual windows.
    truth = np.asarray(y)
    delta = (candidate.argmax(axis=1) == truth).astype(int) - (reference.argmax(axis=1) == truth)
    changes = np.array([a.mean() for a in np.split(delta, np.cumsum(lengths)[:-1])])
    samples = np.random.default_rng(23).choice(changes, (5000, len(changes))).mean(axis=1)
    return dict(better=int(sum(changes > 0)), worse=int(sum(changes < 0)),
                tied=int(sum(changes == 0)), meanDelta=float(changes.mean()),
                bootstrap95=np.quantile(samples, [.025, .975]).tolist())


def screen(original, cache, fetch):
    groups = defaultdict(list)
    seen = set()
    for group, events in trainer.data(original, False):
        seen.add(melody_key(events))
        groups[group].append(list(trainer.windows(events)))
    if {k: len(v) for k, v in groups.items()} != {'train': 58, 'test': 20, 'validation': 26}:
        raise ValueError('Unexpected original set')
    for group, events in additional(cache, fetch, seen):
        groups[group].append(list(trainer.windows(events)))
    rows = {k: [w for piece in works for w in piece] for k, works in groups.items()}
    base, expanded = fit(rows['train']), fit(rows['train'] + rows['fit'])
    exported = json.loads((ROOT/'lib/cover-model.json').read_bytes())
    result = {}
    for group in ('validation', 'test', 'english', 'chromatic'):
        x, y = zip(*rows[group])
        reference = base.predict_proba(x)
        if any(max(abs(a-b) for a, b in zip(p, predict(exported, features))) > 1e-5
               for features, p in zip(x, reference)):
            raise ValueError('Reference fit no longer matches the development model')
        candidate = expanded.predict_proba(x)
        result[group] = dict(works=len(groups[group]), windows=len(y),
                             baseline=measure(y, reference), expanded=measure(y, candidate),
                             byWork=by_work(y, reference, candidate, [len(w) for w in groups[group]]))
    return dict(originalWindows=len(rows['train']), additionalWindows=len(rows['fit']), evaluation=result)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('original', type=Path, help='Existing 104 pinned scores')
    parser.add_argument('cache', type=Path, help='Separate external folder for the additional scores')
    parser.add_argument('--fetch', action='store_true', help='Download the 127 selected CC0 encodings')
    args = parser.parse_args()
    if args.cache.resolve().is_relative_to(ROOT) or args.cache.resolve() == args.original.resolve():
        parser.error('Use a separate cache outside the repository')
    print(json.dumps(screen(args.original, args.cache, args.fetch), indent=2, allow_nan=False))
