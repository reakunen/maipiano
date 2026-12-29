import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { musicXML } from '../lib/musicxml.ts'

export async function sheetUploads(page, origin, browser, user) {
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const upload = page.locator('#sheet-upload input[type=file]')
  const open = async (file) => {
    await button('Upload sheet music').click()
    await upload.setInputFiles(file)
    await expect(page.getByLabel('Score title')).toBeVisible({ timeout: 15000 })
  }
  const remove = async () => {
    await button('Delete upload').click()
    await button('Delete').click()
    await expect(page).toHaveURL(origin + '/library')
  }
  try {
    await page.goto(origin + '/library')
    await open('private/scores/fur-elise.pdf')
    await page.getByLabel('Score title').fill('Test Sonata')
    await page.getByLabel('Composer / Artist').fill('Test musician')
    await page.getByLabel('Playing level').selectOption('Intermediate')
    await page.screenshot({ path: 'test-results/workbench/upload-sheet.png' })
    await button('Save to My Library').click()
    await expect(page).toHaveURL(/\/scores\/[a-f0-9-]{36}$/)
    const url = page.url()
    const id = url.split('/').pop()
    const api = origin + '/api/sheets?id=' + id
    await expect(page.locator('main canvas')).toHaveCount(3)
    const scan = await page.locator('main canvas').first().screenshot()
    await expect(button('Piano roll')).toHaveCount(0)
    for (const suffix of ['', '&asset=cover', '&asset=pdf'])
      assert.equal((await fetch(api + suffix)).status, 404)
    const post = await page.request.post(origin + '/api/sheets', {
      headers: { origin, 'x-piano-user': user.id },
      data: { action: 'visibility', id, published: true, rights: false },
    })
    assert.equal(post.status(), 400)
    await button('Publish for free').click()
    await expect(button('Publish now')).toBeDisabled()
    await page.getByLabel(/right to share/).check()
    await button('Publish now').click()
    await expect(button('Copy public link')).toBeVisible()
    await page.screenshot({ path: 'test-results/workbench/sheet-public.png' })
    const data = await (await fetch(api)).json()
    assert.equal(data.mine, false)
    assert(!JSON.stringify(data).includes(user.id))
    await guest.goto(origin + '/browse?text=test+sonata')
    await guest.getByRole('link', { name: 'Test Sonata', exact: true }).click()
    await expect(guest.locator('main canvas')).toHaveCount(3)
    await expect(guest.getByText(/Buy digital|Sign in to buy|Delete upload/)).toHaveCount(0)
    await guest.screenshot({ path: 'test-results/workbench/sheet-guest.png', fullPage: true })
    const [download] = await Promise.all([
      guest.waitForEvent('download'),
      guest.getByRole('link', { name: 'Download PDF' }).click(),
    ])
    assert.equal((await readFile(await download.path())).subarray(0, 4).toString(), '%PDF')
    await button('Unpublish').click()
    await button('Make private').click()
    await expect(button('Publish for free')).toBeVisible()
    assert.equal((await fetch(api + '&asset=pdf')).status, 404)
    await page.locator('aside').getByRole('link', { name: 'My Library' }).click()
    await page.getByRole('link', { name: 'Test Sonata' }).click()
    await remove()
    const desktop = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await open({ name: 'Scan.png', mimeType: 'image/png', buffer: scan })
    await expect(page.getByLabel('Score title')).toHaveValue('Scan')
    await expect(page.getByLabel(/Publish for free/)).not.toBeChecked()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await page.screenshot({ path: 'test-results/workbench/sheet-mobile.png', fullPage: true })
    await button('Save to My Library').click()
    await expect(page.locator('main canvas')).toHaveCount(1)
    await remove()
    await page.setViewportSize(desktop)
    const raw = JSON.parse(await readFile('private/scores/fur-elise.json', 'utf8'))
    const xml = musicXML({
      ...raw,
      pickup: true,
      title: 'My study',
      composer: 'Test musician',
      notes: raw.notes.slice(0, 42).map(([s, pitch, d, v, staff]) => ({
        start: s / 8,
        pitch,
        duration: d / 8,
        velocity: v / 127,
        staff,
      })),
    })
    await open({ name: 'study.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) })
    await expect(page.getByLabel('Score title')).toHaveValue('My study')
    await page.getByLabel(/Publish for free/).check()
    await page.getByLabel(/right to share/).check()
    await button('Save and publish').click()
    await expect(button('Copy public link')).toBeVisible()
    await guest.goto(page.url())
    await expect(guest.getByRole('button', { name: 'Piano roll' })).toBeVisible()
    await expect(guest.getByRole('button', { name: 'MusicXML', exact: true })).toBeVisible()
    await expect(guest.locator('main img').first()).toBeVisible()
    const [exported] = await Promise.all([
      guest.waitForEvent('download'),
      guest.getByRole('button', { name: 'MusicXML', exact: true }).click(),
    ])
    assert.match(await readFile(await exported.path(), 'utf8'), /<score-partwise/)
    await remove()
    assert.deepEqual(await (await fetch(origin + '/api/sheets')).json(), [])
    console.log('Private imports, publication, guest downloads, MusicXML, unpublishing and deletion passed')
  } finally {
    await guest.close()
  }
}
