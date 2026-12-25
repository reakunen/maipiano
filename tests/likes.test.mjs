import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './s3-fixture.mjs'
import { writeJson, namespace } from '../lib/storage.ts'
import { likeCounts, syncLikes } from '../lib/likes.ts'
import { collection } from '../lib/collection.ts'
import { catalog } from '../lib/catalog.ts'

test('counts legacy favorites once, handles concurrent saves, retries and out-of-order removals', async (t) => {
  const s3 = await fixture()
  t.after(() => s3.close())
  const [first, second, third] = ['1', '2', '3'].map((x) => x.repeat(64))
  const id = 'fur-elise'
  await writeJson(namespace(first) + '/index.json', { items: [], favorites: [id, id, 'unknown'] })
  const counts = await likeCounts()
  assert.equal(counts[id], 1)
  assert.deepEqual(Object.keys(counts).sort(), catalog.map((p) => p.id).sort())
  const add = async (owner) => syncLikes(owner, await collection(owner).favorite(id, true))
  await Promise.all([add(second), add(third), add(second)])
  assert.equal((await likeCounts())[id], 3)
  const old = await collection(second).favorite(id, true)
  const removed = await collection(second).favorite(id, false)
  assert.equal((await syncLikes(second, removed))[id], 2)
  assert.equal((await syncLikes(second, old))[id], 2)
  assert.equal((await syncLikes(first, await collection(first).favorite(id, false)))[id], 1)
  assert.deepEqual((await collection(third).list(0)).favorites, [id])
  assert.deepEqual((await collection(second).list(0)).favorites, [])
})
