import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { createBuiltApplication } from './built-application.mjs'

test.use({ serviceWorkers: 'block' })

test('plain chat defers the Shiki bundle and fenced code still gets highlighted', async ({ page }) => {
  const bundle = /\/shiki-(?!block-|plain-)[^/]+[.]js$/
  const html = readFileSync(new URL('../../apps/web-desktop/dist/index.html', import.meta.url), 'utf8')
  const preloads = [...html.matchAll(/rel="modulepreload"[^>]+href="([^"]+)"/g)]
  expect(preloads.some(([, url]) => bundle.test(url))).toBe(false)

  const app = await createBuiltApplication()
  try {
    const requests = []
    page.on('request', request => {
      if (bundle.test(new URL(request.url()).pathname)) requests.push(request)
    })
    await page.goto(app.origin + '/#/preview-week')
    await expect(page.getByText('A little more room to think', { exact: true })).toBeVisible()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(requests).toHaveLength(0)

    const reply = app.gateway.messages.get('preview-week').find(message => message.role === 'assistant')
    reply.content = '```javascript\nconst releaseFixture = 42;\n```'
    await page.reload()
    const code = page.locator('pre code').filter({ hasText: 'const releaseFixture = 42;' }).first()
    await expect(code).toBeVisible()
    await expect(code.locator('span[style*="color"]').first()).toBeVisible()
    expect(requests.length).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})
