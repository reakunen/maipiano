import { paidScore } from '@/lib/transcription'
import { account, failure, json, sameSite } from '@/lib/account'
import { maxAudioBytes } from '@/lib/notation'
import { after } from 'next/server'
import { runTranscription } from '@/worker/review'

import { z } from 'zod'
import { collection } from '@/lib/collection'
import { existingAudio, removeObject, reviewAudioKey, signAudio } from '@/lib/storage'
import { enqueueReview, localReviewEnabled, queueEnabled } from '@/lib/queue'
import { reviewBudgetCents } from '@/lib/review-budget'

// Short bursts are limited per account on this server. The monthly budget
// below is shared by every server using the same bucket.
const requests = new Map<string, number[]>()

function admitted(id: string) {
  const cutoff = Date.now() - 600000
  for (const [key, times] of requests) {
    if (times[times.length - 1] <= cutoff) requests.delete(key)
  }
  const recent = (requests.get(id) ?? []).filter((time) => time > cutoff)
  if (recent.length >= 5) return false
  requests.set(id, [...recent, Date.now()])
  return true
}

const submission = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('prepare'),
    mode: z.literal('hybrid'),
    id: z.uuid(),
    size: z.int().positive().max(maxAudioBytes).multipleOf(2),
  }),
  z.object({ action: z.literal('submit'), job: z.uuid() }),
])

async function queued(request: Request) {
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    Number(request.headers.get('content-length')) > 1024
  )
    return failure('Expected job details.', 400)
  try {
    const session = await account()
    if (!session || request.headers.get('x-piano-user') !== session.user.id)
      return failure('Please sign in again.', 401)
    const parsed = submission.safeParse(await request.json())
    if (!parsed.success) return failure('Invalid job.', 400)
    const owner = session.user.id
    const library = collection(owner)
    const input = parsed.data
    if (input.action === 'prepare') {
      if (!(await paidScore(owner, input.id, 'prepare'))) return failure('Payment required.', 402)
      if (!admitted(owner)) return failure('Please try again later.', 429)
      const job = await library.prepare(input.id)
      const url = await signAudio(reviewAudioKey(owner, job), 'pcm', input.size)
      return json({ job, url })
    }
    const { job } = input
    const entry = await library.jobEntry(job)
    if (!entry) return failure('Paid score required.', 402)
    const key = reviewAudioKey(owner, job)
    const size = await existingAudio(key, 'pcm')
    if (!size || size % 2 || size > maxAudioBytes) return failure('Invalid recording.', 400)
    if (!(await paidScore(owner, entry.id, 'submit', job))) return failure('Paid score required.', 402)
    if (!(await library.transition(job, 'uploading', 'queued'))) return failure('Job unavailable.', 409)
    try {
      if (queueEnabled()) await enqueueReview(owner, job)
      else
        after(async () => {
          try {
            await runTranscription(owner, job)
          } catch {
            // In-process work has no queue redelivery if storage is unavailable.
            if (await library.transition(job, 'queued', 'unavailable')) await removeObject(key)
          }
        })
    } catch {
      if (await library.transition(job, 'queued', 'unavailable')) await removeObject(key)
      return failure('Queue unavailable.', 503)
    }
    return json({ job }, 202)
  } catch {
    return failure('Review unavailable.', 503)
  }
}

export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (!reviewBudgetCents()) return failure('Audio review unavailable.', 503)
  if (!queueEnabled() && !localReviewEnabled()) return failure('GPT transcription unavailable.', 503)
  return queued(request)
}
