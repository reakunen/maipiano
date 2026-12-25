import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { catalog } from '../lib/catalog.ts'
import { sheetPreview } from '../lib/library.ts'

test('every score card has notation and each recording has a playable asset and credit', () => {
  const credits = readFileSync('public/credits.txt', 'utf8')
  for (const piece of catalog) {
    const path = sheetPreview(piece)
    assert.equal(path, '/sheet-music/' + piece.id + '.webp')
    assert.equal(readFileSync('public' + path).toString('ascii', 8, 12), 'WEBP')
    if (!piece.recordingCredit) continue
    assert(credits.includes(piece.recordingCredit))
    const preview = readFileSync('public/previews/' + piece.id + '.mp3')
    assert(preview.byteLength > 500000)
    assert.equal(preview.toString('ascii', 0, 3), 'ID3')
  }
})
