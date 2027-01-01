import { paidScore } from '@/lib/transcription'
import { account, failure, json, sameSite } from '@/lib/account'
import { maxAudioBytes, maxStereoBytes, specialists } from '@/lib/notation'
import { recordingTypes, playingLevels, pianoStyles, scoreLayouts } from '@/lib/score'
import { scoreRecipient } from '@/lib/score-email'
import { after } from 'next/server'
import { runTranscription } from '@/worker/review'

import { z } from 'zod'
import { collection } from '@/lib/collection'
import { existingAudio, removeObject, reviewAudioKey, signAudio } from '@/lib/storage'
import {
  coverEnabled,
  enqueueReview,
  localReviewEnabled,
  queueEnabled,
  recoveryEnabled,
  specialistEnabled,
} from '@/lib/queue'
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
    size: z.int().positive().max(maxStereoBytes).multipleOf(2),
    processing: z
      .strictObject({
        gpt: z.boolean(),
        specialist: z.enum(specialists).optional(),
        channels: z.union([z.literal(1), z.literal(2)]),
      })
      .optional(),
    seed: z
      .strictObject({
        title: z.string().trim().min(1).max(100),
        composer: z.string().max(100),
        recordingType: z.enum(recordingTypes).optional(),
        level: z.enum(playingLevels).optional(),
        adaptive: z.literal(true).optional(),
        style: z.enum(pianoStyles).optional(), // Accepted for older clients only.
        layout: z.enum(scoreLayouts).optional(), // Accepted for older clients only.
      })
      .refine((seed) => !!seed.level !== !!seed.adaptive)
      .optional(),
  }),
  z.object({ action: z.literal('submit'), job: z.uuid() }),
])

async function queued(request: Request) {
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    Number(request.headers.get('content-length')) > 2048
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
      const route = input.processing?.specialist
      const gpt = input.processing?.gpt ?? true
      const channels = input.processing?.channels ?? 1
      if (
        (input.processing && !recoveryEnabled()) ||
        (input.seed && !input.processing) ||
        (route && !specialistEnabled()) ||
        (route === 'cover' && (!coverEnabled() || gpt || (input.seed && input.seed.recordingType !== 'mix'))) ||
        (!route && !gpt) ||
        (gpt && (!(queueEnabled() || localReviewEnabled()) || !reviewBudgetCents()))
      )
        return failure('Processing unavailable.', 503)
      if (
        route
          ? input.size > (maxStereoBytes * channels) / 2 || input.size % (2 * channels)
          : channels !== 1 || input.size > maxAudioBytes
      )
        return failure('Invalid recording.', 400)
      if (!(await paidScore(owner, input.id, input.seed ? 'model' : 'prepare')))
        return failure('Payment required.', 402)
      if (!admitted(owner)) return failure('Please try again later.', 429)
      const job = await library.prepare(
        input.id,
        input.processing
          ? {
              ...input.processing,
              size: input.size,
              seed: input.seed && {
                ...input.seed,
                style: 'Original',
                layout: 'Standard',
              },
              live: /^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY ?? ''),
            }
          : undefined,
      )
      const url = await signAudio(reviewAudioKey(owner, job), 'pcm', input.size)
      return json({ job, url })
    }
    const { job } = input
    const entry = await library.jobEntry(job)
    if (!entry) return failure('Paid score required.', 402)
    const key = reviewAudioKey(owner, job)
    const size = await existingAudio(key, 'pcm')
    if (!size || size % 2 || (entry.options ? size !== entry.options.size : size > maxAudioBytes))
      return failure('Invalid recording.', 400)
    if (entry.options?.specialist === 'cover' && !coverEnabled()) return failure('Piano Cover unavailable.', 503)
    if (entry.options?.specialist && !specialistEnabled()) return failure('Specialist unavailable.', 503)
    if ((entry.options?.gpt ?? true) && (!(queueEnabled() || localReviewEnabled()) || !reviewBudgetCents()))
      return failure('GPT unavailable.', 503)
    if (!(await paidScore(owner, entry.id, entry.options?.seed ? 'model' : 'submit', job)))
      return failure('Paid score required.', 402)
    const recipient = scoreRecipient(session.user.email)
    if (!(await library.transition(job, 'uploading', 'queued', recipient)))
      return failure('Job unavailable.', 409)
    try {
      if (queueEnabled()) await enqueueReview(owner, job, !!entry.options)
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
  return queued(request)
}
