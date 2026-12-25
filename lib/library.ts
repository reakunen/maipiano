import type { WebConfig } from './firebase-config'
import type { AvatarId } from './avatars'
import { values, createStore } from 'idb-keyval'
import type { Score } from './score'
import type { Piece } from './catalog'

export type ReviewState = 'queued' | 'processing' | 'applied' | 'unavailable'
export function pendingReview(state?: ReviewState) {
  return state === 'queued' || state === 'processing'
}
export type Upload = {
  review?: ReviewState
  owner?: string
  audioExt?: string
  id: string
  score: Score
  detectedTempo?: number
  reference?: string
  created: number
}
export type Remote = {
  remote: true
  review?: ReviewState
  owner: string
  id: string
  title: string
  bpm: number
  created: number
  audioExt?: string
}
export type Recording = Remote | Upload
export type Item = Piece | Upload
export type Account = {
  id: string
  email: string
  name: string
  avatar: AvatarId
  password: boolean
  google: boolean
}
export type Store = {
  audioReview?: boolean
  queuedReview?: boolean
  firebase?: WebConfig | null
  authEnabled: boolean
  user: Account | null
  owned: string[]
  mode: 'stripe' | 'demo' | 'disabled'
}
export const title = (i: Item | Remote) => ('score' in i ? i.score.title : i.title)
export const sheetPreview = (piece: Piece) => '/sheet-music/' + piece.id + '.webp'
export const price = (i: Piece) => (i.price ? '$' + i.price.toFixed(2) : 'Free')
export function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}
let localStore: ReturnType<typeof createStore>
function store() {
  return (localStore ??= createStore('mypiano-transcriptions', 'scores'))
}
export const readUploads = async () => (await values<Upload>(store())).sort((a, b) => b.created - a.created)

export async function readScore(item: Item | Remote, preview = false): Promise<Score> {
  if ('remote' in item) return (await resolveRecording(item)).score
  if ('score' in item) return item.score
  const response = await fetch('/api/scores/' + item.id + (preview ? '?preview=1' : ''))
  if (!response.ok) throw new Error('The score could not be loaded. Please try again.')
  return response.json()
}

export async function download(item: Item, format: 'musicxml' | 'mp3' | 'pdf') {
  let blob: Blob
  if (format === 'pdf' && !('score' in item)) {
    const response = await fetch('/api/scores/' + item.id + '?format=pdf')
    if (!response.ok) throw new Error('The PDF could not be loaded.')
    blob = await response.blob()
  } else {
    const [score, { scoreFile }] = await Promise.all([readScore(item), import('./exports')])
    blob = await scoreFile(score, format)
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = title(item).replace(/[/\\:*?"<>|]/g, '-') + '.' + format
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

async function libraryRequest<T>(owner: string, path = '', body?: object): Promise<T> {
  const response = await fetch('/api/library' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: { 'x-piano-user': owner, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error('Could not sync this library.')
  return response.json()
}
export const changeLibrary = (owner: string, body: object) => libraryRequest<{ url: string }>(owner, '', body)
export const setFavorite = (owner: string, piece: string, active: boolean) =>
  libraryRequest<{ count?: number }>(owner, '', { action: 'favorite', piece, active })
export async function resolveRecording(item: Recording): Promise<Upload> {
  if (!('remote' in item)) return item
  return libraryRequest(item.owner, '?id=' + encodeURIComponent(item.id))
}
export async function accountLibrary(owner: string) {
  const items: Remote[] = []
  let favorites: string[] = []
  let likes: Record<string, number> | undefined
  for (;;) {
    const page = await libraryRequest<{
      items: Remote[]
      favorites?: string[]
      likes?: Record<string, number>
      more: boolean
    }>(owner, '?offset=' + items.length)
    if (page.favorites) favorites = page.favorites
    if (page.likes) likes = page.likes
    items.push(...page.items)
    if (!page.more) return { items, favorites, likes }
  }
}
export async function archive(owner: string, id: string, file: File) {
  const ext = file.name.toLowerCase().split('.').pop() as 'mp3' | 'wav' | 'm4a'
  const { url, existing } = await libraryRequest<{
    url: string
    existing?: boolean
  }>(owner, '', {
    action: 'sign',
    size: file.size,
    id,
    ext,
  })
  if (existing) {
    await changeLibrary(owner, { action: 'attach', id, ext })
    return ext
  }
  const type = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4' }[ext]
  const uploaded = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': type, 'if-none-match': '*' },
    body: file,
    referrerPolicy: 'no-referrer',
  })
  if (!uploaded.ok) throw new Error('Upload failed')
  await changeLibrary(owner, { action: 'attach', id, ext })
  return ext
}
