"""Fit two voice rankers from the reviewed scores in voice-sources.tsv."""
import argparse
import csv
import hashlib
import io
import json
import random
import subprocess
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from fractions import Fraction
from pathlib import Path
from urllib.parse import quote

import mido

ROOT = Path(__file__).resolve().parents[1]
LIEDER = 'https://raw.githubusercontent.com/OpenScore/Lieder/38c5db510224d9facdc4b08d741fc788cfb58ea8/'
MUTOPIA = 'https://www.mutopiaproject.org/ftp/'


# Each attack stores the sung line, upper staff and lower staff separately.
def attacks():
    return defaultdict(lambda: [set(), set(), set()])


def song(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        path = next(n for n in archive.namelist()
                    if not n.startswith('META-INF/') and n.endswith(('.xml', '.musicxml')))
        parts = ET.fromstring(archive.read(path)).findall('part')
    if len(parts) not in (2, 3) or len({len(p.findall('measure')) for p in parts}) != 1:
        raise ValueError('Expected aligned voice and piano parts')
    bars = defaultdict(attacks)
    lengths = Counter()
    for i, part in enumerate(parts):
        divisions = 1
        for bar, measure in enumerate(part.findall('measure')):
            time = onset = Fraction(0)
            for item in measure:
                if item.tag == 'attributes':
                    divisions = int(item.findtext('divisions', divisions))
                    continue
                if item.tag not in ('note', 'forward', 'backup') or item.find('grace') is not None:
                    continue
                duration = Fraction(int(item.findtext('duration', 0)), divisions)
                if item.find('chord') is None:
                    onset = time
                    time += -duration if item.tag == 'backup' else duration
                    lengths[bar] = max(lengths[bar], time)
                pitch = item.find('pitch')
                if pitch is None or any(t.get('type') == 'stop' for t in
                                        item.findall('tie') + item.findall('notations/tied')):
                    continue
                key = (12 * (1 + int(pitch.findtext('octave'))) +
                       'C D EF G A B'.index(pitch.findtext('step')) + int(pitch.findtext('alter', 0)))
                # One encoding separates the piano staves into two parts.
                staff = i if i == 0 or len(parts) == 3 else int(item.findtext('staff', 1))
                bars[bar][onset][staff].add(key)
    start = 0
    for bar in sorted(lengths):
        for offset, voices in sorted(bars[bar].items()):
            yield start + offset, voices
        start += lengths[bar]


def transcription(data):
    midi = mido.MidiFile(file=io.BytesIO(data))
    notes = attacks()
    for track in midi.tracks:
        time = 0
        for event in track:
            time += event.time
            if event.type == 'note_on' and event.velocity:
                staff = {'upper': 1, 'lower': 2}[track.name.split(':')[0].strip()]
                notes[Fraction(time, midi.ticks_per_beat)][staff].add(event.note)
    yield from sorted(notes.items())


def phrases(data, solo):
    lines = {'lead': [], 'bass': []}
    for time, (voice, upper, lower) in (transcription(data) if solo else song(data)):
        for hand, line in [('lead', upper if solo else voice), ('bass', lower)]:
            if not line:
                continue
            pitch = max(line) if hand == 'lead' else min(line)
            others = sorted(n for n in upper | lower if 0 < abs(n - pitch) <= 12)
            lines[hand].append((time, pitch, others))
    for hand, line in lines.items():
        # Require nearby anchors on both sides. The target pitch is hidden.
        for i in range(1, len(line) - 1):
            time, pitch, others = line[i]
            before, a, _ = line[i - 1]
            after, b, _ = line[i + 1]
            if time - before > 2 or after - time > 2:
                continue
            left = line[i-2][1] if i >= 2 and before - line[i-2][0] <= 2 else None
            right = line[i+2][1] if i+2 < len(line) and line[i+2][0] - after <= 2 else None
            yield hand, (left, a, b, right), pitch, others


def features(p, context):
    # Same integer features as lib/voice-leading.ts. No absolute keys, song
    # identifiers or ordering of candidate notes are available to the model.
    left, a, b, right = context
    x, y = p - a, b - p
    return [abs(x), abs(y), min(abs(x), abs(y)), max(abs(x), abs(y)),
            abs(x - y), abs(b - a), x, y,
            abs(p - left) if left is not None else 36,
            abs(p - right) if right is not None else 36,
            abs(x - (a - left)) if left is not None else 36,
            abs(y - (right - b)) if right is not None else 36]


def challenges(hand, pitch, others):
    # Equal weight per task per onset, regardless of chord density. The bass
    # target is lowest by definition, so don't use higher chord members as
    # negatives for that hand. Both octave directions have equal probability.
    yield 'octave', [pitch - 12, pitch + 12]
    if hand == 'lead' and others:
        yield 'piano', others


def fit(hand, rows):
    from sklearn.ensemble import GradientBoostingClassifier
    x, y, weights = [], [], []
    for context, pitch, others in rows:
        for _, alternatives in challenges(hand, pitch, others):
            for n in [pitch] + alternatives:
                x.append(features(n, context))
                y.append(int(n == pitch))
                weights.append(1 if n == pitch else 1 / len(alternatives))
    model = GradientBoostingClassifier(n_estimators=56, max_depth=3, min_samples_leaf=40,
                                       learning_rate=0.1, random_state=17)
    model.fit(x, y, sample_weight=weights)
    print(hand, len(rows), 'training targets,', len(y), 'candidate rows')

    def pack(tree, node=0):
        if tree.children_left[node] == -1:
            return round(float(tree.value[node, 0, 0]) * model.learning_rate, 6)
        # Features are integers. The constant initial log odds cancel in pairs.
        return [int(tree.feature[node]), int(tree.threshold[node]),
                pack(tree, tree.children_left[node]), pack(tree, tree.children_right[node])]
    return [pack(t.tree_) for (t,) in model.estimators_]


def rank(trees, p, context):
    row = features(p, context)
    score = 0
    for node in trees:
        while isinstance(node, list):
            node = node[2 if row[node[0]] <= node[1] else 3]
        score += node
    return score


def evaluate(model, tests):
    # Ties get half credit, then average over alternatives at each onset.
    rng = random.Random(17)
    scores = defaultdict(list)
    for domain, hand, context, pitch, others in tests:
        for mode in ('clean', 'noise'):
            if mode == 'noise':
                # Independently perturb 20% of neighboring notes, leaving
                # both candidates and the target label untouched.
                context = tuple(p + rng.choice([-12, -5, 5, 12]) if p is not None
                                and rng.random() < .2 else p for p in context)
            _, a, b, _ = context
            for task, alternatives in challenges(hand, pitch, others):
                rules = [lambda p: -min(abs(p - a), 12),
                         lambda p: -abs(p - a) - abs(p - b),
                         lambda p: rank(model[hand], p, context)]
                rates = []
                for rule in rules:
                    truth = rule(pitch)
                    compared = [rule(n) for n in alternatives]
                    rates.append(sum((truth > s) + 0.5 * (truth == s) for s in compared) / len(compared))
                scores[mode, domain, hand, task].append(rates)
    for key, rows in sorted(scores.items()):
        print(*key, len(rows), 'previous / both / model', *(f'{sum(col)/len(rows):.2%}' for col in zip(*rows)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--fetch', action='store_true')
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    args.cache.mkdir(exist_ok=True, parents=True)
    training = defaultdict(list)
    tests = []
    with Path(__file__).with_name('voice-sources.tsv').open(encoding='utf-8') as f:
        sources = list(csv.DictReader(f, delimiter='\t'))
    if Counter(r['split'] for r in sources) != {'train': 59, 'test': 25}:
        raise ValueError('Review source split before retraining')
    if len({r['sha256'] for r in sources}) != len(sources):
        raise ValueError('Duplicate source')
    for row in sources:
        solo = row['imslp'] == '-'
        path = args.cache / (row['id'] + ('.mid' if solo else '.mxl'))
        if not path.exists() and args.fetch:
            url = (MUTOPIA if solo else LIEDER) + quote(row['path'])
            data = subprocess.check_output(['curl', '-fsSL', '--retry', '2', '--max-time', '30', url])
        else:
            data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != row['sha256']:
            raise ValueError(f'Source mismatch for {path}')
        if not path.exists():
            path.write_bytes(data)
        rows = list(phrases(data, solo))
        if {row[0] for row in rows} != {'lead', 'bass'}:
            raise ValueError(f'Missing staff in {path}')
        for hand, context, pitch, other in rows:
            if row['split'] == 'train':
                training[hand].append((context, pitch, other))
            else:
                tests.append(('solo' if solo else 'song', hand, context, pitch, other))

    model = {hand: fit(hand, rows) for hand, rows in training.items()}
    evaluate(model, tests)
    if args.write:
        output = ROOT / 'lib/voice-model.json'
        output.write_text(json.dumps(model, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
