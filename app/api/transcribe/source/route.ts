import { failure, sameSite } from '@/lib/account'
import { recordingResponse } from '@/lib/recording-response'

// The caller supplies a reference digest only. Never resolve a remote URL or accept an S3 key.
export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    Number(request.headers.get('content-length')) > 256
  )
    return failure('Invalid recording reference.', 400)
  const body = await request.json().catch(() => null)
  if (typeof body?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(body.digest))
    return failure('Invalid recording reference.', 400)
  if (!['catalog', 'check', 'read'].includes(body.action)) return failure('Invalid request.', 400)
  return recordingResponse(request, body.digest, body.action)
}
