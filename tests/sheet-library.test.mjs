import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './s3-fixture.mjs'
import {
  addSheet,
  findSheet,
  mySheets,
  publicSheets,
  removeSheet,
  setPublished,
} from '../lib/sheet-library.ts'

test('only the owner can publish, unpublish or remove a sheet and its files', async (t) => {
  const mock = await fixture()
  t.after(() => mock.close())
  const owner = '1'.repeat(64)
  const other = '2'.repeat(64)
  const sheet = await addSheet(
    owner,
    { title: 'Study', composer: '', published: false },
    Buffer.from('cover'),
    { pdf: Buffer.from('pdf'), pages: 1 },
  )
  assert.equal(mock.objects.size, 2)
  assert.deepEqual(await mySheets(owner), [sheet])
  assert.equal(await setPublished(other, sheet.id, true), undefined)
  assert.deepEqual(await publicSheets(), [])
  assert.equal(await findSheet(sheet.id, other), undefined)
  assert.equal(await findSheet(sheet.id), undefined)
  assert.deepEqual((await findSheet(sheet.id, owner)).sheet, sheet)
  const published = await setPublished(owner, sheet.id, true)
  assert.equal(await setPublished(other, sheet.id, false), undefined)
  assert.equal(await removeSheet(other, sheet.id), false)
  assert.deepEqual(await publicSheets(), [{ ...sheet, published: true }])
  assert.deepEqual((await findSheet(sheet.id)).sheet, published)
  await setPublished(owner, sheet.id, false)
  assert.equal(await findSheet(sheet.id, other), undefined)
  assert.deepEqual(await publicSheets(), [])
  assert.equal(mock.objects.size, 2)
  await setPublished(owner, sheet.id, true)
  assert.equal(await removeSheet(owner, sheet.id), true)
  assert.deepEqual(await publicSheets(), [])
  assert.deepEqual(await mySheets(owner), [])
  assert.equal(mock.objects.size, 0)
})
