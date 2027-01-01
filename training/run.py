"""Fit a candidate and compare the exported trees with a pinned reference."""
import hashlib
import importlib.util
import json
import math
import os
import shutil
import subprocess
import sys
from collections import Counter, defaultdict
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory

from sklearn.metrics import accuracy_score, f1_score, log_loss

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('trainer', ROOT/'scripts/train-cover.py')
trainer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trainer)

# The candidate and the baseline use the same decoder. Hold a few checks
# constant too, so a regression in that shared decoder cannot pass by tying.
CONTROLS = {
    'steady': dict(tempos=[], melody=45, extras=29),
    'drift': dict(tempos=[dict(start=36, bpm=117.6)], melody=44, extras=27),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def predict(model, row):
    prob = []
    for forest in model['trees']:
        logit = 0.
        for tree in forest:
            while isinstance(tree, list):
                feature, threshold, left, right = tree
                tree = left if row[feature] <= threshold else right
            logit += tree
        prob.append(math.exp(logit))
    total = sum(prob)
    return [p / total for p in prob]


def evaluate(path, rows):
    model = json.loads(path.read_text())
    if model['labels'] != trainer.LABELS or len(model['trees']) != len(trainer.LABELS):
        raise ValueError('Incompatible texture labels')
    majority = Counter(y for _, y in rows['train']).most_common(1)[0][0]
    results = {}
    for split, samples in rows.items():
        x, y = zip(*samples)
        probabilities = [predict(model, features) for features in x]
        prediction = [p.index(max(p)) for p in probabilities]
        results[split] = dict(windows=len(y), majority=y.count(majority)/len(y),
                              accuracy=float(accuracy_score(y, prediction)),
                              macroF1=float(f1_score(y, prediction, average='macro')),
                              logLoss=float(log_loss(y, probabilities)))
    # Load the same JS worker logic in a fresh process for each set of weights.
    with TemporaryDirectory() as tmp:
        shutil.copyfile(path, Path(tmp)/'cover-model.json')
        replay = Path(tmp)/'replay.cjs'
        shutil.copyfile(ROOT/'training/replay.cjs', replay)
        controls = json.loads(subprocess.check_output(['node', str(replay)], cwd=ROOT, timeout=60))
    return dict(sha256=digest(path), version=model['version'], scores=results, controls=controls)


def regressions(baseline, candidate):
    failures = []
    for split in ('validation', 'test'):
        old, new = (m['scores'][split] for m in [baseline, candidate])
        if new['accuracy'] < new['majority']:
            failures.append(split + ' below majority')
        for metric in ('accuracy', 'macroF1'):
            if new[metric] < old[metric] - 1e-8:
                failures.append(f'{split} {metric}')
        if new['logLoss'] > old['logLoss'] + 1e-6:
            failures.append(split + ' log loss')
    if [c['name'] for c in candidate['controls']] != list(CONTROLS):
        raise ValueError('Missing replay controls')
    for old, new in zip(baseline['controls'], candidate['controls'], strict=True):
        name = new['name']
        floor = CONTROLS[name]
        if (name != old['name'] or new['pass'] != 'phrase' or new['mode'] != 'cover'
                or new['invalidMeasures'] or new['conflicts']):
            failures.append(name + ' coverage or playability')
        if (not new['pickup'] or new['meter'] != 4 or new['bpm'] != 100
                or new['tempos'] != floor['tempos']):
            failures.append(name + ' timing')
        if (not new['melody'] or new['melody']['hits'] < floor['melody']
                or not new['bass'] or new['bass']['hits'] < 30
                or new['bass']['extra'] > floor['extras'] or new['octaveErrors']):
            failures.append(name + ' reference attacks')
        for key in ('octaveErrors', 'melodyRestFilled', 'bassRestFilled'):
            if new[key] > old[key] + 1e-6:
                failures.append(f'{name} {key}')
        for hand in ('melody', 'bass'):
            if (not new[hand] or not old[hand] or new[hand]['extra'] > old[hand]['extra']
                    or new[hand]['hits'] < old[hand]['hits']
                    or new[hand]['offsetF1'] < old[hand]['offsetF1']):
                failures.append(f'{name} {hand}')
    return failures


def run():
    # Only operate in the standalone build directory. Never replace the
    # development model, source manifests or any production artifact.
    if ROOT != Path.cwd() or (ROOT/'lib').exists() or not (ROOT/'scores/manifests').is_dir():
        raise ValueError('Run inside an unpacked training workspace')
    for manifest in ('voice-sources.tsv', 'cover-validation.tsv'):
        shutil.copyfile(ROOT/'scores/manifests'/manifest, ROOT/'scripts'/manifest)
    output = ROOT/'result'
    output.mkdir()
    path = output/'cover-model.json'
    model = trainer.train(ROOT/'scores', False)
    path.write_text(json.dumps(model, separators=(',', ':')) + '\n')
    rows, works = defaultdict(list), Counter()
    for split, events in trainer.data(ROOT/'scores', False):
        rows[split].extend(trainer.windows(events))
        works[split] += 1
    baseline = evaluate(ROOT/'cover-model.json', rows)
    candidate = evaluate(path, rows)
    failures = regressions(baseline, candidate)
    decision = ('blocked' if failures else 'reproduced' if baseline['sha256'] == candidate['sha256']
                else 'needs-pianist-review')
    report = dict(schema=1, decision=decision, failures=failures, productionApproved=False,
                  works=works, candidate=candidate, baseline=baseline,
                  inputs={name: digest(ROOT/name) for name in
                          ['scores.zip', 'controls.json', 'cover-model.json', 'trainer.zip', 'wheels.zip']},
                  build=os.getenv('CODEBUILD_BUILD_ID', 'local'),
                  runtime=dict(python=sys.version.split()[0], sklearn=version('scikit-learn'),
                               node=subprocess.check_output(['node', '--version'], text=True).strip()))
    (output/'report.json').write_text(json.dumps(report, indent=2, allow_nan=False) + '\n')
    print('MAIPIANO_TRAINING', decision, candidate['sha256'])
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(run())
