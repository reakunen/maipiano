"""Local ablation of source separation, vocal tracking, beat tracking and bass."""
import argparse
import csv
import json
import resource
import subprocess
import time
from pathlib import Path

import librosa
import numpy as np
import torch
import torchcrepe
from beat_this.inference import Audio2Beats
from demucs.apply import apply_model
from demucs.pretrained import get_model
from scipy.signal import resample_poly

from server import bass_attacks, check, line, vocal_events


def historical(root, fetch):
    folder = root/'history'
    folder.mkdir(exist_ok=True)
    manifest = Path(__file__).resolve().parents[1]/'scripts/cover-history.tsv'
    with manifest.open() as f:
        for row in csv.DictReader(f, delimiter='\t'):
            path = folder/(row['id']+'.mp3')
            if fetch and not path.exists():
                url = 'https://citizen-dj.labs.loc.gov/audio/samplepacks/loc-jukebox-popular/'+row['path']
                subprocess.run(['curl', '-fsSL', '--retry', '2', '-o', str(path), url], check=True)
            check(path, row['sha256'])
            audio, _ = librosa.load(path, sr=44100, mono=True)
            # A bounded, reproducible stress sample, with no hand-selected passages.
            start = max(0, len(audio)//2 - 3*44100)
            clip = audio[start:start+6*44100]
            yield row['id'], np.stack([clip, clip])


def vocal(signal, floor, size):
    if np.max(np.abs(signal)) < floor:
        return []
    frames = torchcrepe.preprocess(torch.from_numpy(signal)[None], 16000, hop_length=160, batch_size=128)
    strength = torch.cat([torchcrepe.infer(batch, size) for batch in frames])
    return vocal_events(signal, strength.numpy(), floor)


@torch.inference_mode()
def compare(root, history, fetch):
    torch.set_num_threads(4)
    check(root/'final0.ckpt', '8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331')
    tracker = Audio2Beats(checkpoint_path=str(root/'final0.ckpt'), device='cpu', dbn=False)
    base = Path(torch.hub.get_dir())/'checkpoints'
    check(base/'955717e8-8726e21a.th', '8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4')
    check(base/'5c90dfd2-34c22ccb.th', '34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd')
    assets = Path(torchcrepe.__file__).parent/'assets'
    check(assets/'full.pth', '133225604dedd2e4005f8bbd1bd0a2ec073ba8b7a6cd31ff6d5edbbfa3539986')
    check(assets/'tiny.pth', 'd4993eea36ed1a0ad9ac549c740dae5265b049ce72004f00c2f59e01c0be8432')
    separators = {name: get_model(name).eval() for name in ['htdemucs', 'htdemucs_6s']}
    controls = [(name, np.fromfile(root/(name+'.pcm'), dtype='<i2').reshape(-1, 2).T.astype('float32')/32768)
                for name in ['steady', 'drift']]
    for name, data in historical(root, fetch) if history else controls:
        report = {}
        costs = {}
        start = time.perf_counter()
        mono = data.mean(axis=0)
        report['librosa'] = librosa.beat.beat_track(y=resample_poly(mono, 160, 441),
                                                    sr=16000, hop_length=256, units='time')[1].tolist()
        costs['librosa'] = time.perf_counter()-start
        start = time.perf_counter()
        beats, bars = tracker(mono, 44100)
        report.update(beatThis=beats.tolist(), downbeats=bars.tolist())
        costs['beatThis'] = time.perf_counter()-start
        for key, model in separators.items():
            start = time.perf_counter()
            track = torch.from_numpy(data)
            scale = track.std().clamp_min(1e-6)
            stems = apply_model(model, (track / scale)[None], shifts=0, split=True,
                                overlap=.25, progress=False)[0] * scale
            parts = dict(zip(model.sources, stems.mean(dim=1).numpy()))
            costs[key] = time.perf_counter()-start
            floor = float(scale)*.08
            bass = resample_poly(parts['bass'], 160, 441)
            start = time.perf_counter()
            report[key+'-bass'] = line(bass, 'bass', 33, 280, floor)
            if not history:
                report[key+'-refined'] = bass_attacks(bass, report[key+'-bass'])
            costs[key+'-bass'] = time.perf_counter()-start
            if not history:
                resample_poly(parts['bass'], 1, 2).astype('<f4').tofile(root/f'{name}-{key}.bass')
            lead = resample_poly(parts['vocals'], 160, 441)
            for size in (['tiny'] if key == 'htdemucs' else ['tiny', 'full']):
                start = time.perf_counter()
                report[key+'-'+size] = vocal(lead, floor, size)
                costs[key+'-'+size] = time.perf_counter()-start
            if not history:
                upper = sum(parts[s] for s in parts if s not in ('bass', 'drums'))
                report[key+'-upper'] = vocal(resample_poly(upper, 160, 441), floor, 'tiny')
        report.update(seconds=len(mono)/44100, costs=costs, maxRSS=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
        (root/(name+'.ablation.json')).write_text(json.dumps(report))
        print(name, round(sum(costs.values()), 2), 's', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--history', action='store_true')
    parser.add_argument('--fetch', action='store_true')
    args = parser.parse_args()
    compare(args.directory, args.history, args.fetch)
