import { BasicPitch, outputToNotesPoly } from '@spotify/basic-pitch'
import * as tf from '@tensorflow/tfjs'
import { sampleRate as rate } from './notation'
import type { Score } from './score'
import type { DetectionInput, DetectionMessage, SampleSettings } from './transcribe'

const send = (message: DetectionMessage) => self.postMessage(message)

// Basic Pitch v1 processes two-second windows with 15 context frames at
// either end. Keep only the center and use the actual input stride for timing.
const windowSamples = 2 * rate - 256
const margin = 15 * 256
const stride = windowSamples - 2 * margin

class ModelAccessError extends Error {}

// TensorFlow uses this loader for the manifest and each relative weights file.
async function fetchModelAsset(url: string) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', mode: 'same-origin' })
  if (response.status === 401) throw new ModelAccessError('Sign in again to transcribe this recording.')
  if (response.status === 403)
    throw new ModelAccessError('Choose the recording you purchased or complete checkout first.')
  if (!response.ok) throw new ModelAccessError('Could not load the transcriber. Please try again.')
  return response
}

async function detect(samples: Float32Array, order: string) {
  await tf.ready()
  const detector = new BasicPitch(
    tf.loadGraphModel('/api/transcribe/' + order + '/model.json', { fetchFunc: fetchModelAsset }),
  )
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
    send({ progress: 0.1 + 0.82 * Math.min(1, (pos + stride) / samples.length) })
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

type Notes = Score['notes']

// Score candidate tempos against nearby attack intervals. Local comparisons
// tolerate rubato better than forcing the last note to align with the first.
function tempo(attacks: number[]) {
  if (attacks.length < 3 || attacks[attacks.length - 1] - attacks[0] < 1.5) return 100
  const intervals: number[] = []
  for (let i = 0; i < attacks.length; i++) {
    for (let j = i + 1; j < attacks.length && j <= i + 12; j++) {
      const interval = attacks[j] - attacks[i]
      if (interval > 6) break
      intervals.push(interval)
    }
  }
  if (!intervals.length) return 100
  let best = 100
  let bestFit = -Infinity
  for (let bpm = 55; bpm <= 170; bpm++) {
    let fit = 0
    for (const interval of intervals) {
      const position = (interval * bpm) / 60
      const eighths = Math.round(position * 2)
      const error = position - eighths / 2
      fit += (eighths % 2 ? 0.66 : 1) * Math.exp(-80 * error * error)
    }
    fit *= 1 - 0.00003 * (bpm - 100) ** 2
    if (fit > bestFit) {
      bestFit = fit
      best = bpm
    }
  }
  return best
}

// Choose a key signature that minimizes written accidentals. Relative major
// and minor keys share the same signature, so this does not assume a mode.
function keySignature(notes: Notes) {
  if (notes.length < 8) return 0
  const counts = new Array<number>(12).fill(0)
  for (const note of notes) counts[note.pitch % 12]++
  const diatonic = [0, 2, 4, 5, 7, 9, 11]
  let best = 0
  let bestFit = -Infinity
  for (let fifths = -5; fifths <= 6; fifths++) {
    const tonic = (60 + 7 * fifths) % 12
    const matches = diatonic.reduce((n, step) => n + counts[(tonic + step) % 12], 0)
    const fit = matches - Math.abs(fifths) * 0.01 * notes.length
    if (fit > bestFit) {
      bestFit = fit
      best = fifths
    }
  }
  return best
}

function quantize(events: Notes, sample?: SampleSettings) {
  const attacks: number[] = []
  for (const event of events) {
    // Keep notes struck within 45 ms together as one chord.
    if (!attacks.length || event.start - attacks[attacks.length - 1] > 0.045) attacks.push(event.start)
    event.start = attacks[attacks.length - 1]
  }
  const bpm = sample?.bpm ?? tempo(attacks)
  const snap = (seconds: number) => Math.round((seconds * bpm) / 15) / 4
  const notes: Notes = []
  const last = new Map<number, Notes[number]>()
  for (const event of events) {
    const start = snap(event.start - attacks[0]) + (sample?.pickupOffset ?? 0)
    const duration = Math.max(0.25, snap(event.duration))
    const prior = last.get(event.pitch)
    if (prior && prior.start === start) {
      prior.duration = Math.max(prior.duration, duration)
      prior.velocity = Math.max(prior.velocity, event.velocity)
      continue
    }
    if (prior) prior.duration = Math.min(prior.duration, start - prior.start)
    const note = { ...event, start, duration }
    notes.push(note)
    last.set(event.pitch, note)
  }
  return { bpm, notes, fifths: keySignature(notes) }
}

self.onmessage = async ({ data }: MessageEvent<DetectionInput>) => {
  try {
    const events = await detect(data.mono, data.order)
    if (!events.length) {
      send({ error: 'No clear notes found. Try a recording with one instrument and less background noise.' })
      return
    }
    send({ progress: 0.96 })
    send(quantize(events, data.sample))
  } catch (error) {
    send({
      error:
        error instanceof ModelAccessError
          ? error.message
          : 'Could not analyze this recording. Reload and try a shorter clip.',
    })
  }
}
