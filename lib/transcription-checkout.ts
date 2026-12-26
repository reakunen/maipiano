import { del, get, set, keys, createStore } from 'idb-keyval'
import type { PlayingLevel, ScoreLayout, PianoStyle } from './score'
import type { SampleSettings, Trim } from './transcribe'

export type Draft = {
  file?: File
  trim?: Trim
  digest?: string
  level?: PlayingLevel
  style?: PianoStyle
  layout?: ScoreLayout
  title?: string
  composer?: string
  hybrid: boolean
  backup: boolean
  reference: string
  sample?: SampleSettings
}

const tabKey = 'maipiano-checkout'
let store: ReturnType<typeof createStore>
const drafts = () => (store ??= createStore('maipiano-checkout', 'drafts'))
const lifetime = 24 * 60 * 60 * 1000

// Keep the recording on-device across hosted checkout. Each tab gets its own
// token, and only the account that started checkout can restore its settings.
export async function storeDraft(owner: string, draft: Draft) {
  const key = Date.now() + '-' + crypto.randomUUID()
  await clearDraft()
  sessionStorage.setItem(tabKey, key)
  await set(key, { owner, draft }, drafts())
}

export async function clearDraft() {
  const key = sessionStorage.getItem(tabKey)
  if (key) {
    await del(key, drafts())
    sessionStorage.removeItem(tabKey)
  }
}

export async function expireDrafts() {
  const db = drafts()
  const expired = (await keys<string>(db)).filter((key) => parseInt(key, 10) < Date.now() - lifetime)
  await Promise.all(expired.map((key) => del(key, db)))
}

export async function restoreDraft(owner: string, keep = false) {
  const key = sessionStorage.getItem(tabKey)
  if (!key) return
  const stored = await get<{ owner: string; draft: Draft }>(key, drafts())
  if (!keep) await clearDraft()
  if (stored?.owner === owner && parseInt(key, 10) >= Date.now() - lifetime) return stored.draft
}

type Entitlement = { id: string; existing: boolean } | { paymentRequired: true } | { url: string }
export async function checkTranscription(
  owner: string,
  digest: string,
  checkout: boolean,
  signal?: AbortSignal,
): Promise<Entitlement> {
  const response = await fetch('/api/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Piano-User': owner },
    body: JSON.stringify({ digest, checkout }),
    signal,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Payment verification failed. Please try again.')
  return result
}
