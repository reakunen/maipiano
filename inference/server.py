"""Private, single-inference CPU worker. Run behind a TLS proxy outside loopback."""
import hashlib
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import librosa
import numpy as np
import torch
from demucs.apply import apply_model
from demucs.pretrained import get_model
from piano_transcription_inference import PianoTranscription
from scipy.ndimage import median_filter
from scipy.signal import resample_poly


def check(path, digest):
    with open(path, 'rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
            raise ValueError('Unexpected model file')


def line(signal, source, low, high, floor):
    """Track a single pitched line. Drop quiet bleed and short unstable runs."""
    if len(signal) < 2048 or np.max(np.abs(signal)) < floor:
        return []
    hop = 320
    hz, voiced, prob = librosa.pyin(signal, sr=16000, hop_length=hop, fmin=low, fmax=high)
    rms = librosa.feature.rms(y=signal, hop_length=hop)[0]
    pitches = np.where(voiced & (rms > floor) & (prob >= .3), np.rint(librosa.hz_to_midi(hz)), 0)
    edges = np.flatnonzero(np.diff(pitches, prepend=-1, append=-1))
    return [dict(source=source, pitch=int(pitches[i]), start=int(i)*.02, duration=int(j-i)*.02,
                 velocity=min(1., .5 + float(rms[i:j].mean()) * 3), confidence=float(prob[i:j].mean()))
            for i, j in zip(edges, edges[1:]) if pitches[i] and j-i >= 4]


def bass_attacks(signal, events):
    """pYIN waits for a few periods. Recover the energy attack before pitch settles."""
    hop = 160
    energy = librosa.feature.rms(y=signal, frame_length=320, hop_length=hop)[0]
    refined = []
    for note in events:
        point = round(note['start']*100)
        stop = note['start'] + note['duration']
        last = refined[-1]['start'] + refined[-1]['duration'] if refined else 0
        begin = max(0, point-10, int(np.ceil(last*100)))
        peak = np.max(energy[point:point+5], initial=0.)
        start = note['start']
        # A change of pitch over sustained energy is not an earlier attack.
        if peak and begin < point and energy[begin] < .15*peak:
            candidates = np.flatnonzero(energy[begin:point] >= .35*peak)
            if len(candidates):
                i = begin + int(candidates[0])
                if np.min(energy[i:point+1]) >= .2*peak:
                    start = i/100
        refined.append(dict(note, start=start, duration=stop-start))
    return refined


def vocal_events(signal, strength, floor):
    """Turn 10 ms CREPE estimates into stable sung pitches, preserving separate attacks."""
    peak = strength.argmax(axis=1)
    confidence = strength.max(axis=1)
    # Interpolate around the strongest peak only. Averaging across competing
    # harmonics would create a pitch that neither voice actually sang.
    bins = np.clip(peak[:, None] + np.arange(-4, 5), 0, strength.shape[1] - 1)
    weights = np.take_along_axis(strength, bins, axis=1)
    center = (weights * bins).sum(axis=1) / np.maximum(weights.sum(axis=1), 1e-9)
    midi = 69 + 12 * np.log2(10 / 440) + (1997.379408 + 20 * center) / 100
    rms = librosa.feature.rms(y=signal, frame_length=640, hop_length=160)[0]
    key = np.rint(median_filter(midi, size=5))
    supported = ((confidence >= .5) & (rms >= floor) & (abs(midi - key) < .65)
                 & (key >= 39) & (key <= 84))
    pitches = np.where(supported, key, 0)
    edges = np.flatnonzero(np.diff(pitches, prepend=-1, append=-1))
    events = []
    for i, j in zip(edges, edges[1:]):
        if not pitches[i] or j-i < 5:
            continue
        # Rejoin vibrato and brief pitch-tracker dropouts. A real break
        # in the vocal energy preserves repeated syllables at the same pitch.
        if events and events[-1][2] == pitches[i]:
            a, b, pitch = events[-1]
            if i-b <= 6 and rms[b-1:i+1].min() > .55 * min(rms[a:b].max(), rms[i:j].max()):
                events[-1] = (a, j, pitch)
                continue
        events.append((i, j, pitches[i]))
    result = []
    for i, j, pitch in events:
        quality = float(confidence[i:j].mean())
        if j-i < 8 and quality < .75:
            continue
        result.append(dict(source='lead', pitch=int(pitch), start=int(i)*.01,
                           duration=min(int(j)*.01, len(signal)/16000)-int(i)*.01,
                           velocity=min(1., .5 + float(rms[i:j].mean()) * 3), confidence=quality))
    return result


def vocal_line(signal, floor):
    if len(signal) < 2048 or np.max(np.abs(signal)) < floor:
        return []
    import torchcrepe
    if not hasattr(torchcrepe.infer, 'model'):
        check(Path(torchcrepe.__file__).parent/'assets/tiny.pth',
              'd4993eea36ed1a0ad9ac549c740dae5265b049ce72004f00c2f59e01c0be8432')
    frames = torchcrepe.preprocess(torch.from_numpy(signal)[None, :], 16000,
                                  hop_length=160, batch_size=128)
    strength = torch.cat([torchcrepe.infer(batch, 'tiny') for batch in frames])
    return vocal_events(signal, strength.numpy(), floor)


def reliable_beats(pulse, bars):
    """Reject rapid clusters of beat/downbeat predictions on noisy clips."""
    if len(pulse) < 5:
        return False
    gaps = np.diff(pulse)
    if np.mean((gaps >= .28) & (gaps <= 1.3)) < .85:
        return False
    bar_beats = np.diff(np.searchsorted(pulse, bars))
    return len(bar_beats) < 2 or np.mean((bar_beats >= 2) & (bar_beats <= 12)) >= .8


class Detector:
    def __init__(self):
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        path = Path(os.environ['PIANO_CHECKPOINT'])
        check(path, 'c3fa9730725bf4a762f1c14bc80cd5986eacda01b026f5a4a2525cd607876141')
        self.piano = PianoTranscription(checkpoint_path=str(path), device='cpu')
        self.separator = None
        self.beat_tracker = None

    @torch.inference_mode()
    def analyze(self, data, route, rate, channels):
        samples = np.frombuffer(data, dtype='<i2').reshape(-1, channels).T.astype('float32') / 32768
        duration = samples.shape[1] / rate
        mono = samples.mean(axis=0)
        power = np.mean(samples**2, axis=1)
        if np.mean(mono**2) < .01 * power.max():
            mono = samples[power.argmax()]
        if not np.any(np.abs(mono) > .0001):
            return dict(version=1, beats=[], notes=[], pedals=[])
        notes = []
        evidence = {}
        mix = route in ('arrange', 'cover')
        piano = resample_poly(mono, 16000, rate)
        # Preserve timing evidence from the full mix even when separating stems.
        beats = librosa.beat.beat_track(y=piano, sr=16000, hop_length=256, units='time')[1]
        if route != 'piano':
            if self.separator is None:
                check(Path(torch.hub.get_dir()) / 'checkpoints/5c90dfd2-34c22ccb.th',
                      '34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd')
                self.separator = get_model('htdemucs_6s').eval()
            stereo = resample_poly(samples, 44100, rate, axis=1)
            track = torch.from_numpy(stereo).expand(2, -1)
            scale = track.std().clamp_min(1e-6)
            stems = apply_model(self.separator, (track / scale)[None], shifts=0, split=True,
                                overlap=.25, progress=False)[0] * scale
            parts = dict(zip(self.separator.sources, stems.mean(dim=1).numpy()))
            piano = resample_poly(parts['piano'], 160, 441)
            if mix:
                threshold = float(scale) * .08
                notes += vocal_line(resample_poly(parts['vocals'], 160, 441), threshold)
                bass = resample_poly(parts['bass'], 160, 441)
                events = line(bass, 'bass', 33, 280, threshold)
                notes += bass_attacks(bass, events) if route == 'cover' and events else events
                piano += resample_poly(parts['guitar'] + parts['other'], 160, 441)
                if route == 'cover':
                    # A quiet vocal stem can mean the melody was assigned to an
                    # instrument. Keep this competing line separate from singing.
                    upper = piano + resample_poly(parts['vocals'], 160, 441)
                    evidence['candidates'] = vocal_line(upper, threshold)
                    checkpoint = os.getenv('PIANO_BEAT_CHECKPOINT')
                    if checkpoint and duration >= 4:
                        if self.beat_tracker is None:
                            from beat_this.inference import Audio2Beats
                            check(checkpoint, '8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331')
                            self.beat_tracker = Audio2Beats(checkpoint_path=checkpoint, device='cpu', dbn=False)
                        pulse, bars = self.beat_tracker(mono, rate)
                        if reliable_beats(pulse, bars):
                            beats = pulse[pulse < duration]
                            evidence['downbeats'] = bars[bars < duration].tolist()
        result = self.piano.transcribe(piano, None)
        attacks = result['output_dict']['reg_onset_output']
        for n in result['est_note_events']:
            start = max(0., float(n['onset_time']))
            end = min(duration, float(n['offset_time']))
            pitch = n['midi_note']
            if end <= start or not 21 <= pitch <= 108:
                continue
            i = int(round(start * 100))
            confidence = float(np.max(attacks[max(0, i-2):i+3, pitch-21], initial=0.))
            notes.append(dict(source='harmony' if mix else 'piano',
                              start=start, duration=end-start, pitch=pitch,
                              velocity=min(1., max(.01, n['velocity']/127)), confidence=confidence))
        pedals = [[max(0.,float(p['onset_time'])), min(duration,float(p['offset_time']))]
                  for p in result['est_pedal_events'] or [] if p['onset_time'] < duration and p['offset_time'] > 0] if not mix else []
        return dict(version=1, beats=beats.tolist(), notes=notes, pedals=pedals, **evidence)


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer '+token):
            return self.send_error(403)
        if self.path not in ('/piano', '/isolate', '/arrange', '/cover'):
            return self.send_error(404)
        try:
            length = int(self.headers['Content-Length'])
            channels = int(self.headers['X-Channels'])
            rate = int(self.headers['X-Sample-Rate'])
            if (rate not in (22050, 44100) or channels not in (1, 2)
                    or not 0 < length <= 300.1*rate*channels*2 or length % (2*channels)):
                return self.send_error(400)
            self.connection.settimeout(30)
            data = self.rfile.read(length)
            if len(data) != length:
                return self.send_error(400)
            body = json.dumps(detector.analyze(data, self.path[1:], rate, channels), allow_nan=False).encode()
        except Exception as exc:
            print('Inference failed:', type(exc).__name__, flush=True)
            return self.send_error(422)
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    token = os.environ['PIANO_INFERENCE_TOKEN']
    if len(token) < 32:
        raise ValueError('Configure a private worker token')
    detector = Detector()
    HTTPServer(('127.0.0.1', int(os.getenv('PIANO_PORT', '8793'))), Handler).serve_forever()
