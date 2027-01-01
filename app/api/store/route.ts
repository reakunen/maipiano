import { plansEnabled } from '@/lib/membership'
import { get } from '@/lib/records'
import { firebaseConfig } from '@/lib/firebase-config'
import { openStore } from '@/lib/store'
import { accountsEnabled, json, failure, privateHeaders } from '@/lib/account'
import { storageReachable } from '@/lib/storage'
import { reviewBudgetCents } from '@/lib/review-budget'
import { coverEnabled, localReviewEnabled, queueEnabled, recoveryEnabled, specialistEnabled } from '@/lib/queue'

export async function HEAD() {
  const ready =
    accountsEnabled() &&
    (await storageReachable()) &&
    (await get('health').then(
      () => true,
      () => false,
    ))
  return new Response(null, {
    status: ready ? 204 : 503,
    headers: { ...privateHeaders, 'x-maipiano-schema': '2' },
  })
}

export async function GET() {
  try {
    const { mode, owned, user, authEnabled } = await openStore()
    return json({
      mode,
      plans: mode === 'stripe' && plansEnabled(),
      owned,
      user,
      authEnabled,
      firebase: authEnabled ? firebaseConfig() : null,
      queuedReview: !!user && queueEnabled(),
      recovery: !!user && recoveryEnabled(),
      specialist: !!user && specialistEnabled(),
      cover: !!user && coverEnabled(),
      audioReview: !!user && (queueEnabled() || localReviewEnabled()) && reviewBudgetCents() > 0,
    })
  } catch {
    return failure('Could not verify your library. Please try again.', 503)
  }
}
