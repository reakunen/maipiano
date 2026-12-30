import { account, failure, json, privateHeaders, sameSite } from '@/lib/account'
import { existingAudio, namespace, storageReady, streamAudio } from '@/lib/storage'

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
    // "catalog" can never be a private owner ID. Only an operator can publish here.
    const suffix = '/audio/youtube/' + body.digest + '.mp3'
    const catalog = 'users/catalog' + suffix
    let personal: string | undefined
    if (body.action !== 'catalog') {
      const owner = (await account())?.user.id
      if (!owner || request.headers.get('x-piano-user') !== owner)
        return failure('Please sign in again.', 401)
      personal = namespace(owner) + suffix
      if (body.action === 'check')
        return json({
          available: !!((await existingAudio(personal, 'mp3')) || (await existingAudio(catalog, 'mp3'))),
        })
    }
    if (!storageReady()) return failure('Recording not found.', 404)
    const own = personal && (await streamAudio(personal, request.signal))
    const stream = own ?? (await streamAudio(catalog, request.signal))
    if (!stream) return failure('Recording not found.', 404)
    return new Response(stream, { headers: { ...privateHeaders, 'Content-Type': 'audio/mpeg' } })
  } catch {
    return failure('Could not load this recording. Please try again.', 503)
  }
}
