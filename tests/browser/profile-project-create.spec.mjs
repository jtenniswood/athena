import { test, expect } from '@playwright/test'
import { createBuiltApplication } from './built-application.mjs'

test.use({ serviceWorkers: 'block' })
let app
test.beforeAll(async () => { app = await createBuiltApplication() })
test.afterAll(async () => { await app?.close() })

async function useCombinedProfiles(page) {
  await page.route('**/api/athena/preferences', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('hermes-web.browser.combined-profiles', 'true')
    localStorage.setItem('hermes-web.browser.hermes.desktop.sidebarAgentsGrouped.allProfiles', 'true')
  })
}

const folderEntry = (name, path, isDirectory = true) => ({ name, path, isDirectory })

for (const width of [1440, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 960 }, hasTouch: width === 390 })
    test('combined profiles create projects in the chosen profile without losing the draft', async ({ page }) => {
      const writes = [], errors = []
      let savedProject
      page.on('pageerror', error => errors.push(error.message))
      await useCombinedProfiles(page)
      await page.route('**/api/profiles/projects/tree?**', route => {
        const profile = new URL(route.request().url()).searchParams.get('profile')
        const visible = savedProject && (!profile || profile === 'research')
        return route.fulfill({ json: {
          projects: visible ? [{ id: savedProject.id, label: savedProject.name, path: savedProject.primary_path,
            repos: [], sessionCount: 0, sessionIds: [] }] : [],
          active_id: null,
          scoped_session_ids: []
        } })
      })
      await page.routeWebSocket(/\/api\/ws/, socket => {
        const server = socket.connectToServer()
        socket.onMessage(data => {
          const frame = JSON.parse(String(data))
          if (frame.method !== 'projects.create') return server.send(data)
          writes.push(frame.params)
          savedProject = { id: 'p_research', name: frame.params.name, primary_path: '/workspace/research', folders: [] }
          socket.send(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: { project: savedProject } }))
        })
        server.onMessage(data => socket.send(data))
      })
      await page.goto(app.origin + '/#/preview-week')
      if (width === 390) await page.locator('#browser-navigation').getByRole('button', { name: 'Plan a calmer working week', exact: true }).first().click()
      const editor = page.locator('[data-slot="composer-rich-input"]:visible').first()
      await expect(editor).toBeVisible({ timeout: 30000 })
      await editor.fill('Keep this draft while creating a project')
      if (width === 390) await page.getByRole('button', { name: 'Back to chat history', exact: true }).click()
      const section = page.locator('[data-browser-section-id="sessions"]')
      await expect(section.getByRole('button', { name: 'New project', exact: true })).toHaveCount(0)
      const groups = section.locator('[data-gateway-group]')
      await expect(groups).toHaveCount(3)
      for (const profile of ['default', 'research', 'writer']) {
        const group = groups.filter({ has: page.locator(`[data-browser-profile-picture="${profile}"]`) })
        await expect(group.getByRole('button', { name: /^New project in / })).toBeVisible()
        await expect(group.getByRole('button', { name: /^New session in / })).toHaveCount(0)
      }
      const research = groups.filter({ has: page.locator('[data-browser-profile-picture="research"]') })
      await research.getByRole('button', { name: 'New project in Research', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: /New project.*research/i })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      await research.getByRole('button', { name: 'New project in Research', exact: true }).click()
      await expect(dialog).toBeVisible()
      const defaultFolder = Promise.withResolvers()
      const visited = []
      await page.route('**/api/fs/default-cwd**', async route => {
        await defaultFolder.promise
        return route.fulfill({ json: { cwd: '/workspace', branch: 'main' } })
      })
      await page.route('**/api/fs/list?**', route => {
        const { searchParams } = new URL(route.request().url())
        const path = searchParams.get('path')
        visited.push([path, searchParams.get('profile')])
        return route.fulfill({ json: { entries: path === '/workspace'
          ? [folderEntry('Athena', '/workspace/Athena'), folderEntry('README.md', '/workspace/README.md', false)]
          : [folderEntry('docs', '/workspace/Athena/docs')] } })
      })
      const picker = page.getByRole('dialog', { name: 'Choose remote folder' })
      const selectFolder = picker.getByRole('button', { name: 'Select folder', exact: true })
      try {
        await dialog.getByRole('button', { name: 'Add folder', exact: true }).click()
        await expect(picker).toBeVisible()
        await expect(picker.getByRole('status')).toHaveText('Loading files')
        await expect(selectFolder).toBeDisabled()
        expect(visited).toEqual([])
      } finally {
        defaultFolder.resolve()
      }

      const athena = picker.getByRole('button', { name: 'Athena', exact: true })
      await expect(athena).toBeVisible()
      await expect(picker.getByText('README.md')).toHaveCount(0)
      await athena.click()
      await expect(picker.getByRole('button', { name: 'docs', exact: true })).toBeVisible()
      await picker.getByRole('button', { name: '..', exact: true }).click()
      await expect(athena).toBeVisible()
      expect(visited).toEqual([['/workspace', 'research'], ['/workspace/Athena', 'research']])
      await selectFolder.click()
      await dialog.getByRole('textbox').first().fill('Research project')
      await dialog.getByRole('button', { name: 'Create', exact: true }).click()
      await expect(dialog).toBeHidden()
      await expect(groups).toHaveCount(3)
      const project = research.locator('[data-sessions-project="p_research"]')
      await expect(project).toBeVisible()
      await expect(project).toContainText('Research project')
      await expect(project.locator('button[aria-label="New session in Research project"]')).toHaveCount(1)
      await expect(section.locator('[data-sessions-project="p_research"]')).toHaveCount(1)
      await expect(research.locator('[data-gateway-group-empty]')).toHaveCount(0)
      const actions = research.getByRole('button', { name: /^Group actions:/ })
      const visibility = page.getByRole('menuitemcheckbox', { name: 'Show projects', exact: true })
      await actions.click()
      await expect(visibility).toBeChecked()
      await visibility.click()
      await expect(project).toHaveCount(0)
      await expect(research.getByRole('button', { name: /^New session in / })).toBeVisible()
      await expect(section.getByRole('button', { name: 'New project in Writer', exact: true })).toBeVisible()
      await actions.click()
      await expect(visibility).toHaveAttribute('aria-checked', 'false')
      await visibility.click()
      await expect(project).toBeVisible()
      await page.reload()
      await expect(project).toBeVisible()
      await expect(section.locator('[data-sessions-project="p_research"]')).toHaveCount(1)
      expect(new URL(page.url()).hash).toBe('#/preview-week')
      if (width === 390) await section.getByRole('button', { name: 'Plan a calmer working week', exact: true }).click()
      await expect(editor).toHaveText('Keep this draft while creating a project')
      expect(writes).toHaveLength(1)
      expect(writes[0]).toMatchObject({ name: 'Research project', profile: 'research', folders: ['/workspace'] })
      expect(errors).toEqual([])
    })
  })
}

test('a failed workspace lookup still allows browsing and creating a folder', async ({ page }) => {
  await useCombinedProfiles(page)
  await page.goto(app.origin + '/#/preview-week')
  await page.getByRole('button', { name: 'New project in Research', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /New project.*research/i })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('textbox').first().fill('Keep this project name')

  let created = false
  let rootReads = 0
  await page.route('**/api/fs/default-cwd**', route => route.fulfill({ status: 500, json: { detail: 'Workspace unavailable' } }))
  await page.route('**/api/fs/list?**', route => {
    const { searchParams } = new URL(route.request().url())
    const entries = []
    if (searchParams.get('path') === '/') {
      rootReads++
      entries.push(folderEntry('workspace', '/workspace'))
      if (created) entries.push(folderEntry('fresh project', '/fresh project'))
    }
    return route.fulfill({ json: { entries } })
  })
  await page.route('**/api/files/mkdir**', route => {
    expect(new URL(route.request().url()).searchParams.get('profile')).toBe('research')
    expect(route.request().postDataJSON()).toEqual({ path: '/fresh project' })
    created = true
    return route.fulfill({ json: { path: '/fresh project' } })
  })

  await dialog.getByRole('button', { name: 'Add folder', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Choose remote folder' })
  await expect(picker.getByRole('button', { name: 'workspace', exact: true })).toBeVisible()
  await picker.getByRole('button', { name: 'New folder', exact: true }).click()
  await picker.getByRole('textbox', { name: 'Folder name' }).fill('fresh project')
  await picker.getByRole('button', { name: 'Create', exact: true }).click()
  await picker.getByRole('button', { name: '..', exact: true }).click()
  await expect(picker.getByRole('button', { name: 'fresh project', exact: true })).toBeVisible()
  expect(rootReads).toBe(2)
  await picker.getByRole('button', { name: 'fresh project', exact: true }).click()
  await picker.getByRole('button', { name: 'Select folder', exact: true }).click()
  await expect(dialog.getByRole('textbox').first()).toHaveValue('Keep this project name')
  await expect(dialog.getByText('/fresh project', { exact: true })).toBeVisible()
})
