"""Package reviewed inputs only. This module never talks to AWS."""
import argparse
import csv
import hashlib
import json
import re
import subprocess
from collections import Counter
from pathlib import Path
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
MANIFESTS = ('voice-sources.tsv', 'cover-validation.tsv')
# Only the two original studies from cover-fixtures.py and the exact reviewed
# detector responses are permitted. This cache can also contain other media.
CONTROLS = [
    ('steady', 'f726202e7304284523674888e9f1a8ef4f790116868a9c09b81f49b28298a44c',
     'db0570624fac52b62863dd4951ac636bda57db9ecf7e3af50558954c090d695c'),
    ('drift', '3936ea97e21fd01ba8ac6570d845358011bec4b2d4017439e98fdfba74711bef',
     '685b620f3ccca1255db1341b67739f403b5c9ef43aa6e1a7582ac8d3a6e38a1c'),
]
REFERENCE = '2a8c652bb28c124fe308f8586701b6453f927278f6ac57c8b3f9de37dd37903c'


CONTROL_DIGEST = 'daeee555aa6c1b01fa66f807d42e828f1bfcdd3af0cd1737c0a799856d29dc6b'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verified(path, digest):
    data = path.read_bytes()
    if path.is_symlink() or sha(data) != digest:
        raise ValueError(f'Unreviewed input {path.name}')
    return data


def archive(path, entries):
    # Stable order, permissions and timestamp produce a content-addressed object.
    with ZipFile(path, 'w') as z:
        for name, content in sorted(entries.items()):
            z.writestr(ZipInfo(name), content)


def dataset(cache):
    files = {}
    hashes, groups, counts = set(), {}, Counter()
    for manifest in MANIFESTS:
        path = ROOT/'scripts'/manifest
        with path.open(encoding='utf8') as f:
            for row in csv.DictReader(f, delimiter='\t'):
                if row['imslp'] == '-':
                    continue
                if not re.fullmatch(r'[0-9]+', row['id']):
                    raise ValueError('Expected a numeric score ID')
                name = row['id'] + '.mxl'
                digest, split = row['sha256'], row['split']
                cycle = row['path'].rsplit('/', 2)[0]
                if name in files or digest in hashes or groups.setdefault(cycle, split) != split:
                    raise ValueError('Duplicate or overlapping score families')
                files[name] = verified(cache/'scores'/name, digest)
                hashes.add(digest)
                counts[split] += 1
        files['manifests/'+manifest] = path.read_bytes()
    if counts != {'train': 58, 'validation': 26, 'test': 20}:
        raise ValueError('Unexpected training split')
    return files


def benchmarks(cache):
    references = json.loads(verified(cache/'controls.json', REFERENCE))
    result = []
    for ref, (name, pcm, digest) in zip(references, CONTROLS, strict=True):
        sections = json.loads(verified(cache/'verified'/(pcm+'-2-cover.json'), digest))
        frames = max(s['offset'] + s['length'] for s in sections)
        result.append(dict(name=name, frames=frames, notes=ref['notes'], sections=sections))
    return json.dumps(result, separators=(',', ':')).encode()


def wheels(folder):
    required = (ROOT/'training/requirements.txt').read_text()
    expected = set(re.findall(r'sha256:([a-f0-9]{64})', required))
    result = {}
    for wheel in folder.glob('*.whl'):
        data = wheel.read_bytes()
        digest = sha(data)
        if digest in expected:
            result['wheels/'+wheel.name] = data
            expected.remove(digest)
    if expected or not result:
        raise ValueError('Download the pinned CPython 3.11 Linux wheels first')
    return result


def prepare(cache, out, controls=None):
    if out.resolve().is_relative_to(ROOT):
        raise ValueError('Keep training packages outside the repository')
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    archive(out/'scores.zip', dataset(cache))
    archive(out/'wheels.zip', wheels(out/'wheels'))
    if controls:
        # Allow a fresh checkout to reuse the frozen benchmark from the data stack.
        data = verified(controls, CONTROL_DIGEST)
    else:
        data = benchmarks(cache)
        if sha(data) != CONTROL_DIGEST:
            raise ValueError('Unexpected benchmark digest')
    (out/'controls.json').write_bytes(data)
    (out/'cover-model.json').write_bytes((ROOT/'lib/cover-model.json').read_bytes())
    replay = subprocess.check_output([
        str(ROOT/'node_modules/.bin/esbuild'), 'training/replay.mjs', '--platform=node',
        '--format=cjs', '--bundle', '--target=node22', '--external:./cover-model.json',
        '--external:@aws-sdk/client-lambda',
    ], cwd=ROOT)
    bundle = {name: (ROOT/name).read_bytes() for name in [
        'scripts/train-cover.py', 'scripts/train-voices.py',
        'training/run.py', 'training/requirements.txt',
    ]}
    bundle['training/replay.cjs'] = replay
    bundle['training/zod-LICENSE'] = (ROOT/'node_modules/zod/LICENSE').read_bytes()
    archive(out/'trainer.zip', bundle)
    print('Prepared 104 scores, two controls, baseline, dependencies and trainer.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--controls', type=Path)
    args = parser.parse_args()
    prepare(args.cache, args.output, args.controls)
