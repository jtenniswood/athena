import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createAndroidAuthHandler } from '../../apps/web-desktop/server/android-auth.mjs'

test.use({ ignoreHTTPSErrors: true })
let server, origin, directory
const gateway = '0123456789abcdef'
const accessCookie = `__Host-hermes_session_at_${gateway}`
const bindingCookie = `__Host-hermes_webapp_signin_${gateway}`

// Exercise the pinned gateway's actual redirect validator without importing its server runtime.
const hermesSafetySource = path.resolve(realpathSync(new URL('../../apps/desktop', import.meta.url)), '../../hermes_cli/dashboard_auth/request_utils.py')
function hermesPostLoginTarget(next) {
  return execFileSync('python3', ['-c', `
import ast, pathlib, sys
source = ast.parse(pathlib.Path(sys.argv[1]).read_text())
validators = {'is_safe_next_path', 'is_same_origin_path'}
selected = [node for node in source.body if
    isinstance(node, ast.FunctionDef) and node.name in validators or
    isinstance(node, ast.Assign) and any(isinstance(target, ast.Name) and target.id == '_NEXT_DENY_PREFIXES' for target in node.targets)]
namespace = {}
exec(compile(ast.Module(body=selected, type_ignores=[]), sys.argv[1], 'exec'), namespace)
print(sys.argv[2] if namespace['is_safe_next_path'](sys.argv[2]) else '/')
`, hermesSafetySource, next], { encoding: 'utf8' }).trim()
}

test.beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'athena-browser-auth-'))
  const key = path.join(directory, 'key.pem'), cert = path.join(directory, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' })
  const session = [`${accessCookie}=valid`, `${bindingCookie}=bound`]
  const handler = createAndroidAuthHandler({ target: 'http://gateway.test', fetch: async (_url, options) => {
    const cookies = options.headers.cookie.split('; ')
    return session.every(pair => cookies.includes(pair)) ? Response.json({ user_id: 'test' }) : Response.json({}, { status: 401 })
  } })
  server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
    const url = new URL(req.url, 'https://' + req.headers.host)
    if (url.pathname === '/auth/login') {
      const target = hermesPostLoginTarget(url.searchParams.get('next') || '')
      res.writeHead(302, { Location: target, 'Set-Cookie': session.map(pair => `${pair}; Path=/; Secure; HttpOnly; SameSite=Lax`) })
      res.end(); return
    }
    void handler(req, res).then(handled => {
      if (!handled) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<h1>Signed into the browser only</h1>') }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `https://127.0.0.1:${server.address().port}`
})
test.afterAll(async () => {
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
  if (directory) await rm(directory, { recursive: true, force: true })
})

const root = '/api/athena/android/auth/'

test('Access sign-in automatically opens the encrypted app callback with a manual fallback', async ({ page, context, browserName }) => {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const params = new URLSearchParams({ state: 'x'.repeat(43), key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') })
  await context.addCookies([{ name: 'CF_Authorization', value: 'e30.eyJleHAiOjQwMDAwMDAwMDB9.signature', url: origin, secure: true, httpOnly: true }])
  const navigations = []
  if (browserName === 'chromium') {
    const session = await context.newCDPSession(page)
    await session.send('Page.enable')
    session.on('Page.frameRequestedNavigation', event => navigations.push(event.url))
  }
  // The app-scheme navigation can keep the document's load event pending on desktop browsers.
  await page.goto(origin + root + 'access?' + params, { waitUntil: 'commit' })
  const fallback = page.getByRole('link', { name: 'Return to Athena Android' })
  await expect(fallback).toHaveAttribute('href', /^athena-android:\/\/access#[A-Za-z0-9_-]+$/)
  await expect(page.getByRole('button', { name: 'Approve Android connection' })).toHaveCount(0)
  if (browserName === 'chromium') {
    const callback = await fallback.getAttribute('href')
    await expect.poll(() => navigations.includes(callback)).toBe(true)
  }
})

test('Hermes browser session approval also preserves Origin and can be exchanged once', async ({ page, context }) => {
  const verifier = 'a'.repeat(43)
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const start = await context.request.post(origin + root + 'start', { headers: { Origin: origin }, data: { challenge, loginPath: '/auth/login?provider=self-hosted' } })
  expect(start.status()).toBe(200)
  const { id, loginPath } = await start.json()
  await page.goto(origin + loginPath)
  await expect(page.getByRole('button', { name: 'Sign in to Athena Android' })).toBeVisible({ timeout: 3000 })
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST'),
    page.getByRole('button', { name: 'Sign in to Athena Android' }).click()
  ])
  expect(response.request().headers().origin).toBe(origin)
  expect(response.status()).toBe(200)
  await expect(page.getByText('Sign-in approved.', { exact: false })).toBeVisible()
  expect((await context.cookies(origin)).map(cookie => cookie.name)).not.toContain(accessCookie)
  const exchange = await context.request.post(origin + root + 'exchange', { headers: { Origin: origin }, data: { id, verifier } })
  expect(exchange.status()).toBe(200)
  expect(exchange.headers()['set-cookie']).toContain(`${accessCookie}=valid`)
  expect(exchange.headers()['set-cookie']).toContain(`${bindingCookie}=bound`)
  expect((await context.request.post(origin + root + 'exchange', { headers: { Origin: origin }, data: { id, verifier } })).status()).toBe(410)
})
