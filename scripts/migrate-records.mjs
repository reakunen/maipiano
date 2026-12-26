// One-time, offline import. This program never deletes source data or overwrites
// a differing destination. Run against a quiescent store, then run verify again.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { GetObjectCommand, S3Client, paginateListObjectsV2 } from '@aws-sdk/client-s3'
import { awsClientOptions, exportKeys } from '../lib/storage.ts'
import { get, update, records, accountKey, query, table } from '../lib/records.ts'
import { changeOrders } from '../lib/orders.ts'
import { collection, libraryRows } from '../lib/collection.ts'
import { changeFavorites, favorites } from '../lib/likes.ts'
import { loadScore, storeScore } from '../lib/score-records.ts'

function check(ok, message) {
  if (!ok) throw new Error(message)
}
const same = (a, b, kind) => check(isDeepStrictEqual(a, b), 'Record mismatch: ' + kind)
const mode = process.argv[2]
const write = mode === 'import'
const Bucket = process.env.S3_BUCKET
check(['inspect', 'verify', 'import'].includes(mode), 'Choose inspect, import or verify')
check(
  awsClientOptions().profile === 'maipiano' &&
    process.env.AWS_REGION === 'us-west-2' &&
    Bucket &&
    table() === Bucket + '-records',
  'Check AWS migration configuration',
)
const client = new S3Client(awsClientOptions())
async function inventory() {
  const objects = new Map()
  for await (const page of paginateListObjectsV2({ client }, { Bucket, Prefix: 'app/' }))
    for (const { Key, ETag } of page.Contents) objects.set(Key.slice(4), ETag)
  return objects
}
const metadata = (objects) => [...objects].filter(([key]) => key.endsWith('.json'))
async function migrate() {
  const objects = await inventory()
  const sources = metadata(objects)
  check(sources.length > 0, 'No metadata')
  const digest = createHash('sha256').update(JSON.stringify(sources)).digest('hex')
  const counts = { identity: 0, orders: 0, index: 0, score: 0, usage: 0, likes: 0 }
  const totals = new Map(),
    snapshots = {},
    indexes = new Map(),
    scores = new Map()
  let likes
  async function single(pk, value) {
    if (mode === 'inspect') return
    if (write)
      await update(
        pk,
        () => value,
        (existing) => same(existing, value, 'existing record'),
      )
    same((await get(pk))?.data, value, 'single record')
  }
  for (const [key, IfMatch] of sources) {
    const { Body } = await client.send(new GetObjectCommand({ Bucket, Key: 'app/' + key, IfMatch }))
    const data = JSON.parse(await Body.transformToString())
    if (key === 'users/catalog/likes.json') {
      likes = data
      counts.likes++
      continue
    }
    const month = key.match(/^usage\/openai\/(\d{4}-\d\d)\.json$/)?.[1]
    if (month) {
      check(Number.isSafeInteger(data.reservedCents) && data.reservedCents >= 0, 'Invalid usage')
      await single('budget#' + month, data)
      counts.usage++
      continue
    }
    const match = key.match(/^users\/([0-9a-f]{64})\/(.+)$/)
    check(match, 'Unknown metadata prefix')
    const [, owner, path] = match
    if (path === 'identity.json') {
      check(/^[a-f0-9]{64}$/.test(data.owner) && Array.isArray(data.devices), 'Invalid identity')
      await single(accountKey('identity', owner), data)
      counts.identity++
    } else if (/^orders-(test|live)\.json$/.test(path)) {
      const live = path === 'orders-live.json'
      const pk = accountKey(live ? 'live' : 'test', owner)
      const expected = new Map(data.orders.map((row) => [row.id, row]))
      check(
        expected.size === data.orders.length &&
          data.orders.every((o) => o.user_id === owner && o.live === live),
        'Invalid ledger',
      )
      if (write)
        await changeOrders(owner, live, (rows) => {
          if (!rows.length) rows.push(...data.orders)
        })
      if (mode !== 'inspect') same(await records(pk), expected, 'orders')
      counts.orders += data.orders.length
    } else if (path === 'index.json') {
      indexes.set(owner, data)
      counts.index++
    } else if (/^scores\/[0-9a-f-]+\.json$/i.test(path)) {
      check(!data.generatedBy || data.generatedBy === owner, 'Wrong revision owner')
      scores.set(key, data)
      if (write && !(await loadScore(owner, key))) await storeScore(owner, key, data)
      if (mode !== 'inspect') same(await loadScore(owner, key), data, 'score')
      counts.score++
    } else throw new Error('Unrecognized user record')
  }
  for (const [owner, data] of indexes) {
    const { items, cleanup = [], ...snapshot } = data
    check(Array.isArray(snapshot.favorites), 'Invalid favorites')
    if (snapshot.favorites.length || snapshot.favoriteVersion) snapshots[owner] = snapshot
    for (const piece of new Set(snapshot.favorites)) totals.set(piece, (totals.get(piece) ?? 0) + 1)
    for (const entry of items) {
      const full = scores.get(entry.file)
      check(
        entry.file.startsWith('users/' + owner + '/scores/') &&
          full &&
          full.id === entry.id &&
          full.revision === entry.revision,
        'Invalid library pointer',
      )
      if (entry.revision)
        for (const file of exportKeys(owner, entry)) check(objects.has(file), 'Missing export')
      if (entry.audioExt)
        check(
          objects.has('users/' + owner + '/audio/' + entry.id + '.' + entry.audioExt),
          'Missing recording',
        )
      check(!entry.job, 'Finish pending jobs first')
    }
    if (mode === 'inspect') continue
    const library = libraryRows(owner)
    if (write) {
      await library.update((index) => {
        if (!index.items.length && !index.cleanup.length) Object.assign(index, { items, cleanup })
      })
      await changeFavorites(owner, (current) => {
        if (!current.favorites.length && !current.favoriteVersion) Object.assign(current, snapshot)
      })
    }
    same(await library.read(), { items, cleanup }, 'library')
    same(await favorites(owner), snapshot, 'favorites')
    for (const entry of items)
      same((await collection(owner).get(entry.id))?.score, scores.get(entry.file).score, 'readback')
  }
  if (likes) same(likes, snapshots, 'legacy favorites tally')
  if (mode !== 'inspect')
    same(new Map((await query('likes')).map((row) => [row.sk, row.data])), totals, 'counts')
  same(metadata(await inventory()), sources, 'source changed during migration')
  console.log(mode, counts, sources.length, 'source objects', digest)
}
migrate().catch((error) => {
  console.error(error.constructor === Error ? error.message : error.name)
  process.exitCode = 1
})
