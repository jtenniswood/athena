import { test, expect } from '@playwright/test'
import { createServer } from 'vite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
let server, origin, cache
test.beforeAll(async () => {
  cache = mkdtempSync(path.join(tmpdir(), 'hermes-submit-scroll-'))
  server = await createServer({
    configFile: false, root, cacheDir: cache,
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root, realpathSync(path.join(root, 'node_modules'))] } },
    optimizeDeps: { entries: ['tests/browser/fixtures/submit-scroll.html'], include: ['react', 'react-dom/client', 'use-stick-to-bottom'] }
  })
  await server.listen()
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
})
test.afterAll(async () => {
  await server?.close()
  if (cache) rmSync(cache, { recursive: true, force: true })
})

async function geometry(page) {
  return page.evaluate(() => {
    const viewport = document.querySelector('[data-slot="aui_thread-viewport"]')
    const turns = [...document.querySelectorAll('[data-slot="aui_turn-pair"]')]
    const turn = turns.at(-1)
    const prompt = turn.querySelector('[data-slot="aui_user-message-root"]')
    const reply = turn.querySelector('[data-reply]')
    const scale = viewport.getBoundingClientRect().height / viewport.offsetHeight
    return {
      gap: (turn.getBoundingClientRect().top - viewport.getBoundingClientRect().top) / scale,
      empty: (turn.getBoundingClientRect().bottom - reply.getBoundingClientRect().bottom) / scale,
      replyBelowPrompt: reply.getBoundingClientRect().top >= prompt.getBoundingClientRect().bottom,
      scrollTop: viewport.scrollTop,
      distanceFromBottom: viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop,
      previousMinimums: turns.slice(0, -1).map(element => element.style.minHeight)
    }
  })
}

for (const [width, height, scale, bot] of [[1100, 800, 1, false], [390, 844, 1.25, false], [1100, 800, 1, true]]) {
  test(`submitted prompt follows the browser layout policy at ${width}px${bot ? ' for a canonical Bot session' : ''}`, async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height })
    await page.goto(`${origin}/tests/browser/fixtures/submit-scroll.html${bot ? '?bot=1' : ''}`)
    const editor = page.locator('[contenteditable]')
    await expect(editor).toBeVisible()
    await page.evaluate(value => document.documentElement.style.setProperty('--scale', String(value)), scale)

    // Enter sends directly; clicking Send fires a native submit event.
    for (const method of ['Send', 'Enter']) {
      await editor.fill(`A new question via ${method}`)
      if (method === 'Enter') await editor.press('Enter')
      else await page.getByRole('button', { name: 'Send', exact: true }).click()

      if (width < 768) {
        const prompt = page.locator('[data-slot="aui_user-message-root"]').last()
        await expect(prompt).toBeInViewport()
        await expect(page.locator('[data-slot="aui_turn-pair"]').last()).toHaveCSS('min-height', 'auto')
        await page.evaluate(() => window.growReply(140))
        await expect(page.locator('[data-reply]').last()).toContainText('Generated response')
        await page.evaluate(() => window.completeReply())
        await expect(prompt).toBeVisible()
        continue
      }

      await expect.poll(async () => Math.abs((await geometry(page)).gap - 12)).toBeLessThan(2)
      const initial = await geometry(page)
      expect(initial.empty).toBeGreaterThan(200)
      expect(initial.replyBelowPrompt).toBe(true)
      expect(initial.previousMinimums.every(value => value === '')).toBe(true)

      await page.evaluate(() => window.growReply(140))
      await expect.poll(async () => (await geometry(page)).empty).toBeLessThan(initial.empty - 100)
      await expect.poll(async () => Math.abs((await geometry(page)).gap - 12)).toBeLessThan(2)

      await page.evaluate(() => window.completeReply())
      await expect(page.locator('[data-slot="aui_user-message-root"]').last()).toHaveAttribute('data-message-id', /^saved-/)
      await expect.poll(async () => Math.abs((await geometry(page)).gap - 12)).toBeLessThan(2)

      await page.setViewportSize({ width, height: height - 100 })
      await expect.poll(async () => Math.abs((await geometry(page)).gap - 12)).toBeLessThan(2)
      await page.setViewportSize({ width, height })
      await expect.poll(async () => Math.abs((await geometry(page)).gap - 12)).toBeLessThan(2)

      // Content eventually fills the reservation; the normal scroll owner
      // then keeps the newest output in view without retaining a blank tail.
      await page.evaluate(() => window.growReply(1400))
      await expect.poll(async () => (await geometry(page)).empty).toBeLessThan(2)
      await expect.poll(async () => (await geometry(page)).distanceFromBottom).toBeLessThan(3)
    }

    if (width < 768) {
      await page.evaluate(() => window.switchConversation())
      await expect(page.locator('[data-slot="aui_turn-pair"]')).toHaveCount(1)
      expect(await page.locator('[data-slot="aui_turn-pair"]').evaluate(turn => turn.style.minHeight)).toBe('')
      expect(errors).toEqual([])
      return
    }

    await page.mouse.move(width / 2, 200)
    await page.mouse.wheel(0, -300)
    await expect.poll(async () => (await geometry(page)).distanceFromBottom).toBeGreaterThan(200)
    const readingTop = (await geometry(page)).scrollTop
    await page.evaluate(() => window.growReply(1700))
    await expect.poll(async () => (await geometry(page)).distanceFromBottom).toBeGreaterThan(400)
    expect((await geometry(page)).scrollTop).toBeCloseTo(readingTop, 0)

    await page.evaluate(() => window.switchConversation())
    await expect(page.locator('[data-slot="aui_turn-pair"]')).toHaveCount(1)
    expect(await page.locator('[data-slot="aui_turn-pair"]').evaluate(turn => turn.style.minHeight)).toBe('')
    expect(errors).toEqual([])
  })
}


test('streamed reply nodes skip transcript scans and a new prompt releases the previous turn', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto(`${origin}/tests/browser/fixtures/submit-scroll.html`)
  await page.locator('[contenteditable]').fill('A repeated question')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const turn = page.locator('[data-slot="aui_turn-pair"]').nth(1)
  await expect.poll(() => turn.evaluate(node => node.style.minHeight)).not.toBe('')

  const scans = await turn.evaluate(async node => {
    const viewport = node.closest('[data-slot="aui_thread-viewport"]')
    const reply = node.querySelector('[data-reply]')
    const query = viewport.querySelectorAll
    let count = 0
    viewport.querySelectorAll = function (selector) {
      count++
      return query.call(this, selector)
    }
    try {
      for (let i = 0; i < 20; i++) {
        const part = document.createElement('span')
        part.textContent = 'Chunk '
        reply.append(part)
        await Promise.resolve()
      }
      return count
    } finally {
      delete viewport.querySelectorAll
    }
  })
  expect(scans).toBe(0)
  expect(await turn.evaluate(node => node.style.minHeight)).not.toBe('')
  await page.evaluate(() => window.chats.main.appendPrompt('A repeated question'))
  await expect.poll(() => turn.evaluate(node => node.style.minHeight)).toBe('')
})

test('accepted commands and reservations belong to the mounted transcript surface', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto(`${origin}/tests/browser/fixtures/submit-scroll.html?multiple=1`)
  const first = page.locator('[data-surface="first"]'), second = page.locator('[data-surface="second"]')
  await expect(second.locator('[contenteditable]')).toBeVisible()
  await page.evaluate(() => window.chats.first.appendPrompt('Same question'))
  await expect(first.locator('[data-slot="aui_user-message-root"]').last()).toHaveText('Same question')
  await second.locator('[contenteditable]').fill('Same question')
  await second.getByRole('button', { name: 'Send', exact: true }).click()
  const turn = second.locator('[data-slot="aui_turn-pair"]').last()
  await expect.poll(() => turn.evaluate(node => node.style.minHeight)).not.toBe('')
  expect(await first.locator('[data-slot="aui_turn-pair"]').last().evaluate(node => node.style.minHeight)).toBe('')

  // Profile changes dispose the old reservation while keeping its DOM mounted.
  await page.evaluate(() => window.chats.second.setProfile('research'))
  await expect.poll(() => turn.evaluate(node => node.style.minHeight)).toBe('')
  await page.evaluate(() => window.chats.second.announce('Same question'))
  await expect.poll(() => turn.evaluate(node => node.style.minHeight)).not.toBe('')
  await page.evaluate(() => window.chats.second.setVisible(false))
  await expect.poll(() => turn.evaluate(node => node.style.minHeight)).toBe('')
  await page.evaluate(() => window.chats.second.announce('Same question'))
  expect(await turn.evaluate(node => node.style.minHeight)).toBe('')

  await page.evaluate(() => window.chats.second.setVisible(true))
  await expect(second).toBeVisible()
  await page.evaluate(() => window.chats.second.announce('Same question'))
  await expect.poll(() => turn.evaluate(node => node.style.minHeight)).not.toBe('')
  const detachedTurn = await turn.elementHandle()
  await page.evaluate(() => window.unmountSecond())
  await expect(second).toHaveCount(0)
  expect(await detachedTurn.evaluate(node => node.style.minHeight)).toBe('')
  await page.evaluate(() => window.chats.second.announce('Same question'))
  expect(await first.locator('[data-slot="aui_turn-pair"]').last().evaluate(node => node.style.minHeight)).toBe('')
})
