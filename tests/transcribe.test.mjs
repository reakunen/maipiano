import assert from 'node:assert/strict'
import test from 'node:test'
import { sampleRate } from '../lib/notation.ts'
import { monoSamples, selectedSamples } from '../lib/transcribe.ts'

function decode(...channels) {
  return monoSamples({
    length: channels[0].length,
    numberOfChannels: channels.length,
    getChannelData: (index) => Float32Array.from(channels[index]),
  })
}

test('normal stereo retains both channels in the worker input', () => {
  assert.deepEqual(decode([0.5, 0, -1], [0, 1, -0.5]), Float32Array.of(0.25, 0.5, -0.75))
})

test('inverted stereo preserves the strongest channel instead of cancelling', () => {
  const channel = [0.5, -1, 0.25]
  assert.deepEqual(decode(channel, [-0.5, 1, -0.25]), Float32Array.from(channel))
  assert.deepEqual(decode([-0.49, 0.99, -0.24], channel), Float32Array.from(channel))
})

test('empty and invalid signals never reach the transcriber', () => {
  assert.throws(() => decode([0, 0], [0, 0]), /silent/)
  assert.throws(() => decode([Number.NaN, 0.5]), /silent/)
})

test('only the selected audio reaches detection and review, leaving the source intact', () => {
  const samples = new Float32Array(sampleRate * 3)
  samples[sampleRate] = 0.25
  samples[2 * sampleRate - 1] = 0.75
  const clip = selectedSamples(samples, { start: 1, end: 2 })
  assert.equal(clip.length, sampleRate)
  assert.equal(clip[0], 0.25)
  assert.equal(clip.at(-1), 0.75)
  assert.equal(selectedSamples(samples), samples)
  assert.throws(() => selectedSamples(samples, { start: 0, end: 1 }), /silent/)
  for (const [start, end] of [
    [-1, 2],
    [2, 1],
    [1, 1],
    [0, 4],
    [NaN, 2],
  ]) {
    assert.throws(() => selectedSamples(samples, { start, end }), /valid section/)
  }
})
