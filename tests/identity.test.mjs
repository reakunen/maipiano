import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fixture } from './s3-fixture.mjs'
import { register, identity, identityId, manage } from '../lib/identity.ts'

test('Firebase UID keeps its original library across sign-in methods and revokes old devices', async (t) => {
  const mock = await fixture()
  t.after(() => mock.close())
  const first = identityId('demo', 'one')
  const second = identityId('demo', 'two')
  const expiration = Date.now() + 60000
  const google = await register(first, 'g1', expiration)
  const email = await register(first, undefined, expiration)
  assert.equal(google.owner, createHash('sha256').update('google:g1').digest('hex'))
  assert.equal(email.owner, google.owner)
  assert.equal((await register(second, undefined, expiration)).owner, second)
  assert.equal((await register(second, 'g2', expiration)).owner, second)
  assert.equal(await identity(second, google.device), null)
  assert.equal(await manage(second, google.device, 'all'), false)
  await manage(first, email.device, 'name', 'Test pianist')
  assert.equal((await identity(first, google.device)).name, 'Test pianist')
  await manage(first, google.device, 'logout')
  assert.equal(await identity(first, google.device), null)
  assert.ok(await identity(first, email.device))
  await manage(first, email.device, 'all')
  assert.equal(await identity(first, email.device), null)
  const expired = await register(first, undefined, Date.now() - 1)
  assert.equal(await identity(first, expired.device), null)
})
