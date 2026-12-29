import { paidOrders } from './orders'
import { head, put, get } from './records'
import { namespace } from './storage'
import type { JobOptions } from './collection'
import type { Slot } from './membership'

// The worker has no Stripe key. Only the server sets the billing environment.
const slots = (owner: string, live: boolean) =>
  'membership#' + (live ? 'live' : 'test') + '#' + namespace(owner) + '#slots'
export async function jobAuthorized(owner: string, id: string, job: string, options: JobOptions) {
  const slot = (await get<Slot>(slots(owner, options.live), id))?.data
  if (slot)
    return (
      !!slot.piece &&
      (options.seed ? !slot.saved && slot.until > Date.now() : !!slot.saved && slot.review === job)
    )
  return (await paidOrders(owner, options.live)).some(
    (o) => o.id === id && o.piece.startsWith('transcription-'),
  )
}

// Commit the plan slot and the first published library revision atomically.
export async function recoveryWrites(owner: string, id: string, job: string, live: boolean) {
  const key = slots(owner, live)
  const version = (await get(key))?.version
  const slot = (await get<Slot>(key, id))?.data
  if (!slot) return []
  if (!version || !slot.piece || slot.saved || slot.until <= Date.now()) throw new Error('Expired recording')
  return [head(key, null, version), put(key, id, { ...slot, saved: true, review: job })]
}
