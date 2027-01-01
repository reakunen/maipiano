"""Original controlled multitracks. Render synthetic vowels, chords, bass and drums to a private cache."""
import argparse
import json
from pathlib import Path

import numpy as np

RATE = 44100


def render(root, change):
    # A pickup, two related themes, an instrumental answer and a silent bar.
    chords = [(41, 4), (45, 3), (43, 4), (40, 3), (41, 4), (38, 3), (43, 4), (36, 4),
              (41, 4), (45, 3), (43, 4), None, (41, 4), (38, 3), (43, 4), (36, 4)]
    theme = [[69, 69, 72, 76], [76, 72, 71], [67, 79, 74, 71, 69], [67, 71, 64],
             [69, 72, 72, 77], [77, 76, 74], [71, 74, 79, 74], [72]]
    rhythms = {5: [0, 1, 1.5, 2.5, 3], 4: [0, .5, 1.5, 3], 3: [0, 1.5, 2], 1: [0]}
    rng = np.random.default_rng(72)

    def clock(beat):
        return .2 + .6 * min(beat, 33) + (.51 if change else .6) * max(0, beat - 33)

    data = np.zeros((4, round(RATE * clock(65))), dtype=np.float32)
    notes = []

    def tone(track, pitch, beat, length, volume):
        start = clock(beat)
        sec = clock(beat + length) - start
        i, n = round(start * RATE), int(sec * RATE)
        t = np.arange(n) / RATE
        hz = 440 * 2 ** ((pitch - 69) / 12)
        phase = 2 * np.pi * hz * t
        if track == 0:
            # A vowel with small pitch drift, vibrato and changing formants.
            formant = rng.choice([510, 680, 770])
            phi = phase + .0016 * hz * np.sin(2*np.pi*5.4*t) + .9*np.exp(-70*t)
            wave = sum(np.sin(k*phi) * (1/k + 1.2*np.exp(-((k*hz-formant)/180)**2)
                       + .36*np.exp(-((k*hz-1430)/240)**2)) for k in range(1, 14))
            wave /= np.max(abs(wave))
        elif track == 1:
            wave = (.75*np.sin(phase) + .2*np.sin(2*phase) + .1*np.sin(3*phase)) * np.exp(-t)
        else:
            wave = sum(np.sin(k*phase) / k for k in range(1, 7)) * np.exp(-3.2*t)
        wave *= np.minimum(1, t/.012) * np.clip((sec-t)/.04, 0, 1)
        data[track, i:i+n] += volume * wave
        if track < 2:
            notes.append(dict(start=start, duration=sec, pitch=pitch, staff=track+1))

    tone(0, 67, 0, .84, .48)
    for bar, chord in enumerate(chords):
        if not chord:
            continue
        base = 1 + bar * 4
        if bar not in (8, 9):
            line = theme[bar % 8]
            times = rhythms[len(line)] + [3.8]
            for j, p in enumerate(line):
                tone(0, p, base + times[j], times[j+1] - times[j] - .1, .5)
        bass, third = chord
        for step in range(4):
            beat = base + step
            if step % 2 == 0:
                tone(1, bass, beat, 1.85, .33)
            if bar != 3 or step == 0:
                for p in (bass+12, bass+12+third, bass+19):
                    tone(2, p, beat, .88, .072 if bar < 8 else .095)
            i = round(clock(beat)*RATE)
            t = np.arange(6000) / RATE
            pulse = np.sin(2*np.pi*(95-270*t)*t) if step % 2 == 0 else rng.normal(size=len(t)) * .33
            data[3, i:i+len(t)] += .24*pulse*np.exp(-35*t)
    name = 'drift' if change else 'steady'
    mix = np.stack([data.sum(axis=0), data.sum(axis=0)-.4*data[2]], axis=1)
    (np.clip(mix, -1, 1)*32000).astype('<i2').tofile(root/f'{name}.pcm')
    return dict(file=name+'.pcm', authorized=True, channels=2, route='arrange', level='Adaptive',
                scoreOffsetSeconds=clock(0)-3*.6, beats=[clock(i) for i in range(65)],
                downbeats=[clock(i) for i in range(1, 65, 4)], notes=notes)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    root = parser.parse_args().directory
    root.mkdir(parents=True, exist_ok=True)
    (root/'controls.json').write_text(json.dumps([render(root, b) for b in (False, True)]))
