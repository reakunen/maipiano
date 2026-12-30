import type { Feedback } from './feedback'
import type { Processing, Seed } from './notation'
import { type Write, accountKey, records, change, get as getRow } from './records'
import { loadScore, storeScore, deleteScore } from './score-records'
import { favorites, favorite as saveFavorite } from './likes'
import type { Upload, Remote, ReviewState } from './library'
import { savedReference } from './reference'
import {
  namespace,
  reviewAudioKey,
  writeExports,
  exportKeys,
  removeObject,
  existingAudio,
  downloadAudio,
  signAudio,
  type AudioExt,
} from './storage'
export type JobOptions = Processing & {
  size: number
  live: boolean
  seed?: Seed
}
type Job = {
  recipient?: string
  options?: JobOptions
  id: string
  state: 'uploading' | 'queued' | 'processing'
  at: number
}
type Entry = {
  transcription?: boolean
  feedback?: Feedback & { updatedAt: number; consentVersion: 1 }
  noticeClaimed?: boolean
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
type Index = { items: Entry[]; cleanup?: Cleanup[] }
type LibraryRow = Entry | Cleanup
function unpack(rows: Map<string, LibraryRow>): Index {
  const items: Entry[] = [],
    cleanup: Cleanup[] = []
  for (const row of rows.values()) {
    if ('after' in row) cleanup.push(row)
    else items.push(row)
  }
  items.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
  return { items, cleanup }
}
export function libraryRows(user: string) {
  const pk = accountKey('library', user)
  return {
    read: async () => unpack(await records<LibraryRow>(pk)),
    update: <R>(apply: (index: Index) => R, extra?: (result: R) => Promise<Write[]>) =>
      change<LibraryRow, R>(
        pk,
        (rows) => {
          const index = unpack(rows)
          const result = apply(index)
          rows.clear()
          for (const row of index.items) rows.set('entry#' + row.id, row)
          for (const row of index.cleanup ?? []) rows.set('cleanup#' + row.file, row)
          return result
        },
        extra,
      ),
  }
}
function ratingFor(entry?: Entry) {
  // Older worker results have a review state but no explicit source marker.
  if (!entry?.file || !entry.revision || entry.job || !(entry.transcription || entry.review)) return
  return { revision: entry.revision, feedback: entry.feedback }
}

function reviewState(entry: Entry) {
  const job = entry.job
  if (job?.state === 'uploading' && !entry.file && Date.now() - job.at >= 300000) return 'unavailable'
  if (!job || job.state === 'uploading') return entry.review
  // A dead-lettered or interrupted job must leave the local score usable.
  if (Date.now() - job.at > (job.state === 'queued' ? 6 * 3600000 : 15 * 60000)) return 'unavailable'
  return job.state
}

export function collection(user: string) {
  const base = namespace(user)
  const { read, update } = libraryRows(user)
  const audio = (id: string, ext: AudioExt) => base + '/audio/' + id + '.' + ext
  const find = async (id: string) => (await getRow<Entry>(accountKey('library', user), 'entry#' + id))?.data
  function visible(row: Entry) {
    return !!row.file || reviewState(row) === 'unavailable' || (!!row.job && row.job.state !== 'uploading')
  }
  // Only send display fields. New internal entry fields must stay private by default.
  function summary(row: Entry): Remote {
    return {
      remote: true,
      owner: user,
      id: row.id,
      title: row.title,
      created: row.created,
      bpm: row.bpm,
      revision: row.revision,
      audioExt: row.audioExt,
      review: reviewState(row),
      ...(!row.file ? { awaitingScore: true } : {}),
    }
  }
  async function lookup(id: string) {
    const row = await find(id)
    return row && visible(row) ? summary(row) : null
  }
  async function list(offset: number) {
    const [data, saved] = await Promise.all([read(), offset === 0 ? favorites(user) : undefined])
    const items = data.items.filter(visible)
    return {
      items: items.slice(offset, offset + 100).map(summary),
      favorites: saved?.favorites,
      more: items.length > offset + 100,
    }
  }
  async function rate(id: string, revision: string, feedback: Feedback | null) {
    return update(({ items }) => {
      const entry = items.find((row) => row.id === id)
      if (!entry || ratingFor(entry)?.revision !== revision) return false
      if (feedback)
        entry.feedback = {
          ...feedback,
          updatedAt: Date.now(),
          consentVersion: 1,
        }
      else delete entry.feedback
      return true
    })
  }
  async function get(id: string, includeRating = false) {
    const entry = await find(id)
    if (!entry?.file) return
    const full = await loadScore(user, entry.file)
    if (!full) throw new Error('Missing score')
    return {
      ...full,
      reference: savedReference(full.reference),
      ...(includeRating ? { rating: ratingFor(entry) } : {}),
      review: reviewState(entry) ?? full.review,
      audioExt: entry.audioExt,
      owner: user,
    }
  }
  const favorite = (piece: string, active: boolean) => saveFavorite(user, piece, active)
  // Register unpublished revisions before PUT. A crash leaves the keys in
  // the private index for a later mutation to reclaim. Committing publishes
  // the whole revision and retires its predecessor in one conditional write.
  function retire(data: Index, { id, file, revision }: Entry) {
    if (!file) return
    data.cleanup ??= []
    data.cleanup.push({ id, file, revision, after: 0 })
  }
  async function clean(force?: string) {
    const { cleanup } = await read()
    const expired = cleanup?.filter((row) => row.file === force || row.after <= Date.now())
    if (!expired?.length) return
    for (const { id, file, revision } of expired) {
      const keys = revision ? exportKeys(user, { id, revision }) : []
      await Promise.all([deleteScore(user, file), ...keys.map(removeObject)])
    }
    const deleted = new Set(expired.map(({ file }) => file))
    await update((data) => {
      data.cleanup = data.cleanup?.filter((row) => !deleted.has(row.file))
      if (!data.cleanup?.length) delete data.cleanup
    })
  }
  async function publish(
    item: Upload,
    job?: string,
    createOnly: false | 'save' | 'import' = false,
    outcome: ReviewState = 'hybrid',
    authorized?: () => Promise<boolean>,
    extra?: () => Promise<Write[]>,
  ) {
    const { id, score, created, detectedTempo } = item
    const reference = savedReference(item.reference)
    const review = job ? outcome : item.review
    const revision = crypto.randomUUID()
    const file = base + '/scores/' + id + '-' + revision
    const after = Date.now() + 3600000
    const active = (row?: Entry) => !job || (row?.job?.id === job && reviewState(row) === 'processing')
    const initial = await update((data) => {
      const row = data.items.find((row) => row.id === id)
      if (!active(row) || (createOnly && row && (row.file || reviewState(row) !== 'unavailable'))) return
      data.cleanup ??= []
      data.cleanup.push({ id, file, revision, after })
      return row?.file ?? null
    })
    if (initial === undefined) return false
    try {
      const { renderRevision } = await import('./server-exports')
      const files = await renderRevision(score)
      await writeExports(user, { id, revision }, files)
      await storeScore(user, file, {
        id,
        score,
        created,
        reference,
        detectedTempo,
        review,
        revision,
        generatedBy: user,
      })
      if (authorized && !(await authorized())) return false
      return await update(
        (data) => {
          const old = data.items.find((row) => row.id === id)
          if (!active(old)) return false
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
            noticeClaimed: old?.noticeClaimed,
            transcription: !!job || createOnly === 'save',
          }
          data.items = [entry, ...data.items.filter((row) => row.id !== id)]
          return true
        },
        extra ? (ok) => (ok ? extra() : Promise.resolve([])) : undefined,
      )
    } finally {
      // Re-read after ambiguous failures. Never delete a published version.
      await clean(file)
    }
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
  async function prepare(id: string, options?: JobOptions) {
    const job = crypto.randomUUID()
    await update(({ items }) => {
      let row = items.find((x) => x.id === id)
      if (options?.seed) {
        if (row?.file) throw new Error('Score already exists')
        if (!row) {
          row = {
            id,
            created: Date.now(),
            file: '',
            title: options.seed.title,
            bpm: 0,
          }
          items.push(row)
        }
      } else if (!row?.file) throw new Error('No draft')
      if (
        !row ||
        row.review === 'applied' ||
        row.review === 'hybrid' ||
        row.review === 'specialist' ||
        row.review === 'assisted' ||
        (row.job &&
          (row.job.state === 'uploading'
            ? Date.now() - row.job.at < 300000
            : reviewState(row) !== 'unavailable'))
      )
        throw new Error('Review unavailable')
      if (options?.seed) {
        row.title = options.seed.title
        row.created = Date.now()
      }
      row.job = { id: job, state: 'uploading', at: Date.now(), options }
    })
    return job
  }

  async function transition(
    job: string,
    from: Job['state'],
    to: 'queued' | 'processing' | 'unavailable',
    recipient?: string,
  ) {
    return update(({ items }) => {
      const row = items.find((x) => x.job?.id === job)
      if (!row?.job || row.job.state !== from) return false
      if (to === 'unavailable') {
        row.review = 'unavailable'
        delete row.job
      } else {
        row.job = { ...row.job, state: to, at: Date.now() }
        if (to === 'queued' && recipient) row.job.recipient = recipient
      }
      return true
    })
  }

  async function jobEntry(job: string) {
    const row = (await read()).items.find((x) => x.job?.id === job)
    return (
      row && {
        id: row.id,
        state: reviewState(row),
        options: row.job?.options,
        recipient: row.job?.recipient,
        created: row.created,
      }
    )
  }

  async function claimNotice(id: string, revision: string) {
    return update(({ items }) => {
      const row = items.find((item) => item.id === id)
      if (!row?.file || row.revision !== revision || row.job || row.noticeClaimed) return false
      row.noticeClaimed = true
      return true
    })
  }

  async function completeReview(
    job: string,
    item: Upload,
    outcome?: ReviewState,
    authorized?: () => Promise<boolean>,
    extra?: () => Promise<Write[]>,
  ) {
    return publish(item, job, false, outcome, authorized, extra)
  }
  return {
    list,
    lookup,
    get,
    save,
    create: (item: Upload, source: 'save' | 'import' = 'import') => publish(item, undefined, source),
    rating: async (id: string) => ratingFor(await find(id)),
    rate,
    remove,
    favorite,
    recording,
    download,
    prepare,
    transition,
    jobEntry,
    completeReview,
    claimNotice,
  }
}
