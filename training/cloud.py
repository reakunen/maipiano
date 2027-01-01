"""Refresh the reviewed MaiPiano inputs, run the CPU trainer or verify a previous build."""
import argparse
import base64
import json
import os
import re
import subprocess
import time
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory

from training.prepare import CONTROL_DIGEST, ROOT, prepare, sha

STACK = 'maipiano-training'
PROJECT = STACK + '-cover'
REGION = 'us-west-2'
AWS = ['aws', '--profile', 'maipiano', '--region', REGION, '--no-cli-pager']
# CloudFormation parameter prefix, CodeBuild environment name and S3 key prefix.
INPUTS = {
    'scores.zip': ('Scores', 'datasets'),
    'controls.json': ('Controls', 'benchmarks'),
    'cover-model.json': ('Baseline', 'models'),
    'trainer.zip': ('Trainer', 'sources'),
    'wheels.zip': ('Wheels', 'dependencies'),
}
DEFAULT = Path.home()/'.cache/maipiano-cover/aws-training'


def aws(*args):
    output = subprocess.check_output([*AWS, *args, '--output', 'json'])
    return json.loads(output) if output else {}


def training_bucket():
    name = aws('cloudformation', 'describe-stacks', '--stack-name', STACK + '-data',
               '--query', "Stacks[0].Outputs[?OutputKey=='Bucket'].OutputValue | [0]")
    if not name or not re.fullmatch(r'maipiano-training-data-trainingdata-[a-z0-9]+', name):
        raise ValueError('Unrecognized training data stack')
    if (aws('s3api', 'get-bucket-location', '--bucket', name)['LocationConstraint'] != REGION
            or aws('s3api', 'get-bucket-versioning', '--bucket', name)['Status'] != 'Enabled'):
        raise ValueError('Expected versioned Oregon training storage')
    block = aws('s3api', 'get-public-access-block', '--bucket', name)['PublicAccessBlockConfiguration']
    if not all(block[k] for k in ('BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy',
                                  'RestrictPublicBuckets')):
        raise ValueError('Training storage requires full S3 Block Public Access')
    return name


def checksum(digest):
    return base64.b64encode(bytes.fromhex(digest)).decode()


def download(bucket, key, path, expected=None):
    info = aws('s3api', 'get-object', '--bucket', bucket, '--key', key,
               '--checksum-mode', 'ENABLED', str(path))
    digest = sha(path.read_bytes())
    if (info.get('VersionId') in (None, 'null', '') or info.get('ServerSideEncryption') != 'AES256'
            or info.get('ChecksumSHA256') != checksum(digest) or expected and digest != expected):
        raise ValueError(f'Unverified object {key}')
    return digest


def publish(bucket, path, digest):
    key = f'{INPUTS[path.name][1]}/{digest}/{path.name}'
    command = [*AWS, 's3api', 'put-object', '--bucket', bucket, '--key', key,
               '--body', str(path), '--server-side-encryption', 'AES256', '--if-none-match', '*',
               '--checksum-algorithm', 'SHA256', '--checksum-sha256', checksum(digest)]
    request = subprocess.run(command, capture_output=True, text=True)
    # A repeated deploy may reuse an existing, byte-identical snapshot.
    if request.returncode and '(PreconditionFailed)' not in request.stderr:
        raise RuntimeError(request.stderr.strip())
    with TemporaryDirectory() as scratch:
        download(bucket, key, Path(scratch)/path.name, digest)
    print('Verified', path.name, digest, flush=True)


def input_pins(environment, bucket):
    env = {e['name']: e['value'] for e in environment}
    inputs = {name: env[param.upper()] for name, (param, _) in INPUTS.items()}
    if (env['TRAINING_BUCKET'] != bucket or inputs['controls.json'] != CONTROL_DIGEST
            or not all(re.fullmatch('[a-f0-9]{64}', d) for d in inputs.values())):
        raise ValueError('Unexpected training project inputs')
    return inputs


def restore(out):
    if any(out.iterdir()):
        raise ValueError('Use --output with an empty external folder')
    bucket = training_bucket()
    env = aws('codebuild', 'batch-get-projects', '--names', PROJECT,
              '--query', 'projects[0].environment.environmentVariables')
    with TemporaryDirectory(dir=out) as tmp:
        for name, digest in input_pins(env, bucket).items():
            key = f'{INPUTS[name][1]}/{digest}/{name}'
            download(bucket, key, Path(tmp)/name, digest)
        for name in INPUTS:
            (Path(tmp)/name).replace(out/name)
    print('Verified the current training snapshot in', out)


def deploy(out, cache, first):
    bucket = training_bucket()
    controls = None
    if not first:
        controls = out/'frozen-controls.json'
        download(bucket, f'benchmarks/{CONTROL_DIGEST}/controls.json', controls, CONTROL_DIGEST)
    # Always rebuild the allowlisted packages. Never upload an arbitrary folder.
    prepare(cache, out, controls)
    args = []
    for name, (param, _) in INPUTS.items():
        path = out/name
        digest = sha(path.read_bytes())
        publish(bucket, path, digest)
        args.append(f'{param}Digest={digest}')
    subprocess.run([*AWS, 'cloudformation', 'deploy', '--stack-name', STACK,
                    '--template-file', str(ROOT/'infra/training.yaml'),
                    '--parameter-overrides', *args, '--capabilities', 'CAPABILITY_IAM',
                    '--tags', 'Application=MaiPiano', 'Purpose=training',
                    '--no-fail-on-empty-changeset'], check=True)


def wait(build_id):
    previous, deadline = None, time.monotonic()+17*60
    while True:
        build = aws('codebuild', 'batch-get-builds', '--ids', build_id, '--query',
                    'builds[0].{id:id,phase:currentPhase,status:buildStatus,env:environment.environmentVariables}')
        if not build or build['id'] != build_id:
            raise ValueError('Training build unavailable')
        if previous != build['phase']:
            print(build['phase'], build['status'], flush=True)
            previous = build['phase']
        if build['status'] != 'IN_PROGRESS':
            return build
        if time.monotonic() > deadline:
            raise TimeoutError('Stopped waiting. Use report with the same run ID to resume.')
        time.sleep(8)


def verify(build, report, digest, bucket):
    inputs = input_pins(build['env'], bucket)
    if (report['schema'] != 1 or report['build'] != build['id'] or report['inputs'] != inputs
            or report['baseline']['sha256'] != inputs['cover-model.json']
            or report['candidate']['sha256'] != digest or report['productionApproved'] is not False):
        raise ValueError('Run provenance or candidate checksum mismatch')
    decision = ('blocked' if report['failures'] else
                'reproduced' if digest == inputs['cover-model.json'] else 'needs-pianist-review')
    if report['decision'] != decision:
        raise ValueError('Inconsistent training decision')
    return decision


def results(out, build_id):
    # Only inspect runs of this specific project. Use the build's own input
    # pins so updating the stack later does not change the historical result.
    project, run_id = build_id.split(':', 1)
    if project != PROJECT or str(uuid.UUID(run_id)) != run_id:
        raise ValueError('Invalid training run ID')
    build = wait(build_id)
    if build['status'] != 'SUCCEEDED':
        print('Build', build['status'], '— inspect /aws/codebuild/' + PROJECT)
    bucket = training_bucket()
    dest = out/'runs'/run_id
    dest.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest) as tmp:
        report, model = Path(tmp)/'report.json', Path(tmp)/'cover-model.json'
        download(bucket, f'runs/{run_id}/report.json', report)
        digest = download(bucket, f'runs/{run_id}/cover-model.json', model)
        body = json.loads(report.read_bytes())
        decision = verify(build, body, digest, bucket)
        for path in (model, report):
            path.replace(dest/path.name)
    print(decision, digest, dest)
    for split, scores in body['candidate']['scores'].items():
        print(split, body['works'][split], 'works, accuracy', round(scores['accuracy'], 4),
              'macro F1', round(scores['macroF1'], 4))
    if decision == 'blocked' or build['status'] != 'SUCCEEDED':
        raise SystemExit('Training failed or blocked. See the build logs and report.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=DEFAULT)
    commands = parser.add_subparsers(dest='command', required=True)
    update = commands.add_parser('deploy', help='Package approved data and update only the training project')
    update.add_argument('--cache', type=Path, default=DEFAULT.parent)
    update.add_argument('--bootstrap-controls', action='store_true', help='First upload of local controls')
    commands.add_parser('restore', help='Download and verify the active snapshot into an empty --output')
    commands.add_parser('run', help='Start one on-demand build and verify the result')
    commands.add_parser('report', help='Resume checks on an existing run').add_argument('run_id', type=uuid.UUID)
    args = parser.parse_args()
    out = args.output.resolve()
    if out.is_relative_to(ROOT):
        parser.error('Keep training outputs outside the repository')
    os.umask(0o077)
    out.mkdir(parents=True, exist_ok=True)
    if args.command == 'restore':
        restore(out)
    elif args.command == 'deploy':
        deploy(out, args.cache, args.bootstrap_controls)
    else:
        if args.command == 'run':
            build_id = aws('codebuild', 'start-build', '--project-name', PROJECT,
                           '--idempotency-token', str(uuid.uuid4()), '--query', 'build.id')
        else:
            build_id = f'{PROJECT}:{args.run_id}'
        print('Build', build_id, flush=True)
        results(out, build_id)


if __name__ == '__main__':
    main()
