"""Controlled attack benchmark from the reviewed historical voice and piano scores."""
import argparse
import csv
import json
import os
import subprocess
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

from training.prepare import MANIFESTS, ROOT, verified
from training.screen import reviewed, trainer

# First eligible item in each volume with >= 15 attacks in each part and
# enough music for two overlapping worker sections. Freeze before evaluation.
STUDIES = ('6877413', '5855622', '6403636', '5069058', '5098659', '6214844',
           '6189644', '6207007', '30509480', '6017336', '6210838', '5016637')
# From the four new evaluation collections and three Schumann volumes.
# No song in any of these volumes contributed training examples.
CHECKS = ('6403758', '6214845', '9134208', '6210961', '6885211', '4978468', '5080752')
# Separate pieces for checking pulse estimation at several playing speeds.
TEMPOS = {'4978478': 87, '4987626': 137, '6885263': 76, '6404394': 109,
          '6214840': 124, '9134397': 94, '6211877': 146}
RATE = 44100
LENGTH = 32
PIANO = """
import {readFileSync} from 'node:fs'
import {practiceAudio} from './lib/piano.ts'
const audio = await practiceAudio({bpm:60, notes:JSON.parse(readFileSync(0, 'utf8'))}, 32)
process.stdout.write(new Uint8Array(await audio.arrayBuffer()).subarray(44))
"""


def attacks(events, bpm=100):
    # Keep exact attacks and staff assignments. Durations here deliberately
    # use fixed articulation, not claims about the source's releases or pedal.
    notes, later = [], {}
    for beat, parts in reversed(events):
        if beat*60 >= (LENGTH-.2)*bpm:
            continue
        start = .2 + float(beat)*(60/bpm)
        for part, pitches in enumerate(parts):
            # A shared piano key on both staves sounds once. Keep the lower
            # staff annotation for the bass comparison.
            for pitch in sorted(pitches - parts[2] if part == 1 else pitches):
                key = pitch if part else 'voice'
                length = min(.52 if part else .74, .93*(later.get(key, LENGTH)-start))
                if length <= 0 or not 21 <= pitch <= 108:
                    raise ValueError('Overlapping unison or unusable attack')
                notes.append(dict(part=part, pitch=pitch, start=start, duration=length,
                                  velocity=.52 if part == 1 else .58))
                later[key] = start
    return notes[::-1]


def render(notes):
    # Reuse the app's CC0 sampled piano. The vowel line is synthetic and
    # carries no text. There is no isolated bass instrument in this mix.
    backing = [n for n in notes if n['part']]
    pcm = subprocess.check_output(['node', '--import', 'tsx', '--input-type=module', '-e', PIANO],
                                  input=json.dumps(backing).encode(), cwd=ROOT)
    piano = resample_poly(np.frombuffer(pcm, dtype='<i2').astype(float)/32768, 441, 320)
    clip = np.zeros(RATE*LENGTH)
    clip[:len(piano)] = piano[:len(clip)]
    for n in notes:
        if n['part']:
            continue
        a = round(n['start']*RATE)
        t = np.arange(round(n['duration']*RATE))/RATE
        hz = 440*2**((n['pitch']-69)/12)
        phase = 2*np.pi*hz*t + .0016*hz*np.sin(2*np.pi*5.4*t)
        voice = sum(np.sin(k*phase)*(1/k + 1.2*np.exp(-((k*hz-680)/180)**2)
                    + .36*np.exp(-((k*hz-1430)/240)**2)) for k in range(1, 14))
        voice *= np.minimum(1, t/.012)*np.clip((n['duration']-t)/.04, 0, 1)
        clip[a:a+len(t)] += .55*voice/np.max(abs(voice))
    return (clip*30000/np.max(abs(clip))).astype('<i2')


def study_sources():
    rows = {r['id']: r for r in reviewed()}
    for name in MANIFESTS:
        with (ROOT/'scripts'/name).open(encoding='utf8') as f:
            for row in csv.DictReader(f, delimiter='\t'):
                if row['imslp'] == '-':
                    continue
                if row['id'] in rows:
                    raise ValueError('Overlapping source manifests')
                if row['split'] in ('test', 'validation'):
                    rows[row['id']] = dict(row, group=row['split'])
    ids = (*STUDIES, *CHECKS, *TEMPOS)
    if len(set(ids)) != len(ids) or not set(ids).issubset(rows):
        raise ValueError('Repeated or unavailable study')
    if any(rows[k]['group'] not in ('validation', 'test', 'english', 'chromatic') for k in (*CHECKS, *TEMPOS)):
        raise ValueError('Audio check must come from an evaluation group')
    return rows


def controls(cache, out, check=None, tempos=False):
    rows = study_sources()
    cases = []
    for name in (TEMPOS if tempos else CHECKS if check else STUDIES):
        row = rows[name]
        folder = check if 'split' in row else cache
        data = verified(folder/(name+'.mxl'), row['sha256'])
        bpm = TEMPOS[name] if tempos else 100
        notes = attacks(list(trainer.voices.song(data)), bpm)
        pcm = render(notes)
        filename = name+'.pcm'
        pcm.tofile(out/filename)
        cases.append(dict(id=name, group=row['group'], file=filename, channels=1, authorized=True, bpm=bpm,
                          notes=[dict(staff=1 if n['part'] == 0 else 2, pitch=n['pitch'],
                                      start=n['start'], duration=n['duration'])
                                 for n in notes if n['part'] != 1]))
    (out/'keyboard.json').write_text(json.dumps(cases, separators=(',', ':'))+'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('output', type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--check', type=Path, help='Use seven more studies. Supply the original score cache.')
    mode.add_argument('--tempos', type=Path, help='Check other tempos. Supply the original score cache.')
    args = parser.parse_args()
    if args.output.resolve().is_relative_to(ROOT):
        parser.error('Keep benchmark audio outside the repository')
    os.umask(0o077)
    args.output.mkdir(parents=True, exist_ok=True)
    controls(args.cache, args.output, args.check or args.tempos, bool(args.tempos))
