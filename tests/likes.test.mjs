import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './s3-fixture.mjs'
import { likeCounts, changeFavorites } from '../lib/likes.ts'
import { collection } from '../lib/collection.ts'
import { catalog } from '../lib/catalog.ts'

test('atomic favorite counts handle concurrent saves, retries and duplicate legacy favorites', async (t) => {
  const mock = await fixture()
  t.after(() => mock.close())
  const [first, second, third] = ['1', '2', '3'].map((x) => x.repeat(64))
  const id = 'fur-elise'
  await changeFavorites(first, (data) => {
    data.favorites = [id, id, 'unknown']
  })
  const counts = await likeCounts()
  assert.equal(counts[id], 1)
  assert.deepEqual(Object.keys(counts).sort(), catalog.map((p) => p.id).sort())
  const add = (owner) => collection(owner).favorite(id, true)
  await Promise.all([add(second), add(third), add(second)])
  assert.equal((await likeCounts())[id], 3)
  await collection(second).favorite(id, false)
  await collection(second).favorite(id, false)
  assert.equal((await likeCounts())[id], 2)
  await collection(first).favorite(id, false)
  assert.equal((await likeCounts())[id], 1)
  assert.deepEqual((await collection(third).list(0)).favorites, [id])
  assert.deepEqual((await collection(second).list(0)).favorites, [])
  assert.equal(mock.objects.size, 0)
})
