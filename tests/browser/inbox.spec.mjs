import { test, expect } from '@playwright/test'
import { createBuiltApplication } from './built-application.mjs'

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })

test('scheduled Inbox opens over a draft and returns to the same conversation', async ({ page }) => {
  const app = await createBuiltApplication()
  try {
    await page.routeWebSocket(/\/api\/ws/, socket => {
      const server = socket.connectToServer()
      socket.onMessage(message => {
        const frame = JSON.parse(String(message))
        if (frame.method !== 'inbox.list') {
          server.send(message)
          return
        }
        socket.send(JSON.stringify({
          jsonrpc: '2.0', id: frame.id, result: {
            unread_count: 1,
            items: [{
              session_id: 'scheduled-inbox-fixture', job_id: 'job-fixture', job_name: 'Morning digest',
              delivered_at: Math.floor(Date.now() / 1000), preview: 'Scheduled fixture result',
              unread: true, running: false
            }]
          }
        }))
      })
    })
    await page.goto(app.origin + '/#/preview-week')
    const editor = page.locator('[data-slot="composer-rich-input"]:visible').first()
    await editor.fill('Keep this draft while reading Inbox')

    await page.locator('button').filter({ has: page.locator('[data-tour="sidebar-nav-inbox"]') }).click()
    await expect(page).toHaveURL(/#\/inbox$/)
    await expect(page.getByText('Morning digest', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Close Inbox' }).click()

    await expect(page).toHaveURL(/#\/preview-week$/)
    await expect(editor).toHaveText('Keep this draft while reading Inbox')
  } finally {
    await app.close()
  }
})
