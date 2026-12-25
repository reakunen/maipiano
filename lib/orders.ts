import { namespace, readJson, updateJson } from './storage'

export type Order = {
  id: string
  user_id: string
  piece: string
  live: boolean
  cents: number
  status: 'pending' | 'paid' | 'refunded' | 'expired' | 'failed'
  session_id: string | null
  intent_id: string | null
  created_at: string
  paid_at?: string
  name: string
  description: string
  origin: string
  events: string[]
}

// A per-account ledger allows a single conditional write to reserve an order,
// grant or revoke access and record processed events, with no global index.
type Ledger = { orders: Order[] }
function key(user: string, live: boolean) {
  return namespace(user) + '/orders-' + (live ? 'live' : 'test') + '.json'
}
export async function paidOrders(user: string, live: boolean) {
  const ledger = await readJson<Ledger>(key(user, live))
  return (
    ledger?.value.orders.filter((o) => o.status === 'paid' && o.live === live && o.user_id === user) ?? []
  )
}
export async function purchased(user: string, live: boolean) {
  return (await paidOrders(user, live))
    .filter((o) => !o.piece.startsWith('transcription-'))
    .map((o) => o.piece)
}
export function changeOrders<R>(user: string, live: boolean, fn: (orders: Order[]) => R) {
  return updateJson<Ledger, R>(
    key(user, live),
    () => ({ orders: [] }),
    (data) => fn(data.orders),
  )
}
