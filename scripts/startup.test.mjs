import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as preferenceContract from './browser-preference-contract.mjs'

const root = path.resolve('apps/web-desktop/src')

function startupHarness({ configurationError, rendererError, existingBridge, signInReady = Promise.resolve(), preferencesReady = Promise.resolve() } = {}) {
  const state = { configured: false, tracking: false, tokenConsumed: false, signedIn: false, engineRegistered: false, windowsReady: false, sessionRoutesReady: false, summariesReady: false, retentionReady: false, notificationsReady: false, preferencesLoaded: false, shellInitialized: false, rendererLoaded: false }
  const listeners = new Map()
  const storage = new Map([['hermes-web.comparison.profile', 'saved-profile']])
  const window = {
    location: { href: 'https://web.example.test/?win=hud' },
    history: { replaceState: (_state, _title, url) => { window.location.href = new URL(url, window.location.href).href } },
    addEventListener: (type, handler) => { listeners.set(type, handler) },
    hermesDesktop: existingBridge
  }
  const document = { documentElement: { dataset: {} } }
  const sessionStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key)
  }
  let finishRenderer
  const rendererReady = new Promise(resolve => { finishRenderer = resolve })
  const mocks = new Map(Object.entries({
    'pwa/register.ts': { registerPwa() {} },
    'platform/runtime.ts': { runtimeConfig() {
      if (configurationError) throw configurationError
      state.configured = true
    } },
    'platform/reload-safety.ts': { trackMediaRequests() { state.tracking = true } },
    'platform/connection-state.ts': { consumeConnectionToken() { state.tokenConsumed = true } },
    'platform/connection.ts': { resolveToken: () => '' },
    'platform/sign-in.ts': { async waitForSignIn() { await signInReady; state.signedIn = true } },
    'platform/preference-sync.ts': { async initializePreferenceSync() {
      assert.equal(state.signedIn, true)
      await preferencesReady
      state.preferencesLoaded = true
    } },
    'upstream/preference-sync.ts': { observeRendererPreferences() { assert.ok(window.hermesDesktop) } },
    'web-bridge/bridge.ts': () => {
      // Check prerequisites at dependency evaluation, before installation.
      assert.equal(state.configured && state.tracking && state.tokenConsumed && state.signedIn, true)
      assert.equal(state.preferencesLoaded, true)
      assert.equal(document.documentElement.dataset.experience, 'browser')
      assert.equal(storage.get('hermes-web.browser.profile'), 'saved-profile')
      return { createWebBridge: () => ({ getConnection: async profile => ({ profile }), profile: {} }) }
    },
    'upstream/engine-registration.ts': () => {
      assert.ok(window.hermesDesktop)
      assert.equal(state.signedIn, true)
      state.engineRegistered = true
      return {}
    },
    'upstream/browser-session-routes.ts': () => {
      assert.equal(state.engineRegistered, true, 'session route dependencies must wait for engine registration')
      return { installBrowserSessionRoutes() { state.sessionRoutesReady = true; return () => { state.sessionRoutesReady = false } } }
    },
    'upstream/browser-notifications.ts': () => {
      assert.equal(state.engineRegistered, true, 'notification owner resolution must wait for engine registration')
      return { installBrowserNotificationCommands() { state.notificationsReady = true; return () => { state.notificationsReady = false } } }
    },
    'upstream/session-summaries.ts': () => {
      assert.equal(state.engineRegistered, true, 'summary owner resolution must wait for engine registration')
      assert.equal(state.preferencesLoaded, true, 'summary caches require the verified account')
      return { installBrowserSessionSummaries() { state.summariesReady = true; return () => { state.summariesReady = false } } }
    },
    'upstream/archive-retention.ts': () => {
      assert.equal(state.engineRegistered && state.preferencesLoaded, true, 'archive retention requires the engine and verified account')
      return { installArchiveRetention() { state.retentionReady = true; return () => { state.retentionReady = false } } }
    },
    'upstream/browser-windows.ts': () => {
      assert.ok(window.hermesDesktop)
      assert.equal(state.engineRegistered, true, 'window helper dependencies must not evaluate before engine registration')
      return { installBrowserWindowCommands() { state.windowsReady = true } }
    },
    'upstream/browser-initialize.ts': { initializeBrowserShell() {
      assert.ok(window.hermesDesktop)
      assert.equal(state.engineRegistered, true)
      assert.equal(state.windowsReady, true)
      state.shellInitialized = true
    } },
    '../../desktop/src/main.ts': () => {
      state.rendererLoaded = true
      assert.equal(state.shellInitialized, true)
      assert.equal(state.sessionRoutesReady, true)
      assert.equal(state.notificationsReady, true)
      assert.equal(state.summariesReady, true)
      assert.equal(state.retentionReady, true)
      assert.ok(window.hermesDesktop)
      assert.ok(listeners.has('contextmenu'))
      assert.equal(new URL(window.location.href).searchParams.has('win'), false)
      if (rendererError) throw rendererError
      // Preserve the asynchronous module load through TypeScript's import helper.
      return Object.assign(rendererReady, { __esModule: true })
    }
  }).map(([file, value]) => [path.resolve(root, file), value]))
  const cache = new Map()
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename)
    if (mocks.has(filename)) {
      const value = mocks.get(filename)
      const exports = typeof value === 'function' ? value() : value
      cache.set(filename, exports)
      return exports
    }
    const context = vm.createContext({
      exports: {}, window, document, sessionStorage, URL,
      require: specifier => specifier.endsWith('/browser-preference-contract.mjs') ? preferenceContract : load(path.resolve(path.dirname(filename), `${specifier}.ts`))
    })
    const source = readFileSync(filename, 'utf8')
    vm.runInContext(ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText, context)
    cache.set(filename, context.exports)
    return context.exports
  }
  return { load: file => load(path.join(root, file)), state, window, listeners, finishRenderer }
}

test('startup prepares browser state and the bridge before evaluating the renderer, and awaits it', async () => {
  const harness = startupHarness()
  const { startBrowserApplication } = harness.load('startup.ts')
  assert.equal(harness.window.hermesDesktop, undefined)
  assert.equal(harness.listeners.size, 0)
  assert.equal(harness.state.rendererLoaded, false)

  let completed = false
  const starting = startBrowserApplication().then(() => { completed = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(harness.state.rendererLoaded, true)
  assert.equal(completed, false)
  assert.equal((await harness.window.hermesDesktop.getConnection()).profile, 'saved-profile')
  assert.equal((await harness.window.hermesDesktop.getConnection('other')).profile, 'other')
  assert.equal((await harness.window.hermesDesktop.profile.get()).profile, 'saved-profile')
  harness.finishRenderer()
  await starting
  assert.equal(completed, true)
})

test('invalid configuration stops startup before bridge and renderer initialization', async () => {
  const error = new Error('Gateway configuration is unavailable')
  const harness = startupHarness({ configurationError: error })
  await assert.rejects(harness.load('startup.ts').startBrowserApplication(), thrown => thrown === error)
  assert.equal(harness.window.hermesDesktop, undefined)
  assert.equal(harness.listeners.size, 0)
  assert.equal(harness.state.rendererLoaded, false)
})

test('account preferences load before any renderer store reads local storage', async () => {
  let finishPreferences
  const preferencesReady = new Promise(resolve => { finishPreferences = resolve })
  const harness = startupHarness({ preferencesReady })
  const starting = harness.load('startup.ts').startBrowserApplication()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(harness.state.signedIn, true)
  assert.equal(harness.state.rendererLoaded, false)
  assert.equal(harness.window.hermesDesktop, undefined)
  finishPreferences()
  harness.finishRenderer()
  await starting
  assert.equal(harness.state.rendererLoaded, true)
})

test('signed-out startup waits for authentication before installing the bridge or loading chat', async () => {
  let finishSignIn
  const signInReady = new Promise(resolve => { finishSignIn = resolve })
  const harness = startupHarness({ signInReady })
  const starting = harness.load('startup.ts').startBrowserApplication()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(harness.state.tokenConsumed, true)
  assert.equal(harness.window.hermesDesktop, undefined)
  assert.equal(harness.state.rendererLoaded, false)
  finishSignIn()
  harness.finishRenderer()
  await starting
  assert.equal(harness.state.rendererLoaded, true)
})

test('renderer load errors reach the caller unchanged for startup recovery', async () => {
  const error = new Error('Failed to fetch dynamically imported module')
  const harness = startupHarness({ rendererError: error })
  await assert.rejects(harness.load('startup.ts').startBrowserApplication(), thrown => thrown === error)
  assert.equal(harness.state.sessionRoutesReady, false)
  assert.equal(harness.state.notificationsReady, false)
  assert.equal(harness.state.summariesReady, false)
  assert.equal(harness.state.retentionReady, false)
})

test('explicit bridge installation preserves a preinstalled bridge', async () => {
  const bridge = { getConnection: async profile => ({ profile }), profile: {} }
  const harness = startupHarness({ existingBridge: bridge })
  harness.finishRenderer()
  await harness.load('startup.ts').startBrowserApplication()
  assert.equal(harness.window.hermesDesktop, bridge)
})
