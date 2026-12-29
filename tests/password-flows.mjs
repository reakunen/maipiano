import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { unsealData, sealData } from 'iron-session'
import { avatarIds } from '../lib/avatars.ts'

export async function passwordFlows(browser, origin, secret) {
  let email = 'piano-' + randomBytes(5).toString('hex') + '@example.test'
  const password = randomBytes(16).toString('hex') + 'Aa1!'
  const page = await browser.newPage({ viewport: { width: 390, height: 780 } })
  page.setDefaultTimeout(7000)
  const request = page.request
  const modal = page.locator('dialog')
  const action = (label) => modal.getByRole('button', { name: label, exact: true })
  const fill = (label, value) => modal.getByLabel(label, { exact: true }).fill(value)
  const store = async (p = page) => (await p.request.get(origin + '/api/store')).json()
  const menu = page.getByRole('button', { name: 'Toggle menu' })
  const account = async () => {
    await expect(page.locator('.tools .account-link')).toBeHidden()
    await menu.click()
    await expect(page.locator('nav .cat-avatar')).toBeVisible()
    await page.getByRole('button', { name: 'Your account' }).click()
  }
  const showSignIn = async () => {
    await menu.click()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  }
  const signIn = async (p = page, pass = password) => {
    const dlg = p.locator('dialog')
    if (!(await dlg.isVisible())) {
      if (p === page && (await menu.getAttribute('aria-expanded')) === 'false') await showSignIn()
      await p.getByRole('button', { name: 'Sign in', exact: true }).click()
    }
    await dlg.getByLabel('Email address').fill(email)
    await dlg.getByLabel('Password', { exact: true }).fill(pass)
    await dlg.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(p.locator('.identity')).toContainText(email)
  }
  const host = 'http://127.0.0.1:9099'
  const codes = async () =>
    (await (await request.get(host + '/emulator/v1/projects/demo-maipiano/oobCodes')).json()).oobCodes.filter(
      (c) => c.email === email,
    )
  async function redeem(operation, body) {
    const response = await request.post(
      host + '/identitytoolkit.googleapis.com/v1/accounts:' + operation + '?key=fixture-api-key',
      { data: body },
    )
    assert.equal(response.status(), 200, operation)
    return response.json()
  }
  try {
    await page.goto(origin, { waitUntil: 'networkidle' })
    await page.getByRole('link', { name: 'Clair de Lune', exact: true }).click()
    // A route change closes the mobile menu. Open it after the reader mounts.
    await expect(page.getByRole('heading', { name: 'Clair de Lune', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /Sign in to buy/ })).toHaveCount(0)
    await showSignIn()
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(modal.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
    const confirmation = modal.getByLabel('Confirm password', { exact: true })
    await expect(confirmation).toHaveCount(0)
    await action('Create account').click()
    await fill('Email address', email)
    await fill('Password', password)
    await expect(confirmation).toHaveAttribute('autocomplete', 'new-password')
    await expect(confirmation).toHaveAttribute('required', '')
    await confirmation.fill(password + 'x')
    await action('Create account').click()
    await expect(confirmation).toBeFocused()
    await expect(confirmation).toHaveAccessibleDescription(/Passwords don’t match/)
    assert.equal((await codes()).length, 0)
    await confirmation.fill(password)
    await expect(modal.getByRole('alert')).toHaveCount(0)
    await action('Create account').click()
    await expect(modal).toContainText('We sent a verification link')
    await expect(modal).toContainText('it might be in your spam folder')
    assert.equal((await store()).user, null)
    const pending = await redeem('signInWithPassword', { email, password, returnSecureToken: true })
    assert.equal(
      (
        await request.post(origin + '/auth/login', {
          headers: { origin },
          data: { idToken: pending.idToken, refreshToken: pending.refreshToken },
        })
      ).status(),
      401,
    )
    const verification = (await codes()).find((c) => c.requestType === 'VERIFY_EMAIL')
    assert.ok(verification)
    await redeem('update', { oobCode: verification.oobCode })
    await action('I’ve verified my email').click()
    await expect(page).toHaveURL(origin + '/library')
    await page.goto(origin + '/scores/fur-elise')
    await expect(page.getByRole('link', { name: 'Download free A4 PDF' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Buy digital files/ })).toHaveCount(0)
    const member = (await store()).user
    assert.equal(member.email, email)
    assert.equal(member.password, true)
    assert.equal(member.google, false)
    assert.ok(avatarIds.includes(member.avatar))
    await page.setViewportSize({ width: 1024, height: 1366 })
    await expect(page.locator('.tools .account-link')).toBeHidden()
    await menu.click()
    await expect(page.locator('nav .cat-avatar')).toBeVisible()
    await menu.click()
    await page.setViewportSize({ width: 390, height: 780 })
    await account()
    const appearance = modal.getByRole('group', { name: 'Appearance' })
    const radio = (name) => appearance.getByRole('radio', { name })
    await expect(radio('System')).toBeChecked()
    await radio('Light').check()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await radio('Light').press('ArrowRight')
    await expect(radio('Dark')).toBeChecked()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('footer select[aria-label="Theme"]')).toHaveValue('dark')
    await radio('System').check()
    await expect(page.locator('html')).not.toHaveAttribute('data-theme')
    const avatar = member.avatar === 'triangle' ? 'accordion' : 'triangle'
    const headerAvatar = '.tools .account-link .cat-avatar'
    await expect(page.locator(headerAvatar)).toHaveAttribute('data-avatar', member.avatar)
    await action('Change avatar').click()
    await expect(modal.getByRole('radio')).toHaveCount(avatarIds.length)
    await expect(modal.locator('input:checked')).toHaveValue(member.avatar)
    await expect
      .poll(() =>
        modal
          .locator('.cat-avatar img')
          .evaluateAll((images) => images.every((image) => image.complete && image.naturalWidth > 0)),
      )
      .toBe(true)
    await modal.locator('input[value="' + avatar + '"]').check()
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/avatar-picker.png' })
    await action('Back to account').click()
    assert.equal((await store()).user.avatar, member.avatar)
    await action('Change avatar').click()
    await modal.locator('input[value="' + avatar + '"]').check()
    await action('Save avatar').click()
    await expect(modal).toContainText('Avatar updated.')
    await expect(page.locator(headerAvatar)).toHaveAttribute('data-avatar', avatar)
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/avatar-account.png' })
    const update = (data) => request.post(origin + '/auth/profile', { headers: { origin }, data })
    assert.equal((await update({ owner: member.id, avatar: 'unknown' })).status(), 400)
    assert.equal((await update({ owner: member.id, avatar: 'trumpet' })).status(), 400)
    assert.equal((await update({ owner: 'other', avatar: member.avatar })).status(), 401)
    await action('Edit display name').click()
    await fill('Display name', 'Test pianist')
    await action('Save changes').click()
    await expect(modal).toContainText('Display name updated')
    assert.equal((await store()).user.name, 'Test pianist')
    await page.goto(origin + '/library', { waitUntil: 'networkidle' })
    const cookie = (await page.context().cookies()).find((c) => c.name === 'maipiano_session')
    assert.equal(cookie.httpOnly, true)
    const saved = await unsealData(cookie.value, { password: secret })
    saved.login.tokens.expires = 1
    await page.context().addCookies([{ ...cookie, value: await sealData(saved, { password: secret }) }])
    // The first HTML response must contain the avatar even before the API renews the token.
    for (const path of ['/', '/browse', '/favorites', '/library']) {
      const response = await request.get(origin + path)
      assert.equal(response.status(), 200)
      assert.match(response.headers()['cache-control'], /private/)
      assert.equal(response.headers()['set-cookie'], undefined)
      const html = await response.text()
      const header = html.match(/<header>.*?<\/header>/s)?.[0]
      assert.ok(header?.includes('data-avatar="' + avatar + '"'), path)
      assert.ok(
        !html.includes('>Sign in<') &&
          !html.includes('Sign in to My Library') &&
          !html.includes('Sign in to Favorites'),
      )
      for (const value of [
        email,
        saved.login.tokens.idToken,
        saved.login.tokens.refreshToken,
        saved.login.device,
      ])
        assert.ok(!html.includes(value), 'No private profile or session data in initial HTML')
    }
    const paused = Promise.withResolvers()
    await page.route('**/api/store', async (route) => {
      await paused.promise
      await route.continue()
    })
    try {
      const started = page.waitForRequest('**/api/store')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await started
      await expect(page.locator(headerAvatar)).toHaveAttribute('data-avatar', avatar)
      await expect(page.locator('header')).not.toContainText('Sign in')
      await expect(page.locator('main')).not.toContainText('Sign in')
      paused.resolve()
      await expect(page.locator('.identity')).toContainText(email)
      await expect(page.locator(headerAvatar)).toHaveAttribute('data-avatar', avatar)
    } finally {
      paused.resolve()
      await page.unroute('**/api/store')
    }
    await page.route('**/api/store', (route) => route.fulfill({ status: 503 }))
    await page.reload()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(page.locator(headerAvatar)).toHaveAttribute('data-avatar', avatar)
    await expect(page.locator('.identity')).toHaveCount(0)
    await page.unroute('**/api/store')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.locator('.identity')).toContainText(email)
    await account()
    console.log('Server-rendered avatar, private HTML and delayed account hydration passed')
    assert.equal((await store()).user?.id, member.id, 'renewing an expired ID token')
    console.log('Email signup, verification, free PDF access, profile editing and renewal passed')
    const other = await browser.newPage()
    await other.goto(origin, { waitUntil: 'networkidle' })
    await signIn(other)
    assert.equal((await store(other)).user.id, member.id)
    await expect(other.locator(headerAvatar)).toHaveAttribute('data-avatar', avatar)
    await expect(other.locator(headerAvatar)).toBeVisible()
    if (process.env.TEST_SCREENSHOTS) {
      await other.emulateMedia({ colorScheme: 'dark' })
      await other.locator('.tools .account-link').click()
      await other.getByRole('button', { name: 'Change avatar' }).click()
      await other
        .locator('.avatar-grid img')
        .first()
        .evaluate((img) => img.decode())
      await other.locator('dialog').screenshot({ path: process.env.TEST_SCREENSHOTS + '/avatar-desktop.png' })
    }
    await expect(action('Import items from this device')).toHaveCount(0)
    await expect(action('Sign out everywhere')).toHaveCount(0)
    await action('Sign out').click()
    await showSignIn()
    assert.equal((await store(other)).user.id, member.id)
    await signIn()
    await account()
    await action('Change password').click()
    await fill('Current password', password)
    await fill('New password', password + 'B')
    await action('Update password').click()
    await expect(action('Forgot password?')).toBeVisible()
    assert.equal((await store(other)).user, null)
    const revoked = await (await other.request.get(origin + '/library')).text()
    assert.ok(revoked.includes('aria-label="Sign in"') && !revoked.includes('data-avatar='))
    await other.close()
    await signIn(page, password + 'B')
    const beforeReset = await page.context().cookies()
    const recovery = await browser.newPage()
    await recovery.goto(origin, { waitUntil: 'networkidle' })
    await recovery.getByRole('button', { name: 'Sign in', exact: true }).click()
    await recovery.getByRole('button', { name: 'Forgot password?' }).click()
    await recovery.getByLabel('Email address').fill(email)
    await recovery.getByRole('button', { name: 'Send reset link' }).click()
    await expect(recovery.locator('dialog')).toContainText('Check your inbox')
    const reset = (await codes()).find((c) => c.requestType === 'PASSWORD_RESET')
    assert.ok(reset)
    await redeem('resetPassword', { oobCode: reset.oobCode, newPassword: password + 'C' })
    await recovery.close()
    assert.equal((await store()).user, null, 'reset should revoke prior session')
    await page.goto(origin, { waitUntil: 'networkidle' })
    await signIn(page, password + 'C')
    assert.equal((await store()).user.id, member.id)
    assert.equal((await store()).user.name, 'Test pianist')
    assert.equal((await store()).user.avatar, avatar)
    await account()
    await action('Sign out').click()
    await showSignIn()
    await page.context().addCookies(beforeReset)
    assert.equal((await store()).user, null)
    await signIn(page, password + 'C')
    await account()
    await action('Change email').click()
    await fill('Current password', password + 'C')
    const nextEmail = 'new-' + email
    await fill('New email address', nextEmail)
    await action('Send confirmation').click()
    await expect(modal).toContainText('Check ' + nextEmail)
    assert.equal((await store()).user.email, email)
    const change = (await codes()).find((c) => c.requestType === 'VERIFY_AND_CHANGE_EMAIL')
    assert.ok(change)
    await redeem('update', { oobCode: change.oobCode })
    email = nextEmail
    await action('Sign out').click()
    await showSignIn()
    await signIn(page, password + 'C')
    assert.equal((await store()).user.id, member.id)
    assert.equal((await store()).user.name, 'Test pianist')
    console.log(
      'Single-device logout, password change, recovery, verified email change and stable ownership passed',
    )
  } catch (error) {
    console.log(
      'Account dialog',
      (await modal.innerText({ timeout: 1000 }).catch(() => '')).replaceAll(email, '[email]').slice(0, 350),
    )
    throw error
  } finally {
    await page.close()
  }
}
