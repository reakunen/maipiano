import { firebaseConfig } from '@/lib/firebase-config'
import { openStore } from '@/lib/store'
import { json, failure } from '@/lib/account'
import { reviewBudgetCents } from '@/lib/review-budget'
import { localReviewEnabled, queueEnabled } from '@/lib/queue'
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
