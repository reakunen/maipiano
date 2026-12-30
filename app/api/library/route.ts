import { feedbackTopics } from '@/lib/feedback'
import { after } from 'next/server'
import { notifyScoreReady, scoreRecipient } from '@/lib/score-email'
import { finishPlanScore } from '@/lib/membership'
import { isDeepStrictEqual } from 'node:util'
import { paidScore } from '@/lib/transcription'
import { z } from 'zod'
import { account, failure, json, sameSite } from '@/lib/account'
import { collection } from '@/lib/collection'
import { favorites, likeCounts } from '@/lib/likes'
import { catalog } from '@/lib/catalog'
import { scoreSchema as score } from '@/lib/score-schema'
import { acceptedReference, savedReference } from '@/lib/reference'

const id = z.uuid()
const document = z.object({
  id,
  review: z.literal('unavailable').optional(),
  created: z.number().int().nonnegative(),
  reference: z.string().max(2048).optional(),
  detectedTempo: z.number().min(25).max(350).optional(),
  score,
})
const action = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('favorite'),
    piece: z.string().refine((s) => catalog.some((p) => p.id === s)),
    active: z.boolean(),
  }),
  z.object({
    action: z.literal('save'),
    item: document,
    final: z.boolean().optional(),
  }),
  z.object({ action: z.literal('import'), item: document }),
  z.strictObject({
    action: z.literal('feedback'),
    id,
    revision: id,
    feedback: z
      .strictObject({
        stars: z.number().int().min(1).max(5),
        topics: z
          .array(z.enum(feedbackTopics))
          .max(feedbackTopics.length)
          .refine((topics) => new Set(topics).size === topics.length),
        comment: z.string().trim().max(1000),
        allowTraining: z.boolean(),
      })
      .nullable(),
  }),
  z.object({ action: z.literal('delete'), id }),
  z.object({ action: z.literal('download'), id }),
])

export async function GET(request: Request) {
  try {
    const session = await account()
    if (!session || request.headers.get('x-piano-user') !== session.user.id)
      return failure('Please sign in again.', 401)
    const library = collection(session.user.id)
    const params = new URL(request.url).searchParams
    if (params.has('favorites')) return json((await favorites(session.user.id)).favorites)
    const summary = params.get('summary')
    if (summary !== null) {
      if (!id.safeParse(summary).success) return failure('Invalid ID.', 400)
      return json(await library.lookup(summary))
    }
    const key = params.get('id')
    if (key !== null) {
      if (!id.safeParse(key).success) return failure('Invalid ID.', 400)
      const item = await library.get(key, params.get('rating') === '1')
      return item
        ? json({
            ...document.parse({ ...item, review: undefined, reference: savedReference(item.reference) }),
            review: item.review,
            rating: item.rating,
            audioExt: item.audioExt,
            owner: session.user.id,
          })
        : failure('Score unavailable.', 404)
    }
    const offset = Number(params.get('offset') || 0)
    if (!Number.isSafeInteger(offset) || offset < 0) return failure('Invalid offset.', 400)
    return json(await library.list(offset))
  } catch {
    return failure('Could not load the library.', 503)
  }
}

export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return failure('Expected JSON.', 415)
  if (Number(request.headers.get('content-length')) > 4000000) return failure('Score too large.', 413)
  try {
    const session = await account()
    if (!session || request.headers.get('x-piano-user') !== session.user.id)
      return failure('Please sign in again.', 401)
    const library = collection(session.user.id)
    const parsed = action.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return failure('Invalid library item.', 400)
    const input = parsed.data
    switch (input.action) {
      case 'favorite': {
        await library.favorite(input.piece, input.active)
        const likes = await likeCounts().catch(() => undefined)
        return json({ ok: true, count: likes?.[input.piece] })
      }
      case 'save':
      case 'import': {
        // Imported notation and editor copies don't initiate audio detection or AI review.
        if (input.action === 'save' && !(await paidScore(session.user.id, input.item.id, 'save')))
          return failure('Payment required.', 402)
        const accepted = acceptedReference(input.item.reference)
        if (!accepted.ok) return failure('Invalid reference.', 400)
        const item =
          input.action === 'save'
            ? {
                ...input.item,
                reference: accepted.reference,
                score: { ...input.item.score, layout: 'Standard' as const },
              }
            : { ...input.item, review: undefined, reference: accepted.reference }
        // Only the worker may replace a draft. The editor always creates a new copy.
        if (!(await library.create(item, input.action))) {
          const saved = await library.get(input.item.id)
          // An identical retry from an older client may predate standard spacing.
          if (
            !saved ||
            (!isDeepStrictEqual(saved.score, item.score) && !isDeepStrictEqual(saved.score, input.item.score))
          )
            return failure('This score is read-only. Save a copy instead.', 409)
        }
        if (input.action === 'save') {
          await finishPlanScore(session.user.id, input.item.id)
          // A browser draft with a pending cloud pass is not the final score.
          const recipient = input.final && scoreRecipient(session.user.email)
          if (recipient) after(() => notifyScoreReady(session.user.id, input.item.id, recipient))
          if (input.final)
            return json({
              ok: true,
              rating: await library.rating(input.item.id),
            })
        }
        break
      }
      case 'feedback':
        if (!(await library.rate(input.id, input.revision, input.feedback)))
          return failure('This version is no longer available for feedback.', 409)
        break
      case 'delete':
        await library.remove(input.id)
        break
      case 'download': {
        const url = await library.download(input.id)
        return url ? json({ url }) : failure('No recording saved.', 404)
      }
    }
    return json({ ok: true })
  } catch {
    return failure('Could not update the library.', 503)
  }
}
