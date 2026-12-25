import { test } from 'node:test'
import assert from 'node:assert/strict'
import { siteOrigin } from '../lib/site-origin.ts'
import { firebaseConfig } from '../lib/firebase-config.ts'
import { localReviewEnabled } from '../lib/queue.ts'

test('a local development origin cannot send hosted sign-in or checkout to localhost', () => {
  Object.assign(process.env, {
    FIREBASE_PROJECT_ID: 'demo-maipiano',
    FIREBASE_APP_ID: 'fixture',
    FIREBASE_WEB_API_KEY: 'fixture',
    FIREBASE_AUTH_EMULATOR_HOST: '',
    STORE_ORIGIN: 'http://localhost:3000/',
    OPENAI_API_KEY: 'fixture',
    REVIEW_QUEUE_URL: '',
    VERCEL_ENV: 'production',
  })
  assert.equal(siteOrigin(), 'https://www.maipiano.com')
  assert.equal(firebaseConfig().signInOrigin, siteOrigin())
  assert.equal(localReviewEnabled(), false)
  process.env.VERCEL_ENV = 'preview'
  assert.equal(siteOrigin(), null)
  assert.equal(localReviewEnabled(), false)
  process.env.VERCEL_ENV = 'development'
  assert.equal(siteOrigin(), 'http://localhost:3000')
  assert.equal(localReviewEnabled(), true)
  process.env.VERCEL_ENV = 'production'
  process.env.STORE_ORIGIN = 'https://example.test/'
  assert.equal(siteOrigin(), 'https://example.test')
  process.env.STORE_ORIGIN = 'http://localhost.invalid'
  assert.equal(siteOrigin(), null)
})
