"""Learn short left-hand movements and release probabilities. Requires mido.
Only allow listed public-domain Mutopia transcriptions. No customer audio.
"""
import argparse
import csv
import hashlib
import json
import subprocess
from collections import Counter, defaultdict, deque
from pathlib import Path
from statistics import median

import mido

HERE = Path(__file__).resolve().parent


def bass_line(path):
    song = mido.MidiFile(path)
    tracks = [t for t in song.tracks if t.name.lower().startswith(('down', 'bass'))]
    if len(tracks) != 1:
        raise ValueError(f'Expected one left-hand staff in {path}')
    now = 0
    pending = defaultdict(deque)
    attacks = defaultdict(list)
    for msg in tracks[0]:
        now += msg.time
        if msg.type not in ('note_on', 'note_off'):
            continue
        queue = pending[msg.channel, msg.note]
        if msg.type == 'note_on' and msg.velocity:
            queue.append(now)
        elif queue:
            start = queue.popleft()
            attacks[start].append((msg.note, now - start))
    if any(pending.values()) or not attacks:
        raise ValueError(f'Invalid note pairs in {path}')
    # Keep one onset per chord. Exclude block chords from the motion model.
    line = [(at, *min(notes), len(notes)) for at, notes in sorted(attacks.items())]
    return line, song.ticks_per_beat


def examples(line, beat):
    gaps = [b[0] - a[0] for a, b in zip(line, line[1:])]
    for i in range(1, len(line) - 1):
        a, b, c = line[i-1:i+2]
        step, gap = gaps[i-1:i+1]
        if not beat / 6 <= gap <= beat:
            continue
        # Normalize to local pulse. A missing onset can double the usual gap.
        nearby = gaps[max(0, i-4):i] + gaps[i+1:i+5]
        if len(nearby) >= 4:
            ratio = gap / median(nearby)
            bucket = sum(ratio > bound for bound in (1.25, 1.75, 2.25))
            yield 'release', (bucket, int(b[2] >= 0.95 * gap))
        if max(a[3], b[3], c[3]) != 1 or not beat / 6 <= step <= beat:
            continue
        # Fit only connected passages and avoid encoding jumps at rests.
        if a[2] < 0.8 * step or b[2] < 0.8 * gap:
            continue
        x, y = b[1] - a[1], c[1] - b[1]
        if max(abs(x), abs(y)) <= 12 and (x or y):
            yield 'motion', (x, y)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--fetch', action='store_true', help='Fetch missing public-domain MIDI files')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    split = {k: defaultdict(list) for k in ('train', 'test')}
    with (HERE / 'bass-sources.tsv').open() as f:
        for row in csv.DictReader(f, delimiter='\t'):
            path = args.cache / (row['mutopia_id'] + '.mid')
            if args.fetch and not path.exists():
                url = 'https://www.mutopiaproject.org/ftp/' + row['path']
                subprocess.run(['curl', '-fsS', '--max-time', '30', url, '-o', str(path)], check=True)
            if hashlib.sha256(path.read_bytes()).hexdigest() != row['sha256']:
                raise ValueError(f'Unverified input: {path}')
            data = split[row['split']]
            line, beat = bass_line(path)
            data['sizes'].append(len(line))
            for task, pair in examples(line, beat):
                data[task].append(pair)

    train, test = split['train'], split['test']
    motions = Counter(train['motion'])
    releases = Counter(train['release'])
    model = {
        'motion': [[motions[i, j] for j in range(-12, 13)] for i in range(-12, 13)],
        'release': [[releases[i, j] for j in range(2)] for i in range(4)],
    }
    for name, data in split.items():
        print(name, len(data['sizes']), 'scores,', sum(data['sizes']), 'left-hand attacks,',
              len(data['motion']), 'connected movements,', len(data['release']), 'releases')
    print('Release counts [short, connected]:', model['release'])
    # Hide the middle note of each held-out triple, keeping both neighbours.
    # Compare against the shortest movement. Split credit for tied scores.
    def accuracy(rank, octave=False):
        hits = 0
        total = 0
        for x, y in test['motion']:
            candidates = {i: rank(i, x+y-i) for i in range(-12, 13) if abs(x+y-i) <= 12}
            if octave:
                candidates = {i: v for i, v in candidates.items() if abs(i - x) in (0, 12)}
                if len(candidates) < 2:
                    continue
            total += 1
            best = max(candidates.values())
            if candidates[x] == best:
                hits += 1 / sum(s == best for s in candidates.values())
        return total, round(100 * hits / total, 2)

    print('Masked middle pitch, % exact: shortest', accuracy(lambda x, y: -abs(x)-abs(y)),
          'learned', accuracy(lambda x, y: motions[x, y]))
    print('Octave ambiguity, % exact: shortest', accuracy(lambda x, y: -abs(x)-abs(y), True),
          'learned', accuracy(lambda x, y: motions[x, y], True))
    output = HERE.parent / 'lib' / 'bass-model.json'
    output.write_text(json.dumps(model, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
