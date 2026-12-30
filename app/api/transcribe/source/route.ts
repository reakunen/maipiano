import { account, failure, json, privateHeaders, sameSite } from '@/lib/account'
import { linkedRecording, storageReady } from '@/lib/storage'

// The caller supplies a reference digest only. Never resolve a remote URL or accept an S3 key.
export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    Number(request.headers.get('content-length')) > 256
  )
    return failure('Invalid recording reference.', 400)
  try {
    const body = await request.json().catch(() => null)
    if (typeof body?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(body.digest))
      return failure('Invalid recording reference.', 400)
    if (!['catalog', 'check', 'read'].includes(body.action)) return failure('Invalid request.', 400)
    let owner: string | undefined
    if (body.action !== 'catalog') {
      owner = (await account())?.user.id
      if (!owner || request.headers.get('x-piano-user') !== owner)
        return failure('Please sign in again.', 401)
    }
    if (!storageReady()) return failure('Recording not found.', 404)
    const check = body.action === 'check'
    const lookup = (scope: string) => linkedRecording(scope, body.digest, request.signal, check)
    const source = (owner ? await lookup(owner) : undefined) ?? (await lookup('catalog'))
    if (check) return json({ available: !!source })
    if (!source) return failure('Recording not found.', 404)
    return new Response(source.stream, {
      headers: {
        ...privateHeaders,
        'Content-Type': source.type,
        'Content-Length': String(source.size),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return failure('Could not load this recording. Please try again.', 503)
  }
}
