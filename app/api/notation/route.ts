import { paidScore } from '@/lib/transcription'
import { account, failure, json, sameSite } from '@/lib/account'
import { maxAudioBytes } from '@/lib/notation'
import { analyzeAudio, ReviewRejected } from '@/lib/openai-notation'
import { z } from 'zod'
import { collection } from '@/lib/collection'
import { existingAudio, removeObject, reviewAudioKey, signAudio } from '@/lib/storage'
import { enqueueReview, localReviewEnabled, queueEnabled } from '@/lib/queue'
import { reviewBudgetCents } from '@/lib/review-budget'
import { reserveReview } from '@/lib/review-budget'

// Short bursts are limited per account on this server. The monthly budget
// below is shared by every server using the same bucket.
const requests = new Map<string, number[]>()
let pausedUntil = 0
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
      if (!(await paidScore(owner, input.id))) return failure('Payment required.', 402)
      if (!admitted(owner)) return failure('Please try again later.', 429)
      const job = await library.prepare(input.id)
      const url = await signAudio(reviewAudioKey(owner, job), 'pcm', input.size)
      return json({ job, url })
    }
    const { job } = input
    const entry = await library.jobEntry(job)
    if (!entry || !(await paidScore(owner, entry.id))) return failure('Paid score required.', 402)
    const key = reviewAudioKey(owner, job)
    const size = await existingAudio(key, 'pcm')
    if (!size || size % 2 || size > maxAudioBytes) return failure('Invalid recording.', 400)
    if (!(await library.transition(job, 'uploading', 'queued'))) return failure('Job unavailable.', 409)
    try {
      await enqueueReview(owner, job)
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
  if (queueEnabled()) return queued(request)
  if (!localReviewEnabled()) return failure('Audio review unavailable.', 503)
  if (request.headers.get('content-type') !== 'audio/pcm') return failure('Expected PCM audio.', 415)
  const size = Number(request.headers.get('content-length'))
  if (!Number.isSafeInteger(size) || size <= 0 || size % 2 || size > maxAudioBytes)
    return failure('Invalid recording size.', 413)
  const bpm = Number(request.headers.get('x-piano-tempo'))
  const fifths = Number(request.headers.get('x-piano-fifths'))
  if (!Number.isInteger(bpm) || bpm < 50 || bpm > 175 || !Number.isInteger(fifths) || Math.abs(fifths) > 7)
    return failure('Invalid score settings.', 400)
  try {
    const session = await account()
    if (!session || request.headers.get('x-piano-user') !== session.user.id)
      return failure('Please sign in again.', 401)
    const id = request.headers.get('x-piano-score')
    if (!id || !(await paidScore(session.user.id, id))) return failure('Payment required.', 402)
    if (Date.now() < pausedUntil) return failure('Audio review paused.', 503)
    if (!admitted(session.user.id)) return failure('Please try again later.', 429)
    const audio = await request.arrayBuffer()
    if (audio.byteLength !== size) return failure('Incomplete audio.', 400)
    request.signal.throwIfAborted()
    const release = await reserveReview(size)
    if (!release) return failure('Monthly audio review limit reached.', 429)
    try {
      return json(await analyzeAudio(audio, bpm, fifths, request.signal))
    } catch (error) {
      if (!(error instanceof ReviewRejected)) throw error
      if (error.reason === 'credits') {
        pausedUntil = Date.now() + 60000
        console.warn('OpenAI audio review paused for one minute. Check API credit grants.')
      }
      await release()
      return failure('Audio review unavailable.', error.reason === 'limit' ? 429 : 503)
    }
  } catch {
    return failure('Audio review unavailable.', 503)
  }
}
