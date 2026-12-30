import { createHash } from 'node:crypto'
import { failure, sameSite } from '@/lib/account'
import { recordingResponse } from '@/lib/recording-response'
import { youtubeVideo } from '@/lib/youtube'

export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    Number(request.headers.get('content-length')) > 2048
  )
    return failure('Expected a YouTube link.', 400)

  const body = await request.json().catch(() => null)
  const video = typeof body?.url === 'string' && youtubeVideo(body.url)
  if (!video) return failure('Enter a YouTube video or Shorts link.', 400)

  // A link identifies a recording. It never grants access to a private import.
  const digest = createHash('sha256').update(video.id).digest('hex')
  return recordingResponse(request, digest, request.headers.has('x-piano-user') ? 'read' : 'catalog')
}
