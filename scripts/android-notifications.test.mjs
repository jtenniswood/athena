import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { atom } from 'nanostores'
import * as content from '../apps/web-desktop/server/android-notification-content.mjs'

const compile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS }
}).outputText
const androidSource = compile('../apps/web-desktop/src/platform/android.ts')
const notificationsSource = compile('../apps/web-desktop/src/platform/notifications.ts')

function native({ fail = false } = {}) {
  const calls = [], timers = new Map(), events = []
  let permission = 'default', timerId = 0
  const bridge = {
    onmessage: null,
    postMessage(raw) {
      const request = JSON.parse(raw)
      calls.push(request)
      if (fail) throw new Error('Disconnected')
      if (request.method === 'requestPermission') permission = 'granted'
      const value = request.method === 'notify' ? permission === 'granted' : permission
      bridge.onmessage({ data: JSON.stringify({ id: request.id, value }) })
    }
  }
  const window = {
    AthenaAndroid: bridge,
    dispatchEvent: event => events.push(event.type),
    setTimeout: fn => { timers.set(++timerId, fn); return timerId },
    clearTimeout: id => timers.delete(id)
  }
  const context = vm.createContext({ exports: {}, window, Event: class { constructor(type) { this.type = type } } })
  vm.runInContext(androidSource, context)
  return { api: context.exports, window, bridge, calls, timers, events }
}

test('native permission requests and alerts work without the web Notifications API', async () => {
  const { api, calls, timers, events } = native()
  assert.equal(api.isAndroidApp(), true)
  assert.equal(api.androidNotificationPermission(), 'default')
  assert.equal(await api.androidNotify({ kind: 'turnDone' }), false)
  assert.equal(await api.refreshAndroidNotificationPermission(true), 'granted')
  assert.equal(api.androidNotificationPermission(), 'granted')
  const payload = { kind: 'turnDone', focusSessionId: 'chat/id', tag: 'turn-1' }
  assert.equal(await api.androidNotify(payload), true)
  assert.equal(calls.at(-1).method, 'requestPermission')
  assert.equal(await api.showAndroidNotification({ ...payload, chatTitle: 'A named chat' }), true)
  assert.deepEqual(calls.at(-1).payload, { ...payload, chatTitle: 'A named chat' })
  assert.equal(timers.size, 0)
  assert.deepEqual(events, ['athena:notification-permission'])
})

test('native bridge failures settle without breaking the chat or leaking pending requests', async () => {
  const { api, timers } = native({ fail: true })
  assert.equal(await api.androidNotify({}), false)
  assert.equal(await api.refreshAndroidNotificationPermission(), 'default')
  assert.equal(timers.size, 0)
})

test('native notifications bypass browser capability and permission gates', async () => {
  const { api: android, window } = native()
  await android.refreshAndroidNotificationPermission(true)
  const context = vm.createContext({ exports: {}, window,
    require: name => name === './android' ? android : { browserCapabilities: () => ({ notifications: false }) }
  })
  vm.runInContext(notificationsSource, context)
  assert.equal(context.exports.browserNotificationPermission(), 'granted')
  assert.equal(await context.exports.webNotify({ kind: 'turnDone', focusSessionId: 'chat-1' }), true)
})

test('unanswered native requests time out, and late or malformed replies are ignored', async () => {
  const { api, bridge, timers } = native()
  bridge.postMessage = () => {}
  const result = api.androidNotify({})
  bridge.onmessage({ data: 'invalid json' })
  bridge.onmessage({ data: JSON.stringify({ id: 'unrelated', value: true }) })
  for (const timeout of timers.values()) timeout()
  assert.equal(await result, false)
  bridge.onmessage({ data: JSON.stringify({ id: '1', value: true }) })
})

test('Access reload distinguishes an unloaded page from a mounted app and waits for draft safety', async () => {
  const source = compile('../apps/web-desktop/src/platform/android-navigation.ts')
  const window = new EventTarget(), replies = []
  let finish
  const context = vm.createContext({ exports: {}, window, document: { getElementById: () => null },
    require: name => name === './android' ? { isAndroidApp: () => true, androidNavigationReady: result => replies.push(result) }
      : { reloadReadinessAfterSaving: () => new Promise(resolve => { finish = resolve }), chatSelectionReadiness: () => ({ ready: true }) }
  })
  vm.runInContext(source, context)
  assert.equal(window.dispatchEvent(new Event('athena:prepare-native-navigation', { cancelable: true })), true, 'Access page has no draft guard')
  const stop = context.exports.installAndroidNavigationGuard()
  assert.equal(window.dispatchEvent(new Event('athena:prepare-native-navigation', { cancelable: true })), false, 'mounted app takes ownership before asynchronous saving')
  assert.equal(replies.length, 0)
  finish({ ready: false, reason: 'Recording in progress' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(replies[0].ready, false)
  window.dispatchEvent(new CustomEvent('athena:prepare-native-navigation', { cancelable: true,
    detail: { chatSelection: true, requestId: 'chat-tap' } }))
  assert.equal(replies[1].ready, true)
  assert.equal(replies[1].requestId, 'chat-tap')
  stop()
  assert.equal(window.dispatchEvent(new Event('athena:prepare-native-navigation', { cancelable: true })), true)
})

test('settings discovery cannot hide native chrome before the web entry is rendered', async () => {
  const { api, bridge, calls, timers } = native()
  bridge.postMessage = raw => {
    const request = JSON.parse(raw)
    calls.push(request)
    const value = request.method === 'hello'
      ? { protocol: 1, appVersion: 'test', capabilities: ['settings-menu'], insets: 'native', typography: 'platform' }
      : true
    bridge.onmessage({ data: JSON.stringify({ id: request.id, value }) })
  }
  assert.equal(await api.androidAppSettingsMenu(true), true)
  assert.deepEqual(calls.map(call => call.method), ['hello'])
  assert.equal(await api.androidAppSettingsMenu(true, true), true)
  assert.equal(calls.at(-1).payload.rendered, true)
  assert.equal(await api.androidAppSettingsMenu(false), true)
  assert.equal(calls.at(-1).payload.mounted, false)
  assert.equal(timers.size, 0)
})

test('structured native errors settle requests and keep a usable fallback', async () => {
  const { api, bridge, timers } = native()
  bridge.postMessage = raw => {
    const { id } = JSON.parse(raw)
    bridge.onmessage({ data: JSON.stringify({ id, error: { code: 'unsupported-method', message: 'Update required' } }) })
  }
  assert.equal(await api.androidOpenAppSettings(), false)
  assert.equal(timers.size, 0)
})

test('asynchronous navigation approvals retain the originating request ID', async () => {
  const source = compile('../apps/web-desktop/src/platform/android-navigation.ts')
  const window = new EventTarget(), replies = [], finishes = []
  const context = vm.createContext({ exports: {}, window, document: { getElementById: () => null },
    require: name => name === './android' ? { isAndroidApp: () => true, androidNavigationReady: result => replies.push(result) }
      : { reloadReadinessAfterSaving: () => new Promise(resolve => finishes.push(resolve)) }
  })
  vm.runInContext(source, context)
  const stop = context.exports.installAndroidNavigationGuard()
  for (const requestId of ['first', 'second']) {
    const event = new Event('athena:prepare-native-navigation', { cancelable: true })
    event.detail = { requestId }
    window.dispatchEvent(event)
  }
  finishes[1]({ ready: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(replies[0].requestId, 'second')
  finishes[0]({ ready: false })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(replies.map(reply => reply.requestId), ['second', 'first'])
  stop()
})

test('a local test still reaches Android when Firebase handles chat completions', async () => {
  const { api, calls } = native()
  await api.refreshAndroidNotificationPermission(true)
  await api.setAndroidPushActive(true, 'binding')
  assert.equal(await api.androidNotify({ kind: 'turnDone', focusSessionId: 'chat-1' }), true)
  assert.equal(calls.at(-1).method, 'pushEnabled')
  assert.equal(await api.androidNotify({ kind: 'turnDone', body: 'Local test' }), true)
  assert.equal(calls.at(-1).method, 'notify')
})

test('Android alerts on new unread activity and skips existing, manual and visible unread state', async () => {
  const source = compile('../apps/web-desktop/src/upstream/android-unread-notifications.ts')
  const sessions = atom([]), cron = atom([]), messaging = atom([]), finished = atom([]), working = atom([])
  const prefs = atom({ enabled: true, kinds: { turnDone: true } }), muted = atom(false)
  const shown = [], requested = []
  const settle = () => new Promise(resolve => setImmediate(resolve))
  let visible = { sessionId: 'visible', profile: 'research' }
  const row = (id, count, unread = true) => ({
    id, profile: 'research', title: `Chat ${id}`, message_count: count, unread, last_active: 1,
    ...(id === 'old' ? { _lineage_root_id: 'root', _lineage_ids: ['previous-tip'] } : {})
  })
  const context = vm.createContext({ exports: {}, queueMicrotask, document: { visibilityState: 'visible', hasFocus: () => true },
    require: name => ({
      '@/store/session': { $sessions: sessions, $cronSessions: cron, $messagingSessions: messaging, $unreadFinishedSessionIds: finished,
        sessionPinId: row => row._lineage_root_id ?? row.id, sessionMatchesStoredId: (row, id) => row.id === id },
      '@/store/session-states': { $workingSessionIds: working },
      '@/hermes': { getSessionMessages: async (id, scope) => {
        requested.push([id, scope.profile])
        return { messages: [{ role: 'user', text: 'Do not show the question.' }, { id: 'reply-' + id, role: 'assistant', text: 'The generated reply.' }],
          pagination: { order: 'latest' } }
      } },
      '@/lib/chat-messages': { toChatMessages: messages => messages, chatMessageText: message => message.text },
      '../../server/android-notification-content.mjs': content,
      '@/store/native-notifications': { $nativeNotifyPrefs: prefs },
      '@/store/haptics': { $hapticsMuted: muted },
      '../platform/connection': { WEB_CONNECTION_ID: 'web' },
      '../platform/android': { androidVisibleConversation: () => visible, showAndroidNotification: notification => shown.push(notification) }
    })[name]
  })
  vm.runInContext(source, context)
  const stop = context.exports.installAndroidUnreadNotifications()
  sessions.set([row('old', 3), row('manual', 1, false), row('visible', 1)])
  await settle()
  assert.equal(shown.length, 0)
  sessions.set([{ ...row('old', 4), title: 'New chat' }, row('manual', 1), row('visible', 2)])
  await settle()
  assert.equal(shown.length, 0, 'the same unread activity waits for the title')
  assert.deepEqual(requested, [])
  sessions.set([row('old', 4), row('manual', 1), row('visible', 2)])
  await settle()
  assert.deepEqual(shown.map(item => item.focusSessionId), ['old'])
  assert.deepEqual(requested, [['old', 'research']])
  assert.equal(shown[0].replyId, 'reply-old')
  assert.equal(shown[0].body, 'The generated reply.')
  assert.equal(shown[0].chatTitle, 'Chat old')
  assert.equal(shown[0].focusProfile, 'research')
  assert.deepEqual(Array.from(shown[0].chatAliases), ['root', 'previous-tip'])
  finished.set(['manual'])
  muted.set(true)
  await settle()
  assert.deepEqual(shown.map(item => item.focusSessionId), ['old', 'manual'])
  assert.equal(shown[1].silent, true)
  sessions.set([row('visible', 2)])
  await settle()
  sessions.set([row('old', 4), row('manual', 1), row('visible', 2)])
  await settle()
  assert.equal(shown.length, 2, 'returning to a profile does not replay the same alert')
  sessions.set([row('old', 4), row('manual', 1), row('visible', 2),
    { ...row('visible', 1), profile: 'writing' }])
  await settle()
  sessions.set([row('old', 4), row('manual', 1), row('visible', 2),
    { ...row('visible', 2), profile: 'writing' }])
  await settle()
  assert.deepEqual(shown.map(item => [item.focusProfile, item.focusSessionId]), [
    ['research', 'old'], ['research', 'manual'], ['writing', 'visible']
  ])
  prefs.set({ enabled: true, kinds: { turnDone: false } })
  visible = null
  sessions.set([row('old', 5), row('manual', 2), row('visible', 3)])
  await settle()
  assert.equal(shown.length, 3)
  stop()
  prefs.set({ enabled: true, kinds: { turnDone: true } })
  finished.set(['visible'])
  await settle()
  assert.equal(shown.length, 3, 'watcher stops with the renderer')
})
