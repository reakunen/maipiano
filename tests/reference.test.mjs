import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acceptedReference, referenceURL, savedReference } from '../lib/reference.ts'

test('bookmarks keep Spotify links and drop retired or invalid references', () => {
  assert.equal(referenceURL('https://open.spotify.com/track/abc'), 'https://open.spotify.com/track/abc')
  assert.equal(referenceURL('https://spotify.link/abc'), 'https://spotify.link/abc')
  assert.equal(referenceURL('https://www.youtube.com/watch?v=mzB1VGEGcSU'), '')
  assert.equal(referenceURL('https://youtu.be/Test_ID-123'), '')
  assert.equal(savedReference('https://www.youtube.com/watch?v=mzB1VGEGcSU'), undefined)
  assert.deepEqual(acceptedReference('https://youtu.be/Test_ID-123'), { ok: true, reference: undefined })
  assert.deepEqual(acceptedReference('https://example.com/watch?v=test'), { ok: false })
})
