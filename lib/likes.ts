import { catalog } from './catalog'
import { accountKey, get, query, table, update, type Write } from './records'

type Snapshot = { favorites: string[]; favoriteVersion?: number }
const empty = (): Snapshot => ({ favorites: [] })
export async function favorites(owner: string) {
  return (await get<Snapshot>(accountKey('favorites', owner)))?.data ?? empty()
}
export async function likeCounts() {
  const counts: Record<string, number> = Object.fromEntries(catalog.map(({ id }) => [id, 0]))
  for (const { sk, data } of await query<number>('likes')) if (Object.hasOwn(counts, sk)) counts[sk] = data
  return counts
}
// The account and catalog counters commit together. No global membership list,
// background reconciliation or replay of stale browser snapshots.
export function changeFavorites(owner: string, apply: (snapshot: Snapshot) => void) {
  return update(accountKey('favorites', owner), empty, apply, (before, after) => {
    const writes: Write[] = []
    for (const piece of new Set([...before.favorites, ...after.favorites])) {
      const delta = Number(after.favorites.includes(piece)) - Number(before.favorites.includes(piece))
      if (delta)
        writes.push({
          Update: {
            TableName: table(),
            Key: { pk: 'likes', sk: piece },
            UpdateExpression: 'ADD #data :delta',
            ExpressionAttributeNames: { '#data': 'data' },
            ExpressionAttributeValues: { ':delta': delta },
          },
        })
    }
    return writes
  })
}
export function favorite(owner: string, piece: string, active: boolean) {
  return changeFavorites(owner, (data) => {
    if (data.favorites.includes(piece) === active) return
    data.favorites = data.favorites.filter((id) => id !== piece)
    if (active) data.favorites.push(piece)
    data.favoriteVersion = (data.favoriteVersion ?? 0) + 1
  })
}
