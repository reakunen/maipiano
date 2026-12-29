import { z } from 'zod'
import { account, failure, json, privateHeaders, sameSite } from '@/lib/account'
import {
  addSheet,
  findSheet,
  mySheets,
  publicSheets,
  removeSheet,
  setPublished,
  sheetScore,
} from '@/lib/sheet-library'
import { pageLimit, sheetLimit, uploadBytes } from '@/lib/sheets'
import { readSheetAsset, storageReady } from '@/lib/storage'
import { playingLevels } from '@/lib/score'
import { scoreSchema } from '@/lib/score-schema'
import { sheetPages } from '@/lib/sheet-pages'

const missing = () => failure('This score is private or no longer available.', 404)
const signIn = () => failure('Sign in to manage your sheet music.', 401)

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const id = params.get('id')
  try {
    if (id === null) {
      if (!params.has('mine')) return json(storageReady() ? await publicSheets() : [])
      const session = await account()
      return session ? json(await mySheets(session.user.id)) : signIn()
    }
    if (!z.uuid().safeParse(id).success) return missing()
    const asset = params.get('asset')
    const viewer = asset ? undefined : (await account())?.user.id
    let listing = await findSheet(id, viewer)
    if (!listing && asset) {
      const session = await account()
      if (session) listing = await findSheet(id, session.user.id)
    }
    if (!listing) return missing()
    const { owner, sheet } = listing
    if (asset) {
      if (asset !== 'cover' && !(asset === 'pdf' && sheet.format === 'pdf')) return missing()
      const bytes = await readSheetAsset(owner, id, asset)
      return new Response(new Uint8Array(bytes), {
        headers: {
          ...privateHeaders,
          'X-Content-Type-Options': 'nosniff',
          'Content-Type': asset === 'pdf' ? 'application/pdf' : 'image/jpeg',
          'Content-Disposition':
            asset === 'pdf'
              ? "attachment; filename*=UTF-8''" + encodeURIComponent(sheet.title + '.pdf')
              : 'inline',
        },
      })
    }
    const score = sheet.format === 'musicxml' ? await sheetScore(listing) : undefined
    if (sheet.format === 'musicxml' && !score) return missing()
    return json({ sheet, mine: viewer === owner, score })
  } catch {
    return failure('Could not load sheet music.', 503)
  }
}

const metadata = z.object({
  title: z.string().trim().min(1).max(100),
  composer: z.string().trim().max(100),
  level: z.enum(playingLevels).optional(),
  published: z.boolean(),
  score: scoreSchema.optional(),
})
const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('delete'), id: z.uuid() }),
  z.object({ action: z.literal('visibility'), id: z.uuid(), published: z.boolean(), rights: z.boolean() }),
])

export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (Number(request.headers.get('content-length')) > uploadBytes + 10000)
    return failure('Score too large.', 413)
  try {
    const session = await account()
    if (!session || request.headers.get('x-piano-user') !== session.user.id) return signIn()
    const owner = session.user.id
    const type = request.headers.get('content-type') ?? ''
    if (type.startsWith('application/json')) {
      const parsed = change.safeParse(await request.json().catch(() => null))
      if (!parsed.success) return failure('Invalid request.', 400)
      const data = parsed.data
      if (data.action === 'delete')
        return (await removeSheet(owner, data.id)) ? json({ ok: true }) : missing()
      if (data.published && !data.rights) return failure('Confirm you can share this score.', 400)
      const sheet = await setPublished(owner, data.id, data.published)
      return sheet ? json(sheet) : missing()
    }
    if (!type.startsWith('multipart/form-data')) return failure('Expected a sheet upload.', 415)
    const form = await request.formData().catch(() => null)
    if (!form) return failure('Invalid file.', 400)
    const raw = form.get('metadata')
    const pages = form.getAll('page').filter((file): file is File => typeof file !== 'string')
    if (
      typeof raw !== 'string' ||
      !pages.length ||
      pages.length > pageLimit ||
      pages.reduce((n, f) => n + f.size, raw.length) > uploadBytes
    )
      return failure('Check the file size and number of pages.', 400)
    let data: unknown
    try {
      data = JSON.parse(raw)
    } catch {
      return failure('Invalid score information.', 400)
    }
    const parsed = metadata.safeParse(data)
    if (!parsed.success) return failure('Check the score title and notation.', 400)
    const { score, ...info } = parsed.data
    if (info.published && form.get('rights') !== 'yes')
      return failure('Confirm you can share this score.', 400)
    if (score && pages.length !== 1) return failure('Expected one cover.', 400)
    const rendered = await sheetPages(pages, !!score).catch(() => null)
    if (!rendered) return failure('Could not prepare these pages. Try a smaller score.', 400)
    const sheet = await addSheet(
      owner,
      info,
      rendered.cover,
      score
        ? {
            // Difficulty describes the upload. Do not simplify its notes.
            score: {
              ...score,
              title: info.title,
              composer: info.composer,
              level: undefined,
              style: undefined,
            },
          }
        : { pdf: rendered.pdf!, pages: pages.length },
    )
    return sheet
      ? json(sheet, 201)
      : failure('Your library can hold up to ' + sheetLimit + ' sheet uploads.', 409)
  } catch {
    return failure('Could not save the score. Please try again.', 503)
  }
}
