import assert from 'node:assert/strict'
import test from 'node:test'
import { catalog } from '../lib/catalog.ts'
import { searchCatalog } from '../lib/catalog-search.ts'

const results = (query) => searchCatalog(catalog, query).map((piece) => piece.id)

test('catalog tolerates spelling mistakes in titles and composers', () => {
  for (const query of ['claire de lune', 'Clair de Luen', 'Debusy lune', 'Debusys cliar', 'clir lune'])
    assert.deepEqual(results(query), ['clair-de-lune'], query)
  assert.deepEqual(results('bethoven elize'), ['fur-elise'])
  assert.deepEqual(results('gimnopedye'), ['gymnopedie'])
  assert.deepEqual(results('ChpoIn'), ['prelude-in-e-minor', 'waltz-in-b-minor'])
})

test('catalog keeps accent, punctuation, word order and partial matching', () => {
  assert.deepEqual(results('ELISE, fur beeth'), ['fur-elise'])
  assert.deepEqual(results('gymnopédie no. 1'), ['gymnopedie'])
  assert.deepEqual(results('FRÉDÉRIC chop'), ['prelude-in-e-minor', 'waltz-in-b-minor'])
})

test('every search word must match and short terms and numbers stay literal', () => {
  for (const query of ['---', 'clair zz lune', 'Gymnopédie No. 2', 'claire mozart', 'bach minor', 'xyz'])
    assert.deepEqual(results(query), [], query)
})

test('exact matches outrank spelling corrections without reordering the input', () => {
  const near = { ...catalog[0], title: 'Clair de Lune' }
  const exact = { ...catalog[0], title: 'Claire de Lune' }
  const pieces = [near, exact]
  assert.deepEqual(searchCatalog(pieces, 'claire de lune'), [exact, near])
  assert.deepEqual(pieces, [near, exact])
})
