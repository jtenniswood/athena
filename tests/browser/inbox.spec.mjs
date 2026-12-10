import { test, expect } from '@playwright/test'
import { createBuiltApplication } from './built-application.mjs'

test.use({ serviceWorkers: 'block' })

for (const width of [1440, 390]) {
  test.describe(`${width}px`, () => {
    const mobile = width === 390
    test.use({ viewport: { width, height: 900 }, hasTouch: mobile })

    test('sidebar opens Inbox and Scheduled jobs over the same draft', async ({ page }) => {
      const app = await createBuiltApplication()
      try {
        let inboxEmpty = false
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
                unread_count: inboxEmpty ? 0 : 1,
                items: inboxEmpty ? [] : [{
                  session_id: 'scheduled-inbox-fixture', job_id: 'job-fixture', job_name: 'Morning digest',
                  delivered_at: Math.floor(Date.now() / 1000), preview: 'Scheduled fixture result',
                  unread: true, running: false
                }]
              }
            }))
          })
        })
        const jobFixture = {
          id: 'job-fixture', name: 'Morning digest', prompt: 'Prepare the morning digest',
          enabled: true, state: 'scheduled',
          schedule_display: 'Every day at 09:00', next_run_at: '2099-01-01T09:00:00Z'
        }
        await page.route(/\/api\/cron\/jobs(?:\?|$)/, route => route.fulfill({ json: [jobFixture] }))
        await page.route(/\/api\/cron\/jobs\/job-fixture(?:\?|$)/, route => {
          if (route.request().method() === 'PUT') jobFixture.name = route.request().postDataJSON().updates.name
          return route.fulfill({ json: jobFixture })
        })

        await page.goto(app.origin + '/#/preview-week')
        const sidebar = page.locator('#browser-navigation')
        if (mobile) await sidebar.getByRole('button', { name: 'Plan a calmer working week', exact: true }).click()
        const editor = page.locator('[data-slot="composer-rich-input"]:visible').first()
        const draft = 'Keep this draft while reviewing scheduled work'
        await editor.fill(draft)
        if (mobile) await page.evaluate(() => window.hermesDesktop.zoom.setPercent(150))

        const shortcuts = page.getByRole('navigation', { name: mobile ? 'App shortcuts' : 'App navigation', exact: true })
        const showShortcuts = async () => {
          if (mobile) await page.getByRole('button', { name: 'Back to chat history', exact: true }).click()
        }
        await showShortcuts()
        const inbox = shortcuts.getByRole('button', { name: 'Inbox', exact: true })
        await expect(page.getByRole('button', { name: 'Inbox', exact: true })).toHaveCount(1)
        if (mobile) {
          const settings = shortcuts.getByRole('button', { name: 'Settings', exact: true })
          await expect.poll(async () => {
            const bounds = await settings.boundingBox()
            return bounds && bounds.x + bounds.width
          }).toBeLessThanOrEqual(width)
        }
        await expect(inbox.getByRole('status')).toHaveText('1')
        await inbox.click()
        await expect(page).toHaveURL(/#\/inbox$/)
        await expect(page.getByText('Morning digest', { exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Close Inbox' }).click()
        await expect(page).toHaveURL(/#\/preview-week$/)
        await expect(editor).toHaveText(draft)

        await showShortcuts()
        const scheduledJobs = shortcuts.getByRole('button', { name: 'Scheduled jobs', exact: true })
        await expect(page.getByRole('button', { name: 'Scheduled jobs', exact: true })).toHaveCount(1)
        await scheduledJobs.click()
        await expect(page).toHaveURL(/#\/cron$/)
        await expect(page.getByRole('heading', { name: 'Scheduled jobs', exact: true })).toBeVisible()
        await expect(page.getByText('Morning digest', { exact: true }).first()).toBeVisible()
        await page.getByRole('button', { name: 'Close cron', exact: true }).click()
        await expect(page).toHaveURL(/#\/preview-week$/)
        await expect(editor).toHaveText(draft)

        await showShortcuts()
        await scheduledJobs.click()
        await expect(page.getByRole('heading', { name: 'Scheduled jobs', exact: true })).toBeVisible()
        await page.evaluate(() => { window.location.hash = '/inbox' })
        await expect(page.getByText('Morning digest', { exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Close Inbox' }).click()
        await expect(page).toHaveURL(/#\/preview-week$/)
        await expect(editor).toBeEditable()

        inboxEmpty = true
        await showShortcuts()
        await inbox.click()
        const inboxPanel = page.locator('[data-overlay-surface]').filter({
          has: page.getByRole('button', { name: 'Close Inbox', exact: true })
        })
        await inboxPanel.getByRole('button', { name: 'Scheduled jobs', exact: true }).click()
        await expect(page).toHaveURL(/#\/cron$/)
        const job = page.locator('[data-panel-row="job-fixture"]')
        await job.getByRole('button', { name: 'Manage', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Edit cron', exact: true }).click()
        const editJob = page.getByRole('dialog', { name: 'Edit cron job', exact: true })
        const name = editJob.getByRole('textbox', { name: /^Name\b/ })
        await expect(name).toHaveValue('Morning digest')
        await name.fill('Updated morning digest')
        await editJob.getByRole('button', { name: 'Save changes', exact: true }).click()
        await expect(editJob).toBeHidden()
        await expect(job.getByRole('button', { name: 'Updated morning digest', exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Close cron', exact: true }).click()
        await expect(page).toHaveURL(/#\/preview-week$/)
        await expect(editor).toHaveText(draft)
      } finally {
        await app.close()
      }
    })
  })
}
