import { account, failure, json, privateHeaders } from './account'
import { linkedRecording, storageReady } from './storage'
import { recordingExtensions } from './youtube'

export async function recordingResponse(
  request: Request,
  digest: string,
  action: 'catalog' | 'check' | 'read',
) {
  try {
    let owner: string | undefined
    if (action !== 'catalog') {
      owner = (await account())?.user.id
      if (!owner || request.headers.get('x-piano-user') !== owner)
        return failure('Please sign in again.', 401)
    }
    if (!storageReady()) return failure('Recording not found.', 404)
    const check = action === 'check'
    const lookup = (scope: string) => linkedRecording(scope, digest, request.signal, check)
    const source = (owner ? await lookup(owner) : undefined) ?? (await lookup('catalog'))
    if (check) return json({ available: !!source })
    if (!source) return failure('Recording not found.', 404)
    return new Response(source.stream, {
      headers: {
        ...privateHeaders,
        'Content-Type': source.type,
        'Content-Disposition': 'attachment; filename="recording.' + recordingExtensions[source.type] + '"',
        'Content-Length': String(source.size),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return failure('Could not load this recording. Please try again.', 503)
  }
}
