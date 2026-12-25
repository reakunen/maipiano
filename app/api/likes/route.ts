import { likeCounts } from '@/lib/likes'
import { catalog } from '@/lib/catalog'
import { storageReady } from '@/lib/storage'

export async function GET() {
  try {
    const counts = storageReady() ? await likeCounts() : Object.fromEntries(catalog.map(({ id }) => [id, 0]))
    return Response.json(counts, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return Response.json({ error: 'Like counts unavailable.' }, { status: 503 })
  }
}
