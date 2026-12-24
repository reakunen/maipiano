import { z } from 'zod'
import { collection } from '../lib/collection'
import { maxAudioBytes, reviewedScore } from '../lib/notation'
import { analyzeAudio, ReviewRejected } from '../lib/openai-notation'
import { reserveReview } from '../lib/review-budget'
import { readPCM, removeObject, reviewAudioKey } from '../lib/storage'

const message = z.strictObject({
  owner: z.string().regex(/^[0-9a-f]{64}$/),
  job: z.uuid(),
})

async function consume(body: string) {
  const { owner, job } = message.parse(JSON.parse(body))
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
  const item = await library.get(entry.id)
  if (!item || item.review !== 'queued') return removeObject(key)
  const pcm = await readPCM(key, maxAudioBytes)
  if (!(await library.transition(job, 'queued', 'processing'))) {
    if (!(await library.jobEntry(job))) await removeObject(key)
    return
  }
  try {
    // Only an unadjusted detector tempo can safely be halved or doubled
    // within the persisted score bounds of 25–350 quarter notes per minute.
    if (item.score.bpm < 50 || item.score.bpm > 175) return
    const release = await reserveReview(pcm.byteLength)
    if (!release) return
    let result
    try {
      result = await analyzeAudio(
        pcm,
        item.score.bpm,
        item.score.fifths ?? 0,
        new AbortController().signal,
        600000,
      )
    } catch (error) {
      // Ambiguous responses retain their reservation. Never retry a paid
      // request automatically when it could have succeeded at the provider.
      if (error instanceof ReviewRejected) await release()
      return
    }
    const score = reviewedScore(item.score, result)
    await library.completeReview(job, { ...item, score })
  } finally {
    await library.transition(job, 'processing', 'unavailable')
    await removeObject(key)
  }
}

export async function handler(event: { Records: { body: string }[] }) {
  for (const record of event.Records) await consume(record.body)
}
