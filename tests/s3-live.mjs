// Opt-in only. Uses a fresh, random account namespace and removes the test objects.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { roundtrip } from './s3-roundtrip.mjs'
assert.equal(process.env.MAIPIANO_AWS_PROFILE, 'maipiano')
assert.ok(
  !process.env.AWS_ENDPOINT_URL_S3 && !process.env.AWS_ENDPOINT_URL && process.env.NODE_ENV !== 'production',
)
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  const path = process.env.STORE_ORIGIN + '/s3-test'
  await page.route(path, (r) => r.fulfill({ contentType: 'text/html', body: 'S3 test' }))
  await page.goto(path)
  await roundtrip(async (url, data) => {
    const address = new URL(url)
    assert.equal((await fetch(address.origin + address.pathname)).status, 403)
    const statuses = await page.evaluate(
      async ({ url, bytes }) => {
        const send = async (body) =>
          (
            await fetch(url, {
              method: 'PUT',
              body,
              headers: { 'content-type': 'audio/mpeg', 'if-none-match': '*' },
              referrerPolicy: 'no-referrer',
            })
          ).status
        const body = new Uint8Array(bytes)
        return [await send(body.slice(1)), await send(body), await send(body)]
      },
      { url, bytes: [...data] },
    )
    assert.equal(statuses.shift(), 403)
    return statuses
  })
  console.log(
    'S3 private browser upload, size binding, overwrite protection, signed retrieval, concurrent updates, isolation and removal passed',
  )
} finally {
  await browser.close()
}
