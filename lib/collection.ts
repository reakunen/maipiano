import type { Upload } from './library'
import {
  namespace,
  readJson,
  updateJson,
  writeJson,
  removeObject,
  existingAudio,
  downloadAudio,
  signAudio,
  type AudioExt,
} from './storage'
type Entry = { id: string; title: string; created: number; bpm: number; file: string; audioExt?: AudioExt }
type Index = { items: Entry[]; favorites: string[] }
const empty = (): Index => ({ items: [], favorites: [] })
export function collection(user: string) {
  const base = namespace(user)
  const index = base + '/index.json'
  const read = async () => (await readJson<Index>(index))?.value ?? empty()
  const update = <R>(fn: (value: Index) => R) => updateJson(index, empty, fn)
  const audio = (id: string, ext: AudioExt) => base + '/audio/' + id + '.' + ext
  const find = async (id: string) => (await read()).items.find((item) => item.id === id)
  async function list(offset: number) {
    const data = await read()
    return {
      items: data.items
        .slice(offset, offset + 100)
        .map(({ file, ...item }) => ({ ...item, owner: user, remote: true })),
      favorites: offset === 0 ? data.favorites : undefined,
      more: data.items.length > offset + 100,
    }
  }
  async function get(id: string) {
    const entry = await find(id)
    if (!entry) return
    const full = await readJson<Upload>(entry.file)
    if (!full) throw new Error('Missing score')
    return { ...full.value, audioExt: entry.audioExt, owner: user }
  }
  async function favorite(piece: string, active: boolean) {
    await update((data) => {
      data.favorites = data.favorites.filter((id) => id !== piece)
      if (active) data.favorites.push(piece)
    })
  }
  async function save(item: Upload) {
    const { id, score, created, reference, detectedTempo } = item
    const file = base + '/scores/' + id + '-' + crypto.randomUUID() + '.json'
    await writeJson(file, { id, score, created, reference, detectedTempo })
    const previous = await update((data) => {
      const old = data.items.find((row) => row.id === id)
      const entry = { id, created, title: score.title, bpm: score.bpm, file, audioExt: old?.audioExt }
      data.items = [entry, ...data.items.filter((row) => row.id !== id)].sort(
        (a, b) => b.created - a.created || a.id.localeCompare(b.id),
      )
      return old?.file
    })
    if (previous) await removeObject(previous)
  }
  async function remove(id: string) {
    const old = await update((data) => {
      const row = data.items.find((entry) => entry.id === id)
      data.items = data.items.filter((entry) => entry.id !== id)
      return row
    })
    await Promise.all([
      ...(old ? [removeObject(old.file)] : []),
      ...(['mp3', 'wav', 'm4a'] as const).map((ext) => removeObject(audio(id, ext))),
    ])
  }
  async function recording(id: string, ext: AudioExt, size?: number) {
    const entry = await find(id)
    if (!entry || (entry.audioExt && entry.audioExt !== ext)) throw new Error('Unavailable recording')
    const key = audio(id, ext)
    const length = await existingAudio(key, ext)
    if (size !== undefined) {
      if (length && length !== size) throw new Error('Recording already exists')
      return length ? { existing: true } : { url: await signAudio(key, ext, size) }
    }
    if (!length) throw new Error('Recording incomplete')
    await update((data) => {
      const row = data.items.find((entry) => entry.id === id)
      if (!row || (row.audioExt && row.audioExt !== ext)) throw new Error('Score changed')
      row.audioExt = ext
    })
    return { ok: true }
  }
  async function download(id: string) {
    const entry = await find(id)
    return entry?.audioExt ? await downloadAudio(audio(id, entry.audioExt), entry.audioExt) : null
  }
  return { list, get, save, remove, favorite, recording, download }
}
