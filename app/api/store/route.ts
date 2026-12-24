import { firebaseConfig } from '@/lib/firebase-config'
import { openStore } from '@/lib/store'
import { json, failure } from '@/lib/account'
export async function GET() {
  try {
    const { mode, owned, user, authEnabled } = await openStore()
    return json({ mode, owned, user, authEnabled, firebase: authEnabled ? firebaseConfig() : null })
  } catch {
    return failure('Could not verify your library. Please try again.', 503)
  }
}
