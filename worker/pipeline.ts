import { analyzeAudio, checkPassage, ReviewRejected } from '../lib/openai-notation'
import { reserveReview } from '../lib/review-budget'
import { infer } from '../lib/specialist'
import { clarifyMix } from '../lib/mix'
import { scorePerformance, type Performance } from '../lib/performance'
import { stabilizeSinging } from '../lib/cover-vocals'
import { pianoCover } from '../lib/piano-cover'
import { coverVersion } from '../lib/cover-texture'
import { scoreSeconds } from '../lib/tempo'
import type { Specialist } from '../lib/notation'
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

// Shared with offline A/B evaluation. Preserve the existing detector and
// authorization boundaries regardless of which arrangement pass succeeds.
export function specialistScore(
  pcm: ArrayBuffer,
  draft: Score,
  raw: Performance,
  specialist: Specialist,
  channels: 1 | 2,
  arrangeCover = pianoCover,
) {
  const span = (s: Score) => scoreSeconds(s, s.notes.at(-1)!.start) - scoreSeconds(s, s.notes[0].start)
  const reference = draft.notes.length ? span(draft) : pcm.byteLength / (44100 * 2 * channels)
  const complete = (s: Score) => span(s) + 1 >= 0.8 * reference
  const mix = specialist === 'arrange' || specialist === 'cover'
  const evidence = specialist === 'cover' ? stabilizeSinging(raw) : raw
  const candidate = specialist === 'cover' ? arrangeCover(draft, evidence) : undefined
  if (candidate && complete(candidate.score)) {
    return { ...candidate, performance: evidence }
  }
  let pass = evidence === raw ? 'raw' : 'vocal-cleanup'
  const performance =
    mix && (draft.adaptive || draft.level !== 'Advanced')
      ? clarifyMix(evidence, pcm, channels, (name) => {
          pass = name
        })
      : evidence
  const score = scorePerformance(draft, performance, mix)
  if (specialist !== 'isolate' && !complete(score)) throw new Error('Incomplete performance')
  if (specialist === 'cover') score.arrangement = 'faithful'
  return {
    score,
    performance,
    diagnostics: {
      mode: mix ? 'faithful' : specialist,
      pass,
      ...(specialist === 'cover'
        ? { model: coverVersion, reason: candidate ? 'incomplete' : 'insufficient-evidence' }
        : {}),
    },
  }
}

export async function runPipeline(pcm: ArrayBuffer, draft: Score, opts?: JobOptions, key?: string) {
  if (opts?.specialist) {
    if (opts.specialist === 'cover' && (draft.recordingType !== 'mix' || opts.gpt))
      throw new Error('Piano Cover requires a mixed recording')
    const raw = await infer(pcm, opts.specialist, 44100, opts.channels, key)
    const { score, performance, diagnostics } = specialistScore(
      pcm,
      draft,
      raw,
      opts.specialist,
      opts.channels,
    )
    const mix = opts.specialist === 'arrange'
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
    return { score, outcome: 'specialist' as const, diagnostics }
  }
  if (opts && !opts.gpt) return
  const score = await funded(pcm.byteLength, () => analyzeAudio(pcm, draft, new AbortController().signal))
  if (score) return { score: scoreSchema.parse(score), outcome: 'hybrid' as const }
}
