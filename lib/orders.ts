import { accountKey, change, records } from './records'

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

function key(user: string, live: boolean) {
  return accountKey(live ? 'live' : 'test', user)
}
export async function paidOrders(user: string, live: boolean) {
  const orders = await records<Order>(key(user, live))
  return [...orders.values()].filter((o) => o.status === 'paid' && o.live === live && o.user_id === user)
}
export async function purchased(user: string, live: boolean) {
  return (await paidOrders(user, live))
    .filter((o) => !o.piece.startsWith('transcription-'))
    .map((o) => o.piece)
}
export function changeOrders<R>(user: string, live: boolean, fn: (orders: Order[]) => R) {
  return change<Order, R>(key(user, live), (rows) => {
    const orders = [...rows.values()].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
    const result = fn(orders)
    rows.clear()
    for (const order of orders) {
      if (
        order.user_id !== user ||
        order.live !== live ||
        rows.has(order.id) ||
        !/^[a-f0-9-]{36}$/i.test(order.id)
      )
        throw new Error('Invalid order')
      rows.set(order.id, order)
    }
    return result
  })
}
