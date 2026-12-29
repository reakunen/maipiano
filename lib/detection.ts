import type { Score } from './score'
import { BasicPitch, outputToNotesPoly } from '@spotify/basic-pitch'
import * as tf from '@tensorflow/tfjs'
import { sampleRate as rate } from './notation'

type Notes = Score['notes']
// Basic Pitch v1 processes two-second windows with 15 context frames at
// either end. Keep only the center and use the actual input stride for timing.
const windowSamples = 2 * rate - 256
const margin = 15 * 256
const stride = windowSamples - 2 * margin

export async function detect(
  samples: Float32Array,
  model: Promise<tf.GraphModel>,
  progress: (value: number) => void,
) {
  await tf.ready()
  const detector = new BasicPitch(model)
  await detector.model
  const frames: number[][] = []
  const onsets: number[][] = []
  const input = new Float32Array(windowSamples)
  let secondsPerFrame = 0
  for (let pos = 0; pos < samples.length; pos += stride) {
    input.fill(0)
    input.set(samples.subarray(Math.max(pos - margin, 0), pos + stride + margin), Math.max(0, margin - pos))
    // Scope each window independently. The high-level evaluateModel API
    // retains tensors across windows, which is expensive for full tracks.
    tf.engine().startScope()
    try {
      const tensor = tf.tensor3d(input, [1, windowSamples, 1])
      const [activations, attacks] = await detector.evaluateSingleFrame(tensor, 0)
      const energy = detector.unwrapOutput(activations)
      secondsPerFrame = stride / rate / energy.shape[0]
      // TF.js 3's asynchronous WebGL readback assumes a window object.
      // Reading synchronously here blocks only this worker.
      frames.push(...energy.arraySync())
      onsets.push(...detector.unwrapOutput(attacks).arraySync())
    } finally {
      tf.engine().endScope()
    }
    progress(0.1 + 0.82 * Math.min(1, (pos + stride) / samples.length))
  }
  const length = Math.ceil(samples.length / rate / secondsPerFrame)
  frames.length = onsets.length = Math.min(length, frames.length)
  // Prefer the model's attacks. If none fired, fall back to detecting
  // changes in energy. Skip the expensive residual scan in both modes.
  const decode = (infer: boolean) => outputToNotesPoly(frames, onsets, 0.5, 0.31, 6, infer, null, null, false)
  const attacks = decode(false)
  const candidates = (attacks.length ? attacks : decode(true))
    .filter((event) => event.amplitude >= 0.32)
    .map((event) => ({
      pitch: event.pitchMidi,
      start: event.startFrame * secondsPerFrame,
      duration: event.durationFrames * secondsPerFrame,
      velocity: Math.min(1, event.amplitude * 1.2),
    }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  return removeEchoes(candidates, samples)
}

// Estimate power near a single key's fundamental over a Hann window.
// Differentiate a new strike from a pedal sustain that the model has
// re-triggered when an unrelated piano key was struck.
function power(samples: Float32Array, pitch: number, center: number) {
  const omega = (2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12)) / rate
  const coef = 2 * Math.cos(omega)
  const middle = Math.round(center * rate)
  const radius = Math.round(0.05 * rate)
  let prev = 0,
    older = 0
  for (let i = -radius; i < radius; i++) {
    const y = (samples[middle + i] ?? 0) * (1 + Math.cos((Math.PI * i) / radius)) + coef * prev - older
    older = prev
    prev = y
  }
  return prev * prev + older * older - coef * prev * older
}

function removeEchoes(events: Notes, samples: Float32Array) {
  const clean: Notes = []
  const last = new Map<number, Notes[number]>()
  for (let i = 0; i < events.length; i++) {
    const event = events[i]
    const previous = last.get(event.pitch)
    if (previous && previous.start + previous.duration >= event.start - 0.07) {
      const before = power(samples, event.pitch, event.start - 0.055)
      const after = power(samples, event.pitch, event.start + 0.055)
      if (before > 0 && after < 1.35 * before) {
        previous.duration = event.start + event.duration - previous.start
        continue
      }
    }
    // Soft partials above a strong concurrent fundamental can sound
    // like extra octave notes. Keep soft independent melody notes.
    if (event.velocity < 0.58) {
      const near = events.slice(Math.max(0, i - 10), i + 11)
      if (
        near.some(
          (n) =>
            Math.abs(n.start - event.start) < 0.05 &&
            [12, 19, 24, 28, 31, 36].includes(event.pitch - n.pitch) &&
            n.velocity > 1.42 * event.velocity,
        )
      )
        continue
    }
    last.set(event.pitch, event)
    clean.push(event)
  }
  return clean
}
