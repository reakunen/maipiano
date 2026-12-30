import { account, failure, json, privateHeaders, sameSite } from '@/lib/account'
import { existingAudio, namespace, streamAudio } from '@/lib/storage'

// The caller supplies a reference digest only. Never resolve a remote URL or accept an S3 key.
export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    Number(request.headers.get('content-length')) > 256
  )
    return failure('Invalid recording reference.', 400)
  try {
    const owner = (await account())?.user.id
    if (!owner || request.headers.get('x-piano-user') !== owner) return failure('Please sign in again.', 401)
    const body = await request.json().catch(() => null)
    if (typeof body?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(body.digest))
      return failure('Invalid recording reference.', 400)
    const key = namespace(owner) + '/audio/youtube/' + body.digest + '.mp3'
    if (body.action === 'check') return json({ available: !!(await existingAudio(key, 'mp3')) })
    if (body.action !== 'read') return failure('Invalid request.', 400)
    const stream = await streamAudio(key, request.signal)
    if (!stream) return failure('Recording not found.', 404)
    return new Response(stream, { headers: { ...privateHeaders, 'Content-Type': 'audio/mpeg' } })
  } catch {
    return failure('Could not access this recording. Try the matching file instead.', 503)
  }
}
