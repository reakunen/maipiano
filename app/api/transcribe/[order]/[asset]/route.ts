import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { account, failure, privateHeaders } from '@/lib/account'
import { paidScore } from '@/lib/transcription'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ order: string; asset: string }> },
) {
  const { order, asset } = await params
  if (!/^[a-f0-9-]{36}$/.test(order) || (asset !== 'model.json' && asset !== 'group1-shard1of1.bin'))
    return failure('Model file not found.', 404)
  try {
    const session = await account()
    if (!session) return failure('Please sign in again.', 401)
    if (!(await paidScore(session.user.id, order)))
      return failure('Purchase transcription for this recording first.', 403)
    const data = await readFile(join(process.cwd(), 'private', 'model', asset))
    return new Response(new Uint8Array(data), {
      headers: {
        ...privateHeaders,
        'Content-Type': asset === 'model.json' ? 'application/json' : 'application/octet-stream',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Cookie',
      },
    })
  } catch {
    return failure('Transcription is temporarily unavailable.', 503)
  }
}
