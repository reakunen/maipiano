import assert from 'node:assert/strict'
import test from 'node:test'
import { sanitizePageview } from '../app/web-analytics.tsx'

test('analytics preserves public score paths and redacts private IDs, query strings and fragments', () => {
  const origin = 'https://www.maipiano.com'
  for (const [url, path] of [
    ['/scores/clair-de-lune', '/scores/clair-de-lune'],
    ['/scores/f160e49a-1228-4c1c-bf8b-e4db7e7d8103', '/scores/[id]'],
    ['/browse?text=example', '/browse'],
    ['/editor?score=private', '/editor'],
    [origin + '/library/private?resume=example#notes', '/library/[id]'],
    [origin + '/?login=1#fragment', '/'],
  ]) {
    assert.deepEqual(sanitizePageview({ type: 'pageview', url }), { type: 'pageview', url: origin + path })
  }
})
