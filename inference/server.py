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


class Detector:
    def __init__(self):
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        path = Path(os.environ['PIANO_CHECKPOINT'])
        check(path, 'c3fa9730725bf4a762f1c14bc80cd5986eacda01b026f5a4a2525cd607876141')
        self.piano = PianoTranscription(checkpoint_path=str(path), device='cpu')
        self.separator = None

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
            if route == 'arrange':
                threshold = float(scale) * .08
                notes += line(resample_poly(parts['vocals'], 160, 441), 'lead', 80, 1100, threshold)
                notes += line(resample_poly(parts['bass'], 160, 441), 'bass', 33, 280, threshold)
                piano += resample_poly(parts['guitar'] + parts['other'], 160, 441)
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
            notes.append(dict(source='harmony' if route == 'arrange' else 'piano',
                              start=start, duration=end-start, pitch=pitch,
                              velocity=min(1., max(.01, n['velocity']/127)), confidence=confidence))
        pedals = [[max(0.,float(p['onset_time'])), min(duration,float(p['offset_time']))]
                  for p in result['est_pedal_events'] or [] if p['onset_time'] < duration and p['offset_time'] > 0] if route != 'arrange' else []
        return dict(version=1, beats=beats.tolist(), notes=notes, pedals=pedals)


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer '+token):
            return self.send_error(403)
        if self.path not in ('/piano', '/isolate', '/arrange'):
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
