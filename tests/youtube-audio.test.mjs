import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../src/commands/extract.ts', import.meta.url))
const video = 'https://youtu.be/Test_ID-123?t=42&list=ignored'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'extract-audio-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  // Never resolve a real downloader, even if the operator has activated a virtualenv.
  function run(...args) {
    return spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), cli, ...args], {
      cwd,
      env: { HOME: cwd, PATH: cwd },
      encoding: 'utf8',
    })
  }
  function downloader(script) {
    writeFileSync(join(cwd, 'yt-dlp'), '#!/bin/sh\n' + script, { mode: 0o700 })
  }
  return { run, downloader, directory: join(cwd, 'output', 'youtube-audio') }
}

test('extract-audio requires one YouTube video URL and reports missing tools', (t) => {
  const { run, directory } = fixture(t)
  assert.match(run().stderr, /Usage:/)
  assert.match(run(video, video).stderr, /Usage:/)
  assert.match(run('https://example.org/watch?v=Test_ID-123').stderr, /single YouTube/)
  const missing = run(video)
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /Install yt-dlp/)
  assert.deepEqual(readdirSync(directory), [])
})

test('extract-audio passes only a canonical video URL and publishes a new MP3 once', (t) => {
  const { run, downloader, directory } = fixture(t)
  downloader(`printf '%s\\n' "$@" > audio.mp3`)
  const result = run(video)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readdirSync(directory), ['Test_ID-123.mp3'])
  const file = join(directory, 'Test_ID-123.mp3')
  const args = readFileSync(file, 'utf8').trim().split('\n')
  assert.deepEqual(args.slice(-2), ['--', 'https://www.youtube.com/watch?v=Test_ID-123'])
  assert.ok(args.includes('--no-playlist') && args.includes('--embed-metadata'))
  assert.equal(args[args.indexOf('--format') + 1], 'bestaudio/best')
  assert.equal(args[args.indexOf('--audio-format') + 1], 'mp3')
  assert.equal(args[args.indexOf('--audio-quality') + 1], '320K')
  assert.equal(args[args.indexOf('--postprocessor-args') + 1], 'ExtractAudio+ffmpeg_o:-ar 44100 -ac 2')
  downloader('echo replacement > audio.mp3')
  assert.match(run(video).stderr, /already exists/)
  assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n'), args)
})

test('failed and skipped extractions leave no partial files or success message', (t) => {
  const { run, downloader, directory } = fixture(t)
  for (const script of ['echo partial > audio.mp3\nexit 7', 'exit 0', ': > audio.mp3']) {
    downloader(script)
    const result = run(video)
    assert.equal(result.status, 1)
    assert.doesNotMatch(result.stdout, /complete/)
    assert.match(result.stderr, /exit 7|No MP3/)
    assert.deepEqual(readdirSync(directory), [])
  }
})
