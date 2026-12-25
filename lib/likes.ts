import { catalog } from './catalog'
import { accountIds, namespace, readJson, updateJson } from './storage'

type Snapshot = { favorites: string[]; favoriteVersion?: number }
type Tally = Record<string, Snapshot>
// Reserved non-account prefix. Never serve this private object to a client.
const key = 'users/catalog/likes.json'

function totals(tally: Tally) {
  const counts: Record<string, number> = Object.fromEntries(catalog.map(({ id }) => [id, 0]))
  for (const { favorites } of Object.values(tally)) {
    for (const id of new Set(favorites)) if (Object.hasOwn(counts, id)) counts[id]++
  }
  return counts
}

let preparing: Promise<Tally> | undefined
async function bootstrap() {
  const initial: Tally = {}
  const batch: string[] = []
  async function add(id: string) {
    const data = (await readJson<Snapshot>(namespace(id) + '/index.json'))?.value
    if (data && (data.favorites.length || data.favoriteVersion)) {
      initial[id] = { favorites: data.favorites, favoriteVersion: data.favoriteVersion ?? 0 }
    }
  }
  for await (const id of accountIds()) {
    batch.push(id)
    if (batch.length === 12) await Promise.all(batch.splice(0).map(add))
  }
  await Promise.all(batch.map(add))
  // If another process initialized the object first, keep its newer copy.
  return updateJson(
    key,
    () => initial,
    (tally) => tally,
  )
}

async function load() {
  const existing = await readJson<Tally>(key)
  if (existing) return existing.value
  preparing ??= bootstrap().finally(() => {
    preparing = undefined
  })
  return preparing
}

export async function likeCounts() {
  return totals(await load())
}

// A delayed request (including a retry after removing the final heart)
// must never overwrite a newer version of the same account's favorites.
export async function syncLikes(owner: string, snapshot: Snapshot) {
  namespace(owner)
  const current = await load()
  const version = snapshot.favoriteVersion ?? 0
  if ((current[owner]?.favoriteVersion ?? 0) >= version) return totals(current)
  return updateJson(
    key,
    () => current,
    (tally) => {
      if ((tally[owner]?.favoriteVersion ?? 0) < version) {
        tally[owner] = { favorites: snapshot.favorites, favoriteVersion: version }
      }
      return totals(tally)
    },
  )
}
