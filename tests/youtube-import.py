"""Offline test for scripts/extract-youtube.py. Needs the importer environment and FFmpeg."""
import hashlib
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


class VideoImport(unittest.TestCase):
    def test_private_import(self):
        script = Path(__file__).resolve().parents[1] / 'scripts' / 'extract-youtube.py'
        importer = runpy.run_path(str(script))
        with tempfile.TemporaryDirectory() as directory:
            video = Path(directory) / 'export.mp4'
            subprocess.run([
                'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=256x144:r=10',
                '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:v', 'libx264',
                '-c:a', 'aac', str(video),
            ], check=True)
            original = video.read_bytes()
            owner = 'a' * 64
            args = [str(script), str(video), '--owner', owner, '--bucket', 'fixture-bucket',
                    '--video', 'https://youtu.be/Test_ID-123?t=1']
            uploads = []
            run = subprocess.run

            def local_only(command, *args, **kwargs):
                if command[0] != 'aws':
                    return run(command, *args, **kwargs)
                self.assertIn('--if-none-match', command)
                self.assertEqual(command[command.index('--profile') + 1], 'maipiano')
                self.assertEqual(command[command.index('--region') + 1], 'us-west-2')
                self.assertEqual(command[command.index('--bucket') + 1], 'fixture-bucket')
                audio = Path(command[command.index('--body') + 1])
                if '--original-video' in sys.argv:
                    self.assertEqual(audio.read_bytes(), original)
                    self.assertEqual(command[command.index('--content-type') + 1], 'video/mp4')
                else:
                    self.assertEqual(command[command.index('--content-type') + 1], 'audio/mpeg')
                self.assertAlmostEqual(importer['duration'](audio), 2, delta=0.1)
                uploads.append(command[command.index('--key') + 1])

            with patch.object(sys, 'argv', args), patch.object(subprocess, 'run', local_only):
                importer['main']()
            digest = hashlib.sha256(b'Test_ID-123').hexdigest()
            self.assertEqual(uploads, [f'app/users/{owner}/audio/youtube/{digest}.mp3'])
            args[2:4] = ['--publish-for-download']
            with patch.object(sys, 'argv', args), patch.object(subprocess, 'run', local_only):
                importer['main']()
            self.assertEqual(uploads[-1], f'app/users/catalog/audio/youtube/{digest}.mp3')
            args.append('--original-video')
            with patch.object(sys, 'argv', args), patch.object(subprocess, 'run', local_only):
                importer['main']()
            self.assertEqual(uploads[-1], f'app/users/catalog/audio/youtube/{digest}.video')
            args[2:3] = ['--owner', owner]
            with patch.object(sys, 'argv', args), patch.object(subprocess, 'run', local_only):
                importer['main']()
            self.assertEqual(uploads[-1], f'app/users/{owner}/audio/youtube/{digest}.video')
            self.assertEqual(video.read_bytes(), original)
            self.assertEqual(list(Path(directory).iterdir()), [video])


if __name__ == '__main__':
    unittest.main()
