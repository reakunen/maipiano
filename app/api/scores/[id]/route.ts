import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { catalog } from '@/lib/catalog'
import type { Score } from '@/lib/score'
import { openStore, privateHeaders, storeError } from '@/lib/store'

type CompactScore = Pick<Score, 'bpm' | 'beats' | 'denominator' | 'fifths'> & {
  notes: [number, number, number, number, 1 | 2][]
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const piece = catalog.find((item) => item.id === id)
  if (!piece) return storeError('Piece not found.', 404)
  const query = new URL(request.url).searchParams
  const preview = query.get('preview') === '1'
  const pdf = query.get('format') === 'pdf'
  if (pdf && preview) return storeError('PDF previews are unavailable.', 400)
  if (!preview && piece.price > 0 && !(pdf && piece.freePdf)) {
    const store = await openStore().catch(() => null)
    if (!store) return storeError('Unable to verify the purchase. Please try again.', 503)
    if (!store.owned.includes(piece.id))
      return storeError('Purchase this piece to access these files.', 403)
  }

  const dir = join(process.cwd(), 'private', 'scores')
  if (pdf) {
    const data = await readFile(join(dir, piece.id + '.pdf'))
    return new Response(new Uint8Array(data), {
      headers: {
        ...privateHeaders,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="' + piece.id + '.pdf"',
      },
    })
  }

  const raw = await readFile(join(dir, piece.id + '.json'), 'utf8')
  const { notes, ...meter } = JSON.parse(raw) as CompactScore
  // 30 seconds in eighths of a quarter beat. Clip even sustained notes.
  const limit = preview ? meter.bpm * 4 : Infinity
  const score: Score = {
    ...meter,
    title: piece.title,
    composer: piece.composer,
    notes: notes
      .filter(([start]) => start < limit)
      .map(([start, pitch, length, velocity, staff]) => ({
        start: start / 8,
        pitch,
        duration: Math.min(limit - start, length) / 8,
        velocity: velocity / 127,
        staff,
      })),
  }
  return Response.json(score, { headers: privateHeaders })
}
