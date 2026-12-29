import type { Specialist } from './notation'
import { del, get, set, keys, createStore, promisifyRequest } from 'idb-keyval'
import type { RecordingType, PlayingLevel, ScoreLayout, PianoStyle } from './score'
import type { SampleSettings, Trim } from './transcribe'

export type Draft = {
  file?: File
  trim?: Trim
  digest?: string
  recordingType?: RecordingType
  level?: PlayingLevel
  style?: PianoStyle
  layout?: ScoreLayout
  title?: string
  composer?: string
  hybrid: boolean
  specialist?: Specialist
  reference?: string // Older checkout snapshots may still include a bookmark.
  sample?: SampleSettings
}

const tabKey = 'maipiano-checkout'
let store: ReturnType<typeof createStore>
const drafts = () => (store ??= createStore('maipiano-checkout', 'drafts'))
const lifetime = 24 * 60 * 60 * 1000

// One editable draft per signed-in account. Keep it separate from the exact
// per-tab checkout snapshot so another tab can't change a paid selection.
type Settings = Omit<Draft, 'file'> & { updated: number; filename: string }
const resumeKey = (owner: string) => 'resume:' + owner

async function editDraft(key: string, change: (db: IDBObjectStore, current?: Settings) => void) {
  return drafts()('readwrite', (db) => {
    const request = db.get(key)
    request.onsuccess = () => change(db, request.result)
    return promisifyRequest(db.transaction)
  })
}

export function saveProgress(owner: string, { file, ...settings }: Draft) {
  if (!file || !settings.digest) throw new Error('Missing recording')
  const key = resumeKey(owner)
  return editDraft(key, (db, current) => {
    // Dragging the handles only updates metadata, even for a 30 MB file.
    const next = { ...settings, filename: file.name }
    if (current?.digest !== settings.digest || current?.filename !== file.name) {
      db.put(file, 'file:' + key)
    } else if (JSON.stringify({ ...next, updated: current.updated }) === JSON.stringify(current)) {
      return // Reopening an unchanged draft shouldn't extend its lifetime.
    }
    db.put({ ...next, updated: Date.now() }, key)
  })
}

export async function resumeProgress(owner: string): Promise<Draft | undefined> {
  const key = resumeKey(owner)
  return drafts()('readonly', async (db) => {
    const [settings, file] = await Promise.all([
      promisifyRequest<Settings>(db.get(key)),
      promisifyRequest<File>(db.get('file:' + key)),
    ])
    if (!settings || !file || settings.updated < Date.now() - lifetime) return
    return { ...settings, file }
  })
}

function removeProgress(key: string, matches: (settings: Settings) => boolean) {
  return editDraft(key, (db, settings) => {
    if (settings && matches(settings)) {
      db.delete(key)
      db.delete('file:' + key)
    }
  })
}

export function discardProgress(owner: string, digest: string) {
  return removeProgress(resumeKey(owner), (settings) => settings.digest === digest)
}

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
  const cutoff = Date.now() - lifetime
  await Promise.all(
    (await keys<string>(db)).map((key) => {
      if (key.startsWith('resume:')) return removeProgress(key, (settings) => settings.updated < cutoff)
      if (parseInt(key, 10) < cutoff) return del(key, db)
    }),
  )
}

export async function restoreDraft(owner: string, keep = false) {
  const key = sessionStorage.getItem(tabKey)
  if (!key) return
  const stored = await get<{ owner: string; draft: Draft }>(key, drafts())
  if (stored?.owner !== owner || parseInt(key, 10) < Date.now() - lifetime) return
  if (!keep) await clearDraft()
  return stored.draft
}

type Entitlement =
  { id: string; existing: boolean; monthly?: boolean } | { paymentRequired: true } | { url: string }
export async function checkTranscription(
  owner: string,
  digest: string,
  checkout: boolean,
  signal?: AbortSignal,
  usePlan = false,
): Promise<Entitlement> {
  const response = await fetch('/api/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Piano-User': owner },
    body: JSON.stringify({ digest, checkout, usePlan }),
    signal,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Payment verification failed. Please try again.')
  return result
}
