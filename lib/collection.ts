import type { Upload, ReviewState } from './library'
import {
  namespace,
  reviewAudioKey,
  readJson,
  updateJson,
  writeJson,
  removeObject,
  existingAudio,
  downloadAudio,
  signAudio,
  type AudioExt,
} from './storage'
type Job = {
  id: string
  state: 'uploading' | 'queued' | 'processing'
  at: number
}
type Entry = {
  job?: Job
  review?: ReviewState
  id: string
  title: string
  created: number
  bpm: number
  file: string
  audioExt?: AudioExt
}
type Index = { items: Entry[]; favorites: string[] }
const empty = (): Index => ({ items: [], favorites: [] })
function reviewState(entry: Entry) {
  const job = entry.job
  if (!job || job.state === 'uploading') return entry.review
  // A dead-lettered or interrupted job must leave the local score usable.
  if (Date.now() - job.at > (job.state === 'queued' ? 6 * 3600000 : 15 * 60000)) return 'unavailable'
  return job.state
}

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
      items: data.items.slice(offset, offset + 100).map(({ file, job, ...item }) => ({
        ...item,
        review: reviewState({ ...item, job, file }),
        owner: user,
        remote: true,
      })),
      favorites: offset === 0 ? data.favorites : undefined,
      more: data.items.length > offset + 100,
    }
  }
  async function get(id: string) {
    const entry = await find(id)
    if (!entry) return
    const full = await readJson<Upload>(entry.file)
    if (!full) throw new Error('Missing score')
    return {
      ...full.value,
      review: reviewState(entry) ?? full.value.review,
      audioExt: entry.audioExt,
      owner: user,
    }
  }
  async function favorite(piece: string, active: boolean) {
    await update((data) => {
      data.favorites = data.favorites.filter((id) => id !== piece)
      if (active) data.favorites.push(piece)
    })
  }
  async function save(item: Upload) {
    const { id, score, created, reference, detectedTempo, review } = item
    const file = base + '/scores/' + id + '-' + crypto.randomUUID() + '.json'
    await writeJson(file, {
      id,
      score,
      created,
      reference,
      detectedTempo,
      review,
    })
    const previous = await update((data) => {
      const old = data.items.find((row) => row.id === id)
      const entry = {
        id,
        created,
        review,
        title: score.title,
        bpm: score.bpm,
        file,
        audioExt: old?.audioExt,
      }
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
      ...(old?.job ? [removeObject(reviewAudioKey(user, old.job.id))] : []),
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
  // Attach a server-generated ID to a single immutable score revision.
  // An edit replaces the entry, so an old worker can never overwrite it.
  async function prepare(id: string) {
    const job = crypto.randomUUID()
    await update(({ items }) => {
      const row = items.find((x) => x.id === id)
      if (
        !row ||
        row.review === 'applied' ||
        (row.job &&
          reviewState(row) !== 'unavailable' &&
          (row.job.state !== 'uploading' || Date.now() - row.job.at < 300000))
      )
        throw new Error('Review unavailable')
      row.job = { id: job, state: 'uploading', at: Date.now() }
    })
    return job
  }

  async function transition(job: string, from: Job['state'], to: 'queued' | 'processing' | 'unavailable') {
    return update(({ items }) => {
      const row = items.find((x) => x.job?.id === job)
      if (!row?.job || row.job.state !== from) return false
      if (to === 'unavailable') {
        row.review = 'unavailable'
        delete row.job
      } else {
        row.job = { id: job, state: to, at: Date.now() }
      }
      return true
    })
  }

  async function jobEntry(job: string) {
    const row = (await read()).items.find((x) => x.job?.id === job)
    return row && { id: row.id, state: reviewState(row) }
  }

  async function completeReview(job: string, item: Upload) {
    const file = base + '/scores/' + item.id + '-' + crypto.randomUUID() + '.json'
    const { owner, audioExt, ...document } = item
    await writeJson(file, { ...document, review: 'applied' })
    const previous = await update(({ items }) => {
      const row = items.find((x) => x.id === item.id && x.job?.id === job)
      if (!row || reviewState(row) !== 'processing') return
      const prior = row.file
      row.file = file
      row.bpm = item.score.bpm
      row.review = 'applied'
      delete row.job
      return prior
    })
    await removeObject(previous ?? file)
  }
  return {
    list,
    get,
    save,
    remove,
    favorite,
    recording,
    download,
    prepare,
    transition,
    jobEntry,
    completeReview,
  }
}
