import { isDeepStrictEqual } from 'node:util'
import { paidScore } from '@/lib/transcription'
import { z } from 'zod'
import { account, failure, json, sameSite } from '@/lib/account'
import { collection } from '@/lib/collection'
import { syncLikes } from '@/lib/likes'
import { audioLimit } from '@/lib/storage'
import { catalog } from '@/lib/catalog'

import { playingLevels, pianoStyles, scoreLayouts } from '@/lib/score'
import { referenceURL } from '@/lib/reference'
const id = z.uuid()
const note = z.object({
  pitch: z.number().int().min(0).max(127),
  start: z.number().min(0).max(1800),
  duration: z.number().positive().max(1800),
  velocity: z.number().min(0).max(1),
  staff: z.union([z.literal(1), z.literal(2)]).optional(),
})
const score = z
  .object({
    title: z.string().trim().min(1).max(100),
    level: z.enum(playingLevels).optional(),
    style: z.enum(pianoStyles).optional(),
    layout: z.enum(scoreLayouts).optional(),
    pickup: z.boolean().optional(),
    composer: z.string().max(100),
    beats: z.number().int().min(2).max(12),
    denominator: z.union([z.literal(4), z.literal(8)]).optional(),
    fifths: z.number().int().min(-7).max(7).optional(),
    bpm: z.number().min(25).max(350),
    notes: z.array(note).min(1).max(24000),
  })
  .refine((s) => s.notes.every((n) => ((n.start + n.duration) * 60) / s.bpm <= 310))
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
  z.object({ action: z.literal('save'), item: document }),
  z.object({ action: z.literal('import'), item: document }),
  z.object({ action: z.literal('delete'), id }),
  z.object({
    action: z.literal('sign'),
    id,
    size: z.number().int().positive().max(audioLimit),
    ext: z.enum(['mp3', 'wav', 'm4a']),
  }),
  z.object({
    action: z.literal('attach'),
    id,
    ext: z.enum(['mp3', 'wav', 'm4a']),
  }),
  z.object({ action: z.literal('download'), id }),
])

export async function GET(request: Request) {
  try {
    const session = await account()
    if (!session || request.headers.get('x-piano-user') !== session.user.id)
      return failure('Please sign in again.', 401)
    const library = collection(session.user.id)
    const params = new URL(request.url).searchParams
    const key = params.get('id')
    if (key) {
      if (!id.safeParse(key).success) return failure('Invalid ID.', 400)
      const item = await library.get(key)
      return item
        ? json({
            ...document.parse({ ...item, review: undefined }),
            review: item.review,
            audioExt: item.audioExt,
            owner: session.user.id,
          })
        : failure('Score unavailable.', 404)
    }
    const offset = Number(params.get('offset') || 0)
    if (!Number.isSafeInteger(offset) || offset < 0) return failure('Invalid offset.', 400)
    const { favoriteVersion, ...page } = await library.list(offset)
    // Reconcile a previous interrupted tally update without blocking library access on errors.
    const likes = page.favorites
      ? await syncLikes(session.user.id, { favorites: page.favorites, favoriteVersion }).catch(() => undefined)
      : undefined
    return json({ ...page, likes })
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
        const state = await library.favorite(input.piece, input.active)
        const likes = await syncLikes(session.user.id, state).catch(() => undefined)
        return json({ ok: true, count: likes?.[input.piece] })
      }
      case 'save':
      case 'import':
        // Imported notation and editor copies don't initiate audio detection or AI review.
        if (input.action === 'save' && !(await paidScore(session.user.id, input.item.id)))
          return failure('Payment required.', 402)
        if (input.action === 'import') input.item.review = undefined
        if (input.item.reference && !referenceURL(input.item.reference))
          return failure('Invalid reference.', 400)
        // Only the worker may replace a draft. The editor always creates a new copy.
        if (!(await library.create(input.item))) {
          const saved = await library.get(input.item.id)
          if (!saved || !isDeepStrictEqual(saved.score, input.item.score))
            return failure('This score is read-only. Save a copy instead.', 409)
        }
        break
      case 'delete':
        await library.remove(input.id)
        break
      case 'sign':
        return json(await library.recording(input.id, input.ext, input.size))
      case 'attach':
        return json(await library.recording(input.id, input.ext))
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
