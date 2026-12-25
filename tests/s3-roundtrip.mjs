import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { collection } from '../lib/collection.ts'
import { namespace, removeObject, readJson, writeJson, audioLimit } from '../lib/storage.ts'

export async function roundtrip(put) {
  const user = randomBytes(32).toString('hex')
  const library = collection(user)
  const other = collection(randomBytes(32).toString('hex'))
  const index = namespace(user) + '/index.json'
  const id = crypto.randomUUID()
  const item = {
    id,
    created: Date.now(),
    score: {
      title: 'S3 round trip',
      composer: '',
      bpm: 90,
      beats: 4,
      notes: [{ pitch: 60, start: 1, duration: 2, velocity: 0.5 }],
    },
  }
  const data = randomBytes(256)
  assert.equal(await readJson(index), undefined)
  try {
    await library.save(item)
    const first = await readJson(index)
    await Promise.all(['a', 'b', 'c'].map((piece) => library.favorite(piece, true)))
    assert.deepEqual((await library.list(0)).favorites.sort(), ['a', 'b', 'c'])
    await assert.rejects(writeJson(index, first.value, first.tag), (e) => e.$metadata?.httpStatusCode === 412)
    await library.save({ ...item, score: { ...item.score, title: 'Updated' } })
    assert.equal((await library.get(id)).score.title, 'Updated')
    assert.equal(await other.get(id), undefined)
    await assert.rejects(other.recording(id, 'mp3', 256))
    await assert.rejects(library.recording(id, 'mp3', audioLimit + 1))
    const { url } = await library.recording(id, 'mp3', data.length)
    assert.ok(url)
    const address = new URL(url)
    assert.equal(address.searchParams.get('X-Amz-Expires'), '300')
    const [upload, replay] = await put(url, data)
    assert.equal(upload, 200)
    assert.equal(replay, 412)
    await library.recording(id, 'mp3')
    assert.equal(await other.download(id), null)
    const download = await library.download(id)
    assert.equal(new URL(download).searchParams.get('X-Amz-Expires'), '60')
    const result = await fetch(download)
    assert.equal(result.status, 200)
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), data)
    await library.remove(id)
    assert.equal((await library.list(0)).items.length, 0)
    assert.equal((await fetch(download)).status, 404)
  } finally {
    if ((await library.get(id)) !== undefined) await library.remove(id)
    await removeObject(index)
  }
}
