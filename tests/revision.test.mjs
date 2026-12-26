import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { collection } from '../lib/collection.ts'
import { scoreFile } from '../lib/exports.ts'
import { editorCopy } from '../lib/score-editor.ts'
import { fixture } from './s3-fixture.mjs'

// Excerpt from the public-domain 1888 source identified in private/scores/README.md.
const source = JSON.parse(readFileSync(new URL('../private/scores/fur-elise.json', import.meta.url)))
const score = {
  ...source,
  title: 'Für Elise',
  composer: 'Ludwig van Beethoven',
  level: 'Beginner',
  pickup: true,
  notes: source.notes
    .filter(([start]) => start < 48)
    .map(([start, pitch, duration, velocity, staff]) => ({
      start: start / 8,
      pitch,
      staff,
      velocity: velocity / 127,
      duration: duration / 8,
    })),
}

test('store complete private revisions, roll back failed exports and reclaim superseded files', async (t) => {
  let blocked = ''
  const s3 = await fixture({
    rejectRequest: (method, path) => blocked && method === blocked && path.endsWith('/score.pdf'),
  })
  t.after(() => s3.close())
  const owner = 'a'.repeat(64)
  const other = 'b'.repeat(64)
  const library = collection(owner)
  const id = crypto.randomUUID()
  const item = { id, created: Date.now(), score, generatedBy: other, owner: other, revision: 'untrusted' }
  const files = () => [...s3.objects.keys()].filter((k) => k.includes('/exports/'))
  await library.save(item)
  const first = await library.get(id)
  assert.equal(first.generatedBy, owner)
  assert.notEqual(first.revision, item.revision)
  assert.equal(await collection(other).get(id), undefined)
  assert.equal(files().length, 3)
  for (const path of files()) {
    assert.ok(path.includes('/app/users/' + owner + '/exports/' + id + '/' + first.revision + '/score.'))
    const file = s3.objects.get(path)
    assert.equal(file.generatedBy, owner)
    assert.equal(file.revision, first.revision)
    assert.equal(file.scoreId, id)
    if (path.endsWith('.pdf')) {
      assert.equal(file.type, 'application/pdf')
      assert.equal(file.body.subarray(0, 4).toString(), '%PDF')
      assert.ok(file.body.includes('%%EOF'))
    } else {
      const expected = await scoreFile(score, path.split('.').at(-1))
      assert.equal(file.type, expected.type)
      assert.deepEqual(file.body, Buffer.from(await expected.arrayBuffer()))
    }
  }
  const copy = { ...item, score: { ...editorCopy(score), title: 'Edited' } }
  const before = [...s3.objects.keys()].sort()
  blocked = 'PUT'
  await assert.rejects(library.save(copy))
  assert.deepEqual([...s3.objects.keys()].sort(), before)
  assert.equal((await library.get(id)).revision, first.revision)
  blocked = ''
  await library.save(copy)
  const saved = await library.get(id)
  assert.notEqual(saved.revision, first.revision)
  assert.deepEqual(saved.score.notes, copy.score.notes)
  assert.equal(files().length, 3)
  assert.ok(files().every((path) => path.includes(saved.revision)))
  blocked = 'DELETE'
  await assert.rejects(library.remove(id))
  assert.equal(await library.get(id), undefined)
  blocked = ''
  await library.remove(id)
  assert.equal(s3.objects.size, 0)
  assert.deepEqual([...s3.rows.keys()], ['library#' + owner + '|!'])
})
