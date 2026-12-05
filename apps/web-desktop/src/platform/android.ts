import type { HermesNotification } from '../upstream/types'

type Permission = NotificationPermission
interface AndroidPort {
  postMessage(message: string): void
  onmessage: ((event: { data: string }) => void) | null
}

let permission: Permission = 'default'
let activePort: AndroidPort | undefined
let nextId = 0
let pushActive = false
const requests = new Map<string, { resolve: (value: unknown) => void; timer: number; reject: (error: Error) => void; onChange?: (id: string, value?: unknown) => void }>()

function port(): AndroidPort | undefined {
  return (window as Window & { AthenaAndroid?: AndroidPort }).AthenaAndroid
}

export function isAndroidApp(): boolean { return Boolean(port()) }

async function call(method: string, payload?: unknown, onChange?: (id: string, value?: unknown) => void): Promise<unknown> {
  const bridge = port()
  if (!bridge) throw new Error('Android bridge unavailable')
  if (activePort !== bridge) {
    activePort = bridge
    bridge.onmessage = event => {
      try {
        const message = JSON.parse(event.data) as { id: string; value: unknown; error?: { code: string; message: string } }
        const request = requests.get(message.id)
        if (!request) return
        const change = message.value as { status?: string; id?: unknown; value?: unknown } | null
        if (!message.error && change?.status === 'changed' && typeof change.id === 'string' && request.onChange) {
          request.onChange(change.id, change.value)
          return
        }
        window.clearTimeout(request.timer)
        requests.delete(message.id)
        if (message.error) request.reject(new Error(`${message.error.code}: ${message.error.message}`))
        else request.resolve(message.value)
      } catch { /* Ignore invalid native responses. */ }
    }
  }
  return new Promise((resolve, reject) => {
    const id = String(++nextId)
    // Native surfaces settle on selection, dismissal or host lifecycle cleanup.
    const timer = ['settingsPage', 'settingsFiles'].includes(method) ? 0 : window.setTimeout(() => {
      requests.delete(id)
      reject(new Error('Android request timed out'))
    }, method === 'requestPermission' || method === 'openSignIn' ? 120_000 : 5_000)
    requests.set(id, { resolve, reject, timer, onChange })
    try { bridge.postMessage(JSON.stringify({ id, protocol: 1, method, payload })) }
    catch { window.clearTimeout(timer); requests.delete(id); reject(new Error('Android bridge unavailable')) }
  })
}

export function androidNotificationPermission(): Permission { return permission }

export async function refreshAndroidNotificationPermission(request = false): Promise<Permission> {
  try {
    const result = await call(request ? 'requestPermission' : 'permission')
    if (result === 'granted' || result === 'denied' || result === 'default') permission = result
  } catch { /* Keep the last known permission when resuming a stale page. */ }
  window.dispatchEvent(new Event('athena:notification-permission'))
  return permission
}

export async function androidNotify(payload: HermesNotification): Promise<boolean> {
  const conversation = payload.focusSessionId || payload.sessionId
  // The unread watcher delivers completed replies after the title and transcript are ready.
  if (conversation && payload.kind === 'turnDone') return true
  if (conversation && pushActive && payload.kind === 'turnError') return true
  return showAndroidNotification(payload)
}

export async function showAndroidNotification(payload: HermesNotification & { chatTitle?: string | null; focusProfile?: string; chatAliases?: string[]; replyId?: string }): Promise<boolean> {
  try { return await call('notify', payload) === true }
  catch { return false }
}

export async function androidPushRegistration(): Promise<{ deviceId: string; token: string; refreshKey?: string; tokenVersion?: number; previewKey?: string; workingUpdates?: boolean } | null> {
  try {
    const value = await call('pushRegistration') as { deviceId?: unknown; token?: unknown; refreshKey?: unknown; tokenVersion?: unknown; previewKey?: unknown; workingUpdates?: unknown } | null
    return value && typeof value.deviceId === 'string' && typeof value.token === 'string'
      ? { deviceId: value.deviceId, token: value.token, ...(typeof value.refreshKey === 'string' ? { refreshKey: value.refreshKey } : {}), ...(typeof value.tokenVersion === 'number' ? { tokenVersion: value.tokenVersion } : {}), ...(typeof value.previewKey === 'string' ? { previewKey: value.previewKey } : {}), ...(value.workingUpdates === true ? { workingUpdates: true } : {}) } : null
  } catch { return null }
}

export async function setAndroidPushActive(enabled: boolean, bindingId: string, token?: string, tokenVersion?: number): Promise<void> {
  try { await call('pushEnabled', { enabled, bindingId, token, tokenVersion }); pushActive = enabled }
  catch { pushActive = false }
  window.dispatchEvent(new Event('athena:notification-permission'))
}

export function androidPushActive(): boolean { return pushActive }

export async function androidOpenSignIn(path: string): Promise<boolean> {
  try { return await call('openSignIn', { path }) === true } catch { return false }
}

export async function androidNavigationReady(result: { ready: boolean; reason?: string; requestId?: string }): Promise<void> {
  try { await call('navigationReady', result) } catch { /* Native navigation remains blocked. */ }
}

export interface AndroidHost {
  protocol: 1
  appVersion: string
  capabilities: string[]
  insets: 'native'
  typography: 'platform'
}

let host: Promise<AndroidHost | null> | undefined
export function androidHost(): Promise<AndroidHost | null> {
  return host ??= call('hello', { protocol: 1 }).then(value => {
    const result = value as AndroidHost | null
    return result?.protocol === 1 && Array.isArray(result.capabilities) ? result : null
  }).catch(() => { host = undefined; return null })
}

/** Render the entry first. Only its following effect may hand over native chrome. */
export async function androidAppSettingsMenu(mounted: boolean, rendered = false): Promise<boolean> {
  if (mounted && !rendered) {
    const host = await androidHost()
    // Legacy APKs expose no hello method. Keep their header until the row is mounted.
    return host ? host.capabilities.includes('settings-menu') : true
  }
  try { return await call('appSettingsMenu', { mounted, rendered }) === true } catch { return false }
}

export async function androidOpenAppSettings(): Promise<boolean> {
  try { return await call('appSettings') === true } catch { return false }
}

export async function androidWebState(ready: boolean, revision: string): Promise<void> {
  if (!isAndroidApp()) return
  const host = await androidHost()
  if (!host?.capabilities.includes('web-state')) return
  let serverProtocol: number | string = 'Unavailable'
  try {
    const response = await fetch('/api/athena/android/capabilities', {
      credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(6000)
    })
    if (response.ok) {
      const server = await response.json() as { protocol?: number }
      serverProtocol = server.protocol ?? 'Unsupported'
    }
  } catch { /* Old servers remain usable, with compatibility visible in diagnostics. */ }
  try { await call('webState', { ready, revision, serverProtocol }) } catch { /* Native recovery stays available. */ }
}

let visibleConversation: { sessionId: string; profile: string | null } | null = null
export function androidVisibleConversation() { return visibleConversation }
export function androidVisibleSession(): string | null { return visibleConversation?.sessionId ?? null }
export async function androidWebVisibility(sessionId: string | null, connected = false, profile: string | null = null): Promise<void> {
  visibleConversation = sessionId ? { sessionId, profile } : null
  if (!isAndroidApp()) return
  const host = await androidHost()
  if (!host?.capabilities.includes('web-visibility')) return
  try { await call('webVisibility', { sessionId: sessionId || '', connected, ...(sessionId && profile ? { profile } : {}) }) } catch { /* Expiring native leases restore alerts. */ }
}

export async function androidPushDiagnostics(status: string): Promise<void> {
  const host = await androidHost()
  if (!host?.capabilities.includes('push-diagnostics')) return
  try { await call('pushDiagnostics', { status }) } catch { /* Keep diagnostics optional for older APKs. */ }
}

export type { SettingsRow as AndroidSettingsRow } from '../experience/contracts/settings-presentation'
import type { SettingsRow } from '../experience/contracts/settings-presentation'
export interface AndroidSettingsPage {
  id: string
  scope: string
  title: string
  search?: string
  rows: SettingsRow[]
}
export async function androidOpenSettingsPage(page: AndroidSettingsPage, change: (id: string, value?: unknown) => void): Promise<void> {
  await call('settingsPage', page, change)
}
export async function androidUpdateSettingsPage(page: AndroidSettingsPage): Promise<boolean> {
  return await call('updateSettingsPage', page) === true
}
export async function androidDismissSettingsPage(id: string): Promise<void> {
  try { await call('dismissSettingsPage', { id }) } catch { /* Navigation may have already closed the originating document. */ }
}

export async function androidSettingsFiles(multiple: boolean): Promise<{ name: string; type: string; data: string }[]> {
  return await call('settingsFiles', { multiple }) as { name: string; type: string; data: string }[]
}

export interface AndroidSharedFiles {
  id: string
  files: { name: string; type: string; size: number }[]
}

export async function androidPendingShare(): Promise<AndroidSharedFiles | null> {
  return await call('pendingShare') as AndroidSharedFiles | null
}

/** Bound each bridge message rather than base64-encoding a whole shared file. */
export async function androidReadShare(share: AndroidSharedFiles): Promise<File[]> {
  if (!share.files.length || share.files.length > 10 || share.files.reduce((total, file) => total + file.size, 0) > 32 * 1024 * 1024) {
    throw new Error('Share up to 10 files and 32 MiB in total.')
  }
  const files: File[] = []
  for (const [index, file] of share.files.entries()) {
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > 16 * 1024 * 1024) throw new Error('Shared files must be 16 MiB or less.')
    const parts: Uint8Array<ArrayBuffer>[] = []
    let offset = 0
    while (offset < file.size) {
      const data = await call('readShareFile', { id: share.id, index, offset })
      if (typeof data !== 'string') throw new Error('Could not read the shared file. Share it again from the source app.')
      const part = Uint8Array.from(atob(data), character => character.charCodeAt(0))
      if (!part.length || part.length > 64 * 1024 || offset + part.length > file.size) throw new Error('The shared file is incomplete.')
      parts.push(part)
      offset += part.length
    }
    files.push(new File(parts, file.name, { type: file.type }))
  }
  return files
}

export async function androidFinishShare(id: string): Promise<void> {
  if (await call('finishShare', { id }) !== true) throw new Error('Could not clear the shared files.')
}
