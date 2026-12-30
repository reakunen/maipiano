import { analyzeAudio, checkPassage, ReviewRejected } from '../lib/openai-notation'
import { reserveReview } from '../lib/review-budget'
import { infer } from '../lib/specialist'
import { clarifyMix } from '../lib/mix'
import { scorePerformance } from '../lib/performance'
import { applyCorrections, passage, safeRevision } from '../lib/passage'
import type { JobOptions } from '../lib/collection'
import type { Score } from '../lib/score'
import { scoreSchema } from '../lib/score-schema'

async function funded<T>(bytes: number, work: () => Promise<T>) {
  const release = await reserveReview(bytes)
  if (!release) return
  try {
    return await work()
  } catch (error) {
    if (error instanceof ReviewRejected) {
      if (error.reason === 'credits') console.warn('MAIPIANO_OPENAI_CREDITS_EXHAUSTED')
      await release()
    }
    // An uncertain request may have been billed. Keep its reservation.
  }
}

function mono22(pcm: ArrayBuffer, channels: 1 | 2) {
  const source = new Int16Array(pcm)
  const output = new Int16Array(Math.ceil(source.length / (channels * 2)))
  for (let i = 0; i < output.length; i++) {
    const j = i * channels * 2
    let sum = 0
    const width = Math.min(2 * channels, source.length - j)
    for (let k = 0; k < width; k++) sum += source[j + k]
    output[i] = Math.round(sum / width)
  }
  return output.buffer
}

export async function runPipeline(pcm: ArrayBuffer, draft: Score, opts?: JobOptions, key?: string) {
  if (opts?.specialist) {
    const raw = await infer(pcm, opts.specialist, 44100, opts.channels, key)
    const mix = opts.specialist === 'arrange'
    const performance = mix && (draft.adaptive || draft.level !== 'Advanced') ? clarifyMix(raw, pcm, opts.channels) : raw
    const score = scorePerformance(draft, performance, mix)
    // The isolated piano can legitimately cover just part of a recording.
    if (opts.specialist !== 'isolate') {
      const span = (s: Score) => (60 * (s.notes.at(-1)!.start - s.notes[0].start)) / s.bpm
      const reference = draft.notes.length ? span(draft) : pcm.byteLength / (44100 * 2 * opts.channels)
      if (span(score) + 1 < 0.8 * reference) throw new Error('Incomplete performance')
    }
    if (opts.gpt) {
      const window = passage(performance, mono22(pcm, opts.channels))
      if (window) {
        const checked = await funded(window.clip.byteLength, async () => {
          const edits = await checkPassage(window.clip, window.rows)
          const corrected = applyCorrections(performance, window.eligible, edits)
          const candidate = scorePerformance(draft, corrected, mix)
          if (!safeRevision(score, candidate)) return
          return candidate
        }).catch(() => undefined)
        if (checked) return { score: checked, outcome: 'assisted' as const }
      }
    }
    return { score, outcome: 'specialist' as const }
  }
  if (opts && !opts.gpt) return
  const score = await funded(pcm.byteLength, () => analyzeAudio(pcm, draft, new AbortController().signal))
  if (score) return { score: scoreSchema.parse(score), outcome: 'hybrid' as const }
}
