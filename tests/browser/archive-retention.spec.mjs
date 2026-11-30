import { test, expect } from '@playwright/test'
import { createBuiltApplication } from './built-application.mjs'

const dayMs = 86_400_000
let app

test.beforeEach(async () => { app = await createBuiltApplication() })
test.afterEach(async () => { await app?.close() })

for (const width of [1440, 390]) {
  test.extend({ hasTouch: width === 390 })(`archived sidebar trash requires confirmation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    app.gateway.sessions.get('preview-idea').archived = true
    await page.goto(`${app.origin}/#/preview-week`)
    await expect(page.locator('.athena-connecting-overlay')).toHaveCount(0)
    await page.getByRole('button', { name: 'Filters', exact: true }).first().click()
    await page.getByRole('menuitemcheckbox', { name: 'Show archived', exact: true }).click()
    if (width === 390) await page.mouse.click(width - 8, 8)
    else await page.keyboard.press('Escape')

    const row = page.locator('[data-web-session-id="preview-idea"]').first()
    const remove = row.getByRole('button', { name: 'Delete permanently', exact: true })
    await expect(remove).toBeVisible()
    await expect(remove.locator('.codicon-trash')).toBeVisible()
    await remove.click()
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Cancel', exact: true }) })
    await expect(dialog).toContainText('Explore a product idea')
    expect(app.gateway.sessions.has('preview-idea')).toBe(true)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(app.gateway.sessions.has('preview-idea')).toBe(true)

    await remove.click()
    await dialog.getByRole('button', { name: 'Delete permanently', exact: true }).click()
    await expect(row).toHaveCount(0)
    await expect.poll(() => app.gateway.sessions.has('preview-idea')).toBe(false)
    if (width === 1440) await expect(page).toHaveURL(/#\/preview-week$/)
  })
}

test('archive retention waits from observation and fences deletion against restores', async ({ page }) => {
  const start = Date.now()
  await page.clock.setFixedTime(start)
  const archive = app.gateway.sessions.get('preview-idea')
  archive.archived = true
  const restored = { ...archive, id: 'preview-restored', profile: 'research', title: 'Archived again recently' }
  const concurrent = { ...archive, id: 'preview-concurrent', title: 'Restored during cleanup' }
  app.gateway.sessions.set(restored.id, restored)
  app.gateway.sessions.set(concurrent.id, concurrent)
  const revisions = new Map([[archive.id, 1], [restored.id, 1], [concurrent.id, 1]])
  const attempts = []
  await page.route(/\/api\/sessions\/preview-[^/?]+\/mutation-snapshot\?/, async route => {
    const id = new URL(route.request().url()).pathname.split('/')[3]
    const revision = revisions.get(id)
    if (!revision) return route.continue()
    await route.fulfill({ json: { session_id: id, exists: app.gateway.sessions.has(id), runtime_revision: revision, runtime_generation: 3 } })
  })
  await page.route(/\/api\/sessions\/preview-[^/?]+\?/, async route => {
    if (route.request().method() !== 'DELETE') return route.continue()
    const url = new URL(route.request().url())
    const id = url.pathname.split('/').at(-1)
    attempts.push(id)
    const session = app.gateway.sessions.get(id)
    expect(url.searchParams.get('profile')).toBe(session.profile)
    expect(url.searchParams.get('expected_generation')).toBe('3')
    expect(url.searchParams.get('expected_revision')).toBe(String(revisions.get(id)))
    expect(url.searchParams.get('request_id')).toMatch(/^[a-f0-9-]{36}$/)
    if (id === concurrent.id) {
      concurrent.archived = false
      revisions.set(id, 2)
      return route.fulfill({ status: 409, json: { detail: 'revision_conflict' } })
    }
    await route.continue()
  })

  await page.goto(`${app.origin}/#/settings?tab=sessions`)
  const retention = page.getByRole('combobox', { name: 'Auto-delete archived chats' })
  await expect(retention).toHaveValue('0')
  await expect(retention.locator('option')).toHaveText(['Off', '30 days', '14 days', '7 days', '3 days'])
  await expect(retention).toBeEnabled()
  expect(attempts).toEqual([])
  await retention.selectOption('3')

  const observations = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith('athena.archive-observations.'))
    return key ? Object.values(JSON.parse(localStorage.getItem(key))) : []
  })
  await expect.poll(observations).toHaveLength(3)
  expect(attempts).toEqual([])

  // The list still says archived after a restore and re-archive in another client.
  // Only the revision reveals that this chat needs a fresh retention period.
  revisions.set(restored.id, 3)
  await page.clock.setFixedTime(start + 4 * dayMs)
  await page.reload()
  await expect(retention).toHaveValue('3')
  await expect.poll(() => attempts.slice().sort()).toEqual([concurrent.id, archive.id].sort())
  await expect.poll(() => app.gateway.sessions.has(archive.id)).toBe(false)
  expect(app.gateway.sessions.has(restored.id)).toBe(true)
  expect(app.gateway.sessions.has(concurrent.id)).toBe(true)
  await expect.poll(async () => (await observations()).some(entry => entry.revision === 3 && entry.since >= start + 4 * dayMs)).toBe(true)
  await expect(page.getByRole('cell', { name: archive.title, exact: true })).toHaveCount(0)
  await retention.selectOption('0')
  await expect.poll(observations).toEqual([])
})
