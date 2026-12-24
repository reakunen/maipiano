import assert from 'node:assert/strict'
import test from 'node:test'
import { monoSamples } from '../lib/transcribe.ts'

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
