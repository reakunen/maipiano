"""Private Lambda entry point. The caller supplies a job key, never a media URL."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile

import boto3

bucket = os.environ['S3_BUCKET']
s3 = boto3.client('s3')
detector = None


def load_detector():
    # Cache only versioned, verified weights and code across warm requests.
    digest = os.environ['RUNTIME_SHA256']
    root = Path('/tmp/runtime')
    archive = Path('/tmp/runtime.tar.gz')
    staging = Path('/tmp/unpack')
    if not root.exists():
        if staging.exists():
            shutil.rmtree(staging)
        staging.mkdir()
        try:
            s3.download_file(bucket, f'infra/maipiano-inference/{digest}.tar.gz', str(archive))
            with archive.open('rb') as f:
                if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
                    raise ValueError('Invalid inference package')
            with tarfile.open(archive) as tf:
                tf.extractall(staging, filter='data')
            staging.rename(root)
        finally:
            archive.unlink(missing_ok=True)
    sys.path.insert(0, str(root))
    os.environ.update(TORCH_HOME=str(root/'models'), PIANO_CHECKPOINT=str(root/'piano.pth'),
                      NUMBA_CACHE_DIR='/tmp/numba', MPLCONFIGDIR='/tmp/matplotlib',
                      OPENBLAS_NUM_THREADS='1', OMP_NUM_THREADS='2', XDG_CACHE_HOME='/tmp/cache')
    if (root/'beat-this.ckpt').is_file():
        os.environ['PIANO_BEAT_CHECKPOINT'] = str(root/'beat-this.ckpt')
    from server import Detector
    return Detector()


def handler(event, context):
    global detector
    key = event['key']
    route = event['route']
    channels = event['channels']
    size = event['size']
    if (not re.fullmatch(r'reviews/[0-9a-f]{64}/[0-9a-f-]{36}/audio\.pcm', key)
            or route not in ('piano', 'isolate', 'arrange', 'cover') or channels not in (1, 2)
            or not 0 < size <= 300.1 * 44100 * channels * 2 or size % (channels * 2)):
        raise ValueError('Invalid job')
    offset = event.get('offset', 0)
    length = event.get('length', size)
    if (not isinstance(offset, int) or not isinstance(length, int)
            or offset < 0 or not 0 < length <= 30 * 44100 * channels * 2
            or offset + length > size or offset % (channels * 2) or length % (channels * 2)):
        raise ValueError('Invalid window')
    span = f'{offset}-{offset + length - 1}'
    obj = s3.get_object(Bucket=bucket, Key='app/'+key, Range='bytes='+span)
    with obj['Body'] as stream:
        if (obj['ContentType'] != 'audio/pcm' or obj['ContentLength'] != length
                or obj['ContentRange'] != f'bytes {span}/{size}'):
            raise ValueError('Invalid upload')
        audio = stream.read()
    if len(audio) != length:
        raise ValueError('Incomplete upload')
    if detector is None:
        detector = load_detector()
    result = detector.analyze(audio, route, 44100, channels)
    if len(result['notes']) > 24000:
        raise ValueError('Too many events')
    return result
