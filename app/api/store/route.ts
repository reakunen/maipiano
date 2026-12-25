import { firebaseConfig } from '@/lib/firebase-config'
import { openStore } from '@/lib/store'
import { accountsEnabled, json, failure, privateHeaders } from '@/lib/account'
import { storageReachable } from '@/lib/storage'
import { reviewBudgetCents } from '@/lib/review-budget'
import { localReviewEnabled, queueEnabled } from '@/lib/queue'

export async function HEAD() {
  const ready = accountsEnabled() && (await storageReachable())
  return new Response(null, { status: ready ? 204 : 503, headers: privateHeaders })
}

export async function GET() {
  try {
    const { mode, owned, user, authEnabled } = await openStore()
    return json({
      mode,
      owned,
      user,
      authEnabled,
      firebase: authEnabled ? firebaseConfig() : null,
      queuedReview: !!user && queueEnabled(),
      audioReview: !!user && (queueEnabled() || localReviewEnabled()) && reviewBudgetCents() > 0,
    })
  } catch {
    return failure('Could not verify your library. Please try again.', 503)
  }
}
