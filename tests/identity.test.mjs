import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fixture } from './s3-fixture.mjs'
import { register, identity, identityId, manage } from '../lib/identity.ts'
import { avatarIds } from '../lib/avatars.ts'
import { update, accountKey } from '../lib/records.ts'

test('Firebase UID keeps its original library across sign-in methods and revokes old devices', async (t) => {
  const mock = await fixture()
  t.after(() => mock.close())
  const first = identityId('demo', 'one')
  const second = identityId('demo', 'two')
  const expiration = Date.now() + 60000
  const google = await register(first, 'g1', expiration)
  const initial = (await identity(first, google.device)).avatar
  assert.ok(avatarIds.includes(initial))
  const email = await register(first, undefined, expiration)
  assert.equal((await identity(first, email.device)).avatar, initial)
  assert.equal(google.owner, createHash('sha256').update('google:g1').digest('hex'))
  assert.equal(email.owner, google.owner)
  assert.equal((await register(second, undefined, expiration)).owner, second)
  assert.equal((await register(second, 'g2', expiration)).owner, second)
  assert.equal(await identity(second, google.device), null)
  assert.equal(await manage(second, google.device, 'all'), false)
  const avatar = avatarIds.find((id) => id !== initial)
  await manage(first, google.device, { avatar })
  await manage(first, email.device, { name: 'Test pianist' })
  assert.equal((await identity(first, email.device)).avatar, avatar)
  assert.equal((await identity(first, google.device)).name, 'Test pianist')
  await manage(first, google.device, 'logout')
  assert.equal(await manage(first, google.device, { avatar: initial }), false)
  assert.equal(await identity(first, google.device), null)
  assert.ok(await identity(first, email.device))
  await manage(first, email.device, 'all')
  assert.equal(await identity(first, email.device), null)
  const expired = await register(first, undefined, Date.now() - 1)
  assert.equal(await identity(first, expired.device), null)
  const legacy = identityId('demo', 'legacy')
  await update(
    accountKey('identity', legacy),
    () => ({
      name: 'Legacy pianist',
      owner: legacy,
      devices: [{ id: 'existing', until: expiration }],
    }),
    () => {},
  )
  const fallback = (await identity(legacy, 'existing')).avatar
  assert.equal(fallback, 'sheet-music', 'legacy accounts keep the original nine-cat assignment')
  const returning = await register(legacy, undefined, expiration)
  assert.equal((await identity(legacy, returning.device)).avatar, fallback)

  const retired = identityId('demo', 'retired')
  await update(
    accountKey('identity', retired),
    () => ({
      name: 'Returning pianist',
      owner: retired,
      avatar: 'trumpet',
      devices: [{ id: 'existing', until: expiration }],
    }),
    () => {},
  )
  const replacement = (await identity(retired, 'existing')).avatar
  assert.ok(avatarIds.includes(replacement))
  assert.ok(!avatarIds.includes('trumpet'))
  const renewed = await register(retired, undefined, expiration)
  assert.equal((await identity(retired, renewed.device)).avatar, replacement)
})
