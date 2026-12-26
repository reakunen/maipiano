import type { Upload, ReviewState } from './library'
import {
  namespace,
  reviewAudioKey,
  readJson,
  updateJson,
  writeJson,
  writeExports,
  exportKeys,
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
  revision?: string
  audioExt?: AudioExt
}
type Cleanup = Pick<Entry, 'id' | 'file' | 'revision'> & { after: number }
type Index = { items: Entry[]; favorites: string[]; favoriteVersion?: number; cleanup?: Cleanup[] }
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
      favoriteVersion: data.favoriteVersion ?? 0,
      more: data.items.length > offset + 100,
    }
  }
  async function get(id: string) {
    const entry = await find(id)
    if (!entry) return
    const full = await readJson<Upload & { generatedBy?: string; revision?: string }>(entry.file)
    if (!full) throw new Error('Missing score')
    return {
      ...full.value,
      review: reviewState(entry) ?? full.value.review,
      audioExt: entry.audioExt,
      owner: user,
    }
  }
  async function favorite(piece: string, active: boolean) {
    return update((data) => {
      if (data.favorites.includes(piece) !== active) {
        data.favorites = data.favorites.filter((id) => id !== piece)
        if (active) data.favorites.push(piece)
        data.favoriteVersion = (data.favoriteVersion ?? 0) + 1
      }
      return { favorites: data.favorites, favoriteVersion: data.favoriteVersion ?? 0 }
    })
  }
  // Register unpublished revisions before PUT. A crash leaves the keys in
  // the private index for a later mutation to reclaim. Committing publishes
  // the whole revision and retires its predecessor in one conditional write.
  function retire(data: Index, { id, file, revision }: Entry) {
    data.cleanup ??= []
    data.cleanup.push({ id, file, revision, after: 0 })
  }
  async function clean(force?: string) {
    const { cleanup } = await read()
    const expired = cleanup?.filter((row) => row.file === force || row.after <= Date.now())
    if (!expired?.length) return
    for (const { id, file, revision } of expired) {
      const keys = revision ? exportKeys(user, { id, revision }) : []
      await Promise.all([file, ...keys].map(removeObject))
    }
    const deleted = new Set(expired.map(({ file }) => file))
    await update((data) => {
      data.cleanup = data.cleanup?.filter((row) => !deleted.has(row.file))
      if (!data.cleanup?.length) delete data.cleanup
    })
  }
  async function publish(item: Upload, job?: string, createOnly = false) {
    const { id, score, created, reference, detectedTempo } = item
    const review = job ? 'hybrid' : item.review
    const revision = crypto.randomUUID()
    const file = base + '/scores/' + id + '-' + revision + '.json'
    const after = Date.now() + 3600000
    const active = (row?: Entry) => !job || (row?.job?.id === job && reviewState(row) === 'processing')
    const initial = await update((data) => {
      const row = data.items.find((row) => row.id === id)
      if (!active(row) || (createOnly && row)) return
      data.cleanup ??= []
      data.cleanup.push({ id, file, revision, after })
      return row?.file ?? null
    })
    if (initial === undefined) return false
    try {
      const { renderRevision } = await import('./server-exports')
      const files = await renderRevision(score)
      await writeExports(user, { id, revision }, files)
      await writeJson(file, {
        id,
        score,
        created,
        reference,
        detectedTempo,
        review,
        revision,
        generatedBy: user,
      })
      await update((data) => {
        const old = data.items.find((row) => row.id === id)
        if (!active(old)) return
        if ((old?.file ?? null) !== initial || Date.now() >= after)
          throw new Error('The score changed while exporting. Please retry.')
        data.cleanup = data.cleanup?.filter((row) => row.file !== file)
        if (old) retire(data, old)
        if (!data.cleanup?.length) delete data.cleanup
        const entry: Entry = {
          id,
          created,
          review,
          title: score.title,
          bpm: score.bpm,
          file,
          revision,
          audioExt: old?.audioExt,
        }
        data.items = [entry, ...data.items.filter((row) => row.id !== id)].sort(
          (a, b) => b.created - a.created || a.id.localeCompare(b.id),
        )
      })
    } finally {
      // Re-read after ambiguous failures. Never delete a published version.
      await clean(file)
    }
    return true
  }
  async function save(item: Upload) {
    await publish(item)
  }
  async function remove(id: string) {
    const old = await update((data) => {
      const row = data.items.find((entry) => entry.id === id)
      data.items = data.items.filter((entry) => entry.id !== id)
      if (row) retire(data, row)
      return row
    })
    await Promise.all([
      clean(),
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
        row.review === 'hybrid' ||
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
    await publish(item, job)
  }
  return {
    list,
    get,
    save,
    create: (item: Upload) => publish(item, undefined, true),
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
