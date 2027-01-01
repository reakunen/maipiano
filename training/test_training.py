"""Offline tests for the inputs, quality gates and AWS result checks."""
import json
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch
from zipfile import ZipFile

from training import cloud, prepare, run


class Packaging(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root/'scores').mkdir()
        (self.root/'scripts').mkdir()
        override = patch.object(prepare, 'ROOT', self.root)
        override.start()
        self.addCleanup(override.stop)
        header = 'id\tsplit\timslp\tsha256\tpath\n'
        lines = [header]
        for n in range(104):
            split = 'train' if n < 58 else 'validation' if n < 84 else 'test'
            data = str(n).encode()
            (self.root/'scores'/f'{n}.mxl').write_bytes(data)
            lines.append(f'{n}\t{split}\t1\t{prepare.sha(data)}\t{split}/{n}/song.mxl\n')
        self.manifest = self.root/'scripts'/prepare.MANIFESTS[0]
        self.manifest.write_text(''.join(lines))
        (self.root/'scripts'/prepare.MANIFESTS[1]).write_text(header+'105\ttrain\t-\tdummy\tsolo.mid\n')

    def test_allowlist_and_reproducible_zip(self):
        (self.root/'scores'/'extra.mxl').write_bytes(b'ignored')
        (self.root/'unrelated.wav').write_bytes(b'ignored')
        files = prepare.dataset(self.root)
        self.assertEqual(sum(k.endswith('.mxl') for k in files), 104)
        self.assertFalse(any('extra' in k or k.endswith(('.wav', '.mid')) for k in files))
        a, b = self.root/'a.zip', self.root/'b.zip'
        prepare.archive(a, files)
        prepare.archive(b, dict(reversed(list(files.items()))))
        self.assertEqual(a.read_bytes(), b.read_bytes())
        with ZipFile(a) as z:
            self.assertEqual(z.namelist(), sorted(files))

    def test_changed_score_and_symlink_rejected(self):
        score = self.root/'scores/0.mxl'
        score.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            prepare.dataset(self.root)
        score.unlink()
        (self.root/'redirect').write_bytes(b'0')
        score.symlink_to(self.root/'redirect')
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            prepare.dataset(self.root)

    def test_family_leakage_and_wrong_split_rejected(self):
        text = self.manifest.read_text()
        self.manifest.write_text(text.replace('test/84/', 'train/84/'))
        with self.assertRaisesRegex(ValueError, 'overlapping'):
            prepare.dataset(self.root)
        self.manifest.write_text(text.replace('\tvalidation\t', '\ttrain\t').replace('validation/', 'train/'))
        with self.assertRaisesRegex(ValueError, 'split'):
            prepare.dataset(self.root)

    def test_control_or_dependency_substitutions_rejected(self):
        (self.root/'controls.json').write_text('[]')
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            prepare.benchmarks(self.root)
        (self.root/'training').mkdir()
        (self.root/'training/requirements.txt').write_text('pkg==1 --hash=sha256:'+prepare.sha(b'valid'))
        (self.root/'pkg.whl').write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError, 'pinned'):
            prepare.wheels(self.root)
        (self.root/'wanted.whl').write_bytes(b'valid')
        self.assertEqual(prepare.wheels(self.root), {'wheels/wanted.whl': b'valid'})


class Quality(unittest.TestCase):
    def setUp(self):
        scores = {split: dict(accuracy=.65, majority=.60, macroF1=.41, logLoss=.90)
                  for split in ('validation', 'test')}
        controls = [
            {'name': name, 'pass': 'phrase', 'mode': 'cover', 'meter': 4, 'pickup': True,
             'bpm': 100, 'tempos': deepcopy(spec['tempos']), 'conflicts': 0, 'invalidMeasures': 0,
             'octaveErrors': 0, 'bassRestFilled': .04, 'melodyRestFilled': 0,
             'melody': dict(hits=spec['melody'], extra=0, offsetF1=.71),
             'bass': dict(hits=30, extra=spec['extras'], offsetF1=.34)}
            for name, spec in run.CONTROLS.items()
        ]
        self.base = dict(scores=scores, controls=controls)

    def test_matching_holdouts_pass_and_regressions_block(self):
        self.assertEqual(run.regressions(self.base, self.base), [])
        for key, worse in [('accuracy', .59), ('macroF1', .4), ('logLoss', 1.1)]:
            with self.subTest(key=key):
                candidate = deepcopy(self.base)
                candidate['scores']['validation'][key] = worse
                self.assertTrue(run.regressions(self.base, candidate))

    def test_timing_and_both_hands_even_if_shared_code_changes(self):
        for key, bad in [('conflicts', 1), ('invalidMeasures', 1), ('pass', 'raw'), ('tempos', []),
                         ('octaveErrors', 1), ('bass', None), ('melody', None), ('pickup', False)]:
            with self.subTest(key=key):
                changed = deepcopy(self.base)
                changed['controls'][1][key] = bad
                self.assertTrue(run.regressions(changed, changed))
        for hand in ('bass', 'melody'):
            for key, worse in [('hits', 1), ('extra', 32), ('offsetF1', .2)]:
                candidate = deepcopy(self.base)
                candidate['controls'][0][hand][key] = worse
                self.assertIn('steady ' + hand, run.regressions(self.base, candidate))
            candidate = deepcopy(self.base)
            candidate['controls'][0][hand+'RestFilled'] += .02
            self.assertIn('steady '+hand+'RestFilled', run.regressions(self.base, candidate))

    def test_export_probability_parity(self):
        model = json.loads((prepare.ROOT/'lib/cover-model.json').read_bytes())
        probabilities = run.predict(model, [0]*12+[24, 24]+[0]*4)
        self.assertEqual([round(x, 5) for x in probabilities], [.56615, .09458, .05472, .14933, .13522])


class Verification(unittest.TestCase):
    def test_input_writes_are_scoped_conditional_and_verified_on_retries(self):
        path = Path('/scratch/scores.zip')
        digest = prepare.sha(b'scores')
        key = f'datasets/{digest}/scores.zip'
        with patch.object(cloud.subprocess, 'run') as send, patch.object(cloud, 'download') as read:
            send.return_value = Mock(returncode=1, stderr='(PreconditionFailed)')
            with patch('builtins.print'):
                cloud.publish('bucket', path, digest)
            command = send.call_args.args[0]
            for flag, value in [('--profile', 'maipiano'), ('--region', 'us-west-2'),
                                ('--bucket', 'bucket'), ('--key', key), ('--if-none-match', '*'),
                                ('--checksum-sha256', cloud.checksum(digest))]:
                self.assertEqual(command[command.index(flag)+1], value)
            self.assertEqual(read.call_args.args[:2], ('bucket', key))
            self.assertEqual(read.call_args.args[-1], digest)
            send.return_value = Mock(returncode=1, stderr='(AccessDenied)')
            with self.assertRaisesRegex(RuntimeError, 'AccessDenied'):
                cloud.publish('bucket', path, digest)
            read.assert_called_once()

    def test_no_build_queries_for_other_projects_or_invalid_run_ids(self):
        with patch.object(cloud, 'aws') as call:
            for bad in ['other:1234', cloud.PROJECT+':../../other', cloud.PROJECT+':']:
                with self.assertRaises(ValueError):
                    cloud.results(Path('.'), bad)
            call.assert_not_called()

    def test_disallow_public_unversioned_or_unrelated_training_storage(self):
        name = 'maipiano-training-data-trainingdata-private'
        location = dict(LocationConstraint='us-west-2')
        block = dict(BlockPublicAcls=True, IgnorePublicAcls=True, BlockPublicPolicy=True,
                     RestrictPublicBuckets=False)
        for calls in [['other-bucket'], [name, dict(LocationConstraint='us-east-1')],
                      [name, location, dict(Status='Suspended')],
                      [name, location, dict(Status='Enabled'), dict(PublicAccessBlockConfiguration=block)]]:
            with patch.object(cloud, 'aws', side_effect=calls), self.assertRaises(ValueError):
                cloud.training_bucket()

    def test_result_is_bound_to_build_and_inputs_and_never_promotes(self):
        inputs = {filename: prepare.sha(filename.encode()) for filename in cloud.INPUTS}
        inputs['controls.json'] = prepare.CONTROL_DIGEST
        env = [dict(name=param.upper(), value=inputs[key]) for key, (param, _) in cloud.INPUTS.items()]
        build = dict(id='test', env=env+[dict(name='TRAINING_BUCKET', value='bucket')])
        digest = inputs['cover-model.json']
        report = dict(build='test', inputs=inputs, candidate=dict(sha256=digest), baseline=dict(sha256=digest),
                      schema=1, decision='reproduced', productionApproved=False, failures=[])
        self.assertEqual(cloud.verify(build, report, digest, 'bucket'), 'reproduced')
        for change in [dict(productionApproved=True), dict(build='different'), dict(inputs={}),
                       dict(decision='pass'), dict(failures=['dropped attacks'])]:
            with self.assertRaises(ValueError):
                cloud.verify(build, report | change, digest, 'bucket')
        with self.assertRaises(ValueError):
            cloud.verify(build, report, 'incorrect digest', 'bucket')
        new = prepare.sha(b'new')
        report.update(candidate=dict(sha256=new), decision='needs-pianist-review')
        self.assertEqual(cloud.verify(build, report, new, 'bucket'), 'needs-pianist-review')
        report.update(failures=['playability'], decision='blocked')
        self.assertEqual(cloud.verify(build, report, new, 'bucket'), 'blocked')

    def test_reject_unversioned_corrupted_or_unencrypted_response(self):
        with TemporaryDirectory() as temp:
            path = Path(temp)/'report.json'
            path.write_bytes(b'abc')
            digest = prepare.sha(b'abc')
            data = dict(VersionId='v1', ServerSideEncryption='AES256', ChecksumSHA256=cloud.checksum(digest))
            with patch.object(cloud, 'aws', return_value=data):
                self.assertEqual(cloud.download('bucket', 'key', path, digest), digest)
                with self.assertRaises(ValueError):
                    cloud.download('bucket', 'key', path, 'mismatch')
            for wrong in [dict(VersionId='null'), dict(ChecksumSHA256=''), dict(ServerSideEncryption=None)]:
                with patch.object(cloud, 'aws', return_value=data | wrong), self.assertRaises(ValueError):
                    cloud.download('bucket', 'key', path)


if __name__ == '__main__':
    unittest.main()
