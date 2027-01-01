import { z } from 'zod'
import { collection } from '../lib/collection'
import { maxAudioBytes } from '../lib/notation'
import { notifyScoreReady } from '../lib/score-email'
import { resolveLevel } from '../lib/adaptive-level'
import { runPipeline } from './pipeline'
import { jobAuthorized, recoveryWrites } from '../lib/job-access'
import { readPCM, removeObject, reviewAudioKey } from '../lib/storage'

const message = z.strictObject({
  owner: z.string().regex(/^[0-9a-f]{64}$/),
  job: z.uuid(),
  version: z.literal(2).optional(),
})

export async function runTranscription(owner: string, job: string) {
  const library = collection(owner)
  const key = reviewAudioKey(owner, job)
  const entry = await library.jobEntry(job)
  if (entry?.state === 'processing') return // Another invocation holds the claim.
  if (entry?.state !== 'queued') {
    // Completed, expired, deleted or superseded. Also retries failed cleanup.
    await removeObject(key)
    return
  }
  // S3 reads can be retried by SQS before any billable work is claimed.
  const { options } = entry
  const item = options?.seed
    ? {
        id: entry.id,
        created: entry.created,
        review: 'queued' as const,
        score: { ...options.seed, bpm: 100, beats: 4, notes: [] },
      }
    : await library.get(entry.id)
  if (!item || item.review !== 'queued') return removeObject(key)
  const pcm = await readPCM(key, options?.size ?? maxAudioBytes)
  if (!(await library.transition(job, 'queued', 'processing'))) {
    if (!(await library.jobEntry(job))) await removeObject(key)
    return
  }
  let ready = false
  try {
    // Jobs start with the original, unadjusted detector score.
    if (item.score.bpm < 50 || item.score.bpm > 175) return
    const authorized = options ? () => jobAuthorized(owner, item.id, job, options) : undefined
    if (options && (pcm.byteLength !== options.size || !(await authorized!()))) return
    const started = Date.now()
    const result = await runPipeline(pcm, item.score, options, key).catch(() => undefined)
    if (!result) {
      ready = !options?.seed && (!authorized || (await authorized()))
      console.info('MAIPIANO_TRANSCRIPTION_FALLBACK', options?.specialist ?? 'gpt')
      return
    }
    if (options?.specialist === 'cover' && result.diagnostics) {
      const d = result.diagnostics
      console.info(
        'MAIPIANO_COVER',
        d.model,
        d.pass,
        d.mode,
        'phrases' in d ? d.phrases.filter((p) => p.fallback).length : d.reason,
      )
    }
    const published = await library.completeReview(
      job,
      { ...item, score: resolveLevel(result.score), detectedTempo: result.score.bpm },
      result.outcome,
      authorized,
      options?.seed ? () => recoveryWrites(owner, item.id, job, options.live) : undefined,
    )
    ready = published
    if (published) console.info('MAIPIANO_TRANSCRIPTION_COMPLETED', result.outcome, Date.now() - started)
  } finally {
    await library.transition(job, 'processing', 'unavailable')
    await removeObject(key)
    if (ready) await notifyScoreReady(owner, entry.id, entry.recipient)
  }
}

export async function handler(event: { Records: { body: string }[] }) {
  for (const record of event.Records) {
    const { owner, job } = message.parse(JSON.parse(record.body))
    await runTranscription(owner, job)
  }
}
