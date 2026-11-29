import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'

function registration(network = { pause: async () => {}, resume() {} }) {
  const listeners = new Map()
  const windowListeners = new Map(), documentListeners = new Map()
  let poll, pollInterval, updates = 0, update = async () => {}
  const worker = { installing: null, waiting: null, addEventListener() {}, async update() { updates++; await update() } }
  const root = { inert: false }
  const body = { inert: false }
  let drafts = { blocked: false, storageKey: 'drafts', texts: { first: 'one', second: 'two' }, attachments: 0 }
  let persisted = JSON.stringify(drafts.texts)
  let flushDrafts = async () => {}
  const draftSafety = { browserDraftSnapshot: () => drafts, flushBrowserDrafts: () => flushDrafts() }
  let expire
  let reloads = 0
  const context = vm.createContext({
    exports: {}, URL,
    navigator: { serviceWorker: {
      controller: {},
      addEventListener: (name, listener) => listeners.set(name, listener),
      register: async () => worker
    } },
    window: {
      location: { href: 'http://localhost/#/chat', hostname: 'localhost', protocol: 'http:', reload: () => { reloads++ } },
      addEventListener: (name, listener) => windowListeners.set(name, listener),
      dispatchEvent() {},
      setInterval: (callback, delay) => { poll = callback; pollInterval = delay },
      localStorage: { getItem: () => persisted }
    },
    document: { readyState: 'complete', visibilityState: 'visible', getElementById: () => root, body,
      addEventListener: (name, listener) => documentListeners.set(name, listener) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail } },
    setTimeout: callback => { expire = callback; return 1 }, clearTimeout() {}
  })
  const load = file => {
    const source = readFileSync(new URL(`../apps/web-desktop/src/${file}`, import.meta.url), 'utf8').replaceAll('import.meta.env.DEV', 'false')
    context.exports = {}
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
    vm.runInContext(`(function (exports, require) { ${compiled}\n})(exports, require)`, context)
    return context.exports
  }
  context.require = name => {
    if (name === './pending-work') return { flushPendingBrowserWork: async () => ({ ready: true }) }
    if (name === './draft-safety') return draftSafety
    if (name === './update-network') return { installUpdateNetworkBarrier: () => network }
    if (name === './reload-safety') return safety
    return context.exports
  }
  const safety = load('platform/reload-safety.ts')
  const routing = load('platform/notification-navigation.ts')
  const transitions = load('platform/browser-transition.ts')
  context.require = name => name === './update-network'
    ? { installUpdateNetworkBarrier: () => network } : name === '../platform/notification-navigation' ? routing
      : name === '../platform/browser-transition' ? transitions : safety
  safety.setActiveWork({ count: 0 })
  const pwa = load('pwa/register.ts')
  pwa.registerPwa()
  return {
    safety, transitions, root, body, location: context.window.location,
    worker,
    updates: () => updates,
    notice: () => pwa.currentPwaUpdate(),
    updateWith(callback) { update = callback },
    visible(value) { context.document.visibilityState = value ? 'visible' : 'hidden' },
    online(value) { context.navigator.onLine = value },
    async poll() { await new Promise(setImmediate); assert.equal(pollInterval, 60_000); await poll() },
    async event(name) { await new Promise(setImmediate); await (windowListeners.get(name) || documentListeners.get(name))() },
    change(texts, options = {}) {
      drafts = { ...drafts, ...options, texts }
      persisted = JSON.stringify(texts)
    },
    losePersistedDraft() { persisted = '{}' },
    saveWith(flush) { flushDrafts = flush },
    expire() { expire() },
    controllerChange() { return listeners.get('controllerchange')() },
    reloads: () => reloads,
    async route(url, type = 'ATHENA_NOTIFICATION_ROUTE') {
      let reply
      await listeners.get('message')({ data: { type, url }, ports: [{ postMessage: value => { reply = value } }] })
      return reply
    },
    async ask(type, transaction = 'update', details = {}) {
      let reply
      await listeners.get('message')({ data: { type, transaction, ...details }, ports: [{ postMessage: value => { reply = value } }] })
      return reply
    }
  }
}

async function waitFor(callback) {
  for (let attempt = 0; attempt < 10 && !callback(); attempt++) await new Promise(setImmediate)
  assert.equal(callback(), true)
}

test('visible apps discover waiting updates on return, reconnect, and a timer without activating them', async () => {
  for (const trigger of [app => app.event('focus'), app => app.event('visibilitychange'), app => app.event('online'), app => app.poll()]) {
    const app = registration()
    let messages = 0
    app.updateWith(async () => { app.worker.waiting = { postMessage() { messages++ } } })
    await trigger(app)
    assert.equal(app.updates(), 1)
    assert.equal(typeof app.notice()?.update, 'function')
    assert.equal(messages, 0)
    assert.equal(app.reloads(), 0)
    assert.equal(app.root.inert, false)
  }
})

async function discoverUpdate(app) {
  const messages = []
  app.updateWith(async () => { app.worker.waiting = { postMessage(message) { messages.push(message) } } })
  await app.poll()
  assert.equal(app.notice().phase, 'available')
  return messages
}

test('updating is published before saving and repeated activation requests are ignored', async () => {
  const app = registration()
  const messages = await discoverUpdate(app)
  let finish
  app.saveWith(() => new Promise(resolve => { finish = resolve }))
  const update = app.notice().update
  const preparing = update()
  assert.equal(app.notice().phase, 'updating')
  await update()
  await waitFor(() => typeof finish === 'function')
  assert.equal(messages.length, 0)
  finish()
  await preparing
  app.saveWith(async () => {})
  assert.equal(app.notice().phase, 'updating')
  assert.equal(messages.length, 1)
  assert.equal(messages[0].type, 'HERMES_PREPARE_UPDATE')
  await update()
  assert.equal(messages.length, 1)
  assert.equal(app.reloads(), 0)
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, true)
  await app.controllerChange()
  assert.equal(app.reloads(), 1)
})

test('an unsafe update restores the action and can retry once unsent files are cleared', async () => {
  const app = registration()
  const messages = await discoverUpdate(app)
  app.change({ first: 'one' }, { attachments: 1 })
  await app.notice().update()
  assert.equal(app.notice().phase, 'available')
  assert.match(app.notice().message, /attachments/)
  assert.equal(messages.length, 0)
  assert.equal(app.root.inert, false)
  app.change({ first: 'one' }, { attachments: 0 })
  await app.notice().update()
  assert.equal(app.notice().phase, 'updating')
  assert.equal(messages.length, 1)
})

test('abort and timeout restore the action and release update locks', async () => {
  for (const cancel of [app => app.ask('HERMES_ABORT_UPDATE'), app => app.expire()]) {
    const app = registration()
    await discoverUpdate(app)
    await app.notice().update()
    assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
    assert.equal(app.notice().phase, 'updating')
    await cancel(app)
    assert.equal(app.notice().phase, 'available')
    assert.match(app.notice().message, /postponed/)
    assert.equal(app.root.inert, false)
    assert.equal(app.body.inert, false)
    assert.equal(app.reloads(), 0)
  }
})

test('a final safety refusal restores the action instead of leaving a reloading notice', async () => {
  const app = registration()
  await discoverUpdate(app)
  await app.notice().update()
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, true)
  app.change({ first: 'one' }, { attachments: 1 })
  await app.controllerChange()
  assert.equal(app.notice().phase, 'available')
  assert.equal(app.reloads(), 0)
  assert.equal(app.root.inert, false)
})

test('an update started in another tab also publishes progress during preparation', async () => {
  const app = registration()
  await discoverUpdate(app)
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal(app.notice().phase, 'updating')
  await app.ask('HERMES_ABORT_UPDATE')
  assert.equal(app.notice().phase, 'available')
})

test('background update discovery skips hidden, offline, installing, and concurrent checks', async () => {
  const app = registration()
  app.visible(false)
  await app.poll()
  app.visible(true)
  app.online(false)
  await app.event('focus')
  app.online(true)
  app.worker.installing = {}
  await app.poll()
  assert.equal(app.updates(), 0)
  app.worker.installing = null
  let finish
  app.updateWith(() => new Promise(resolve => { finish = resolve }))
  const pending = app.poll()
  await app.event('focus')
  await app.event('visibilitychange')
  assert.equal(app.updates(), 1)
  finish()
  await pending
})

test('a failed update check can retry after proxy sign-in or connectivity recovers', async () => {
  const app = registration()
  app.updateWith(async () => { throw new Error('Proxy returned a login page') })
  await app.poll()
  assert.equal(app.notice(), null)
  app.updateWith(async () => {})
  await app.event('online')
  assert.equal(app.updates(), 2)
  assert.equal(app.reloads(), 0)
})

test('update notices keep progress during a retry and show the final cross-tab blocker', async () => {
  const app = registration()
  app.worker.waiting = { postMessage() {} }
  await waitFor(() => !!app.notice())
  app.safety.setActiveWork({ count: 1 })
  await app.notice().update()
  assert.equal(app.notice().phase, 'updating')
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  await app.ask('HERMES_ABORT_UPDATE', 'update', { retrying: true })
  assert.equal(app.notice().phase, 'updating')
  assert.equal(app.root.inert, false)
  await app.ask('HERMES_ABORT_UPDATE', 'retry', { reason: 'Finish recording or transcribing first.', anotherTab: true })
  assert.equal(app.notice().phase, 'available')
  assert.equal(app.notice().message, 'Update postponed. Another Hermes tab needs attention. Finish recording or transcribing first.')
})

test('an update with no worker response times out and can be retried', async () => {
  const app = registration()
  let requests = 0
  app.worker.waiting = { postMessage() { requests++ } }
  await waitFor(() => !!app.notice())
  await app.notice().update()
  app.expire()
  assert.match(app.notice().message, /took too long/)
  await app.notice().update()
  assert.equal(requests, 2)
})

test('update verification accepts unchanged draft entries after their insertion order changes', async () => {
  const app = registration()
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  app.change({ second: 'two', first: 'one' })
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, true)
})

test('update verification rejects changed, removed, or unpersisted drafts', async () => {
  for (const texts of [{ first: 'changed', second: 'two' }, { first: 'one' }, { other: 'one', second: 'two' }]) {
    const app = registration()
    assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
    app.change(texts)
    assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, false)
  }
  const app = registration()
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  app.losePersistedDraft()
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, false)
})

test('verification requires the prepared transaction and reload-safe composers', async () => {
  for (const change of [
    app => app.change({ first: 'one', second: 'two' }, { attachments: 1 }),
    app => app.change({ first: 'one', second: 'two' }, { blocked: true }),
    app => app.change({ first: 'one', second: 'two' }, { storageKey: 'other-drafts' })
  ]) {
    const app = registration()
    assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
    assert.equal(app.root.inert, true)
    change(app)
    assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, false)
    await app.ask('HERMES_ABORT_UPDATE')
    assert.equal(app.root.inert, false)
  }
  const app = registration()
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, false)
  app.safety.setActiveWork({ count: 1 })
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE', 'other-update')).ready, false)
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, true)
})

test('verification accepts an independently persisted draft added by another tab', async () => {
  const app = registration()
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  app.change({ first: 'one', second: 'two', third: 'another tab' })
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, true)
})

test('an aborted or expired asynchronous flush cannot relock the page or acknowledge readiness', async () => {
  for (const abort of [app => app.ask('HERMES_ABORT_UPDATE'), app => app.expire()]) {
    const app = registration()
    let finish
    app.saveWith(() => new Promise(resolve => { finish = resolve }))
    const flushing = app.ask('HERMES_FLUSH_UPDATE')
    assert.equal(app.root.inert, true)
    assert.equal(app.body.inert, true)
    await waitFor(() => typeof finish === 'function')
    await abort(app)
    assert.equal(app.root.inert, false)
    finish()
    assert.equal((await flushing).ready, false)
    assert.equal(app.root.inert, false)
    assert.equal(app.body.inert, false)
  }
})

test('another tab can activate the worker without reloading this unverified tab', async () => {
  const app = registration()
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  await app.controllerChange()
  assert.equal(app.reloads(), 0)
  assert.equal(app.root.inert, false)
})

test('an abort during the final persistence check prevents controller-change reload', async () => {
  const app = registration()
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, true)
  let finish
  app.saveWith(() => new Promise(resolve => { finish = resolve }))
  const changed = app.controllerChange()
  await waitFor(() => typeof finish === 'function')
  await app.ask('HERMES_ABORT_UPDATE')
  finish()
  await changed
  assert.equal(app.reloads(), 0)
  assert.equal(app.root.inert, false)
})

test('after the network grace period expires, the update verifies drafts and reloads', async () => {
  let finish
  let resumed = 0
  const app = registration({ pause: () => new Promise(resolve => { finish = resolve }), resume: () => { resumed++ } })
  await discoverUpdate(app)
  await app.notice().update()
  const preparing = app.ask('HERMES_FLUSH_UPDATE')
  await waitFor(() => typeof finish === 'function')
  finish()
  assert.equal((await preparing).ready, true)
  assert.equal((await app.ask('HERMES_VERIFY_UPDATE')).ready, true)
  await app.controllerChange()
  assert.equal(app.reloads(), 1)
  assert.equal(resumed, 0)
})

test('draft safety is rechecked after the network grace period', async () => {
  const app = registration({ pause: async () => { app.losePersistedDraft() }, resume() {} })
  const reply = await app.ask('HERMES_FLUSH_UPDATE')
  assert.equal(reply.ready, false)
  assert.match(reply.reason, /draft could not be saved/)
  assert.equal(app.root.inert, false)
})

test('an abort while requests drain prevents a late readiness reply from freezing the page', async () => {
  let finish, resumed = 0
  const app = registration({ pause: () => new Promise(resolve => { finish = resolve }), resume: () => { resumed++ } })
  const flushing = app.ask('HERMES_FLUSH_UPDATE')
  await waitFor(() => typeof finish === 'function')
  await app.ask('HERMES_ABORT_UPDATE')
  finish()
  assert.equal((await flushing).ready, false)
  assert.equal(app.root.inert, false)
  assert.equal(resumed, 1)
})

test('notification routing uses this document and refuses cross-profile or frozen-update navigation', async () => {
  const app = registration()
  assert.equal((await app.route('http://localhost/#/next')).ready, true)
  assert.equal(app.location.hash, '#/next')
  for (const target of ['http://localhost/?profile=writer#/other', 'http://localhost/other-app/#/other', 'https://elsewhere.example.test/#/other', null]) {
    assert.equal((await app.route(target)).ready, false)
    assert.equal(app.location.hash, '#/next')
  }
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal((await app.route('http://localhost/#/other')).ready, false)
  assert.equal(app.location.hash, '#/next')
  await app.ask('HERMES_ABORT_UPDATE')
  assert.equal((await app.route('http://localhost/#/other')).ready, true)
  assert.equal(app.location.hash, '#/other')
})

test('a competing page transition keeps its interaction lock through update refusal and cleanup', async () => {
  let paused = 0
  const app = registration({ pause: async () => { paused++ }, resume() {} })
  const release = app.transitions.beginBrowserTransition()
  assert.equal(typeof release, 'function')
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, false)
  assert.equal(paused, 0, 'refusal must not pause another transition’s requests')
  await app.controllerChange()
  await app.ask('HERMES_ABORT_UPDATE')
  assert.equal(app.root.inert, true)
  assert.equal(app.reloads(), 0)
  release()
  assert.equal(app.root.inert, false)
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal(app.transitions.beginBrowserTransition(), undefined)
  release()
  assert.equal(app.root.inert, true, 'a stale release cannot unlock the update owner')
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true, 'the same update reuses its lock')
  await app.ask('HERMES_ABORT_UPDATE')
  assert.equal(app.root.inert, false)
  const next = app.transitions.beginBrowserTransition()
  await app.ask('HERMES_ABORT_UPDATE', 'update')
  assert.equal(app.root.inert, true)
  next(); next()
  assert.equal(app.root.inert, false)
})

test('an update cannot take over a root already frozen outside its transition owner', async () => {
  const app = registration()
  app.root.inert = true
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, false)
  await app.controllerChange()
  assert.equal(app.root.inert, true)
})

test('an update cannot take over a document body frozen outside its transition owner', async () => {
  const app = registration()
  app.body.inert = true
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, false)
  await app.controllerChange()
  await app.ask('HERMES_ABORT_UPDATE')
  assert.equal(app.root.inert, false)
  assert.equal(app.body.inert, true)
})

test('notification focus admission preserves the live route and respects update locks', async () => {
  const app = registration()
  await app.route('http://localhost/#/live')
  assert.equal((await app.route('http://localhost/#/old', 'ATHENA_NOTIFICATION_FOCUS')).ready, true)
  assert.equal(app.location.hash, '#/live')
  assert.equal((await app.ask('HERMES_FLUSH_UPDATE')).ready, true)
  assert.equal((await app.route('http://localhost/#/old', 'ATHENA_NOTIFICATION_FOCUS')).ready, false)
  assert.equal(app.location.hash, '#/live')
})
