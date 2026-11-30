import { hermesApi } from '@/api/client'
import { getSession } from '@/api/sessions'
import { isUnroutedRestPath } from '@/lib/gateway-rpc'
import { purgeInFlightTurnJournals } from '@/lib/inflight-turn-journal'
import { $gatewayState, $selectedStoredSessionId } from '@/store/session'
import { $openStoredSessionIds, $workingSessionIds } from '@/store/session-states'
import { forgetSessionUnread } from '@/store/session-unread'
import { $archivedSessions, listEveryArchivedSession } from '@/store/sidebar-archive'
import { dropTranscriptTailEverywhere } from '@/store/transcript-tail-cache'
import type { SessionInfo } from '@/types/hermes'
import { randomUuid, type SessionMutationSnapshot } from '../../../shared/src/session-http-mutations'
import { WEB_CONNECTION_ID } from '../platform/connection'
import { browserPreferenceAccountId, readBrowserPreferenceAccount, subscribePreferenceSync } from '../platform/preference-sync'

export const archiveRetentionOptions = [0, 30, 14, 7, 3] as const
type RetentionDays = typeof archiveRetentionOptions[number]
type Observation = { since: number; revision: number; generation: number }
const dayMs = 24 * 60 * 60 * 1000
const scanIntervalMs = 15 * 60 * 1000
const settingsPrefix = 'athena.archive-retention.'
const ledgerPrefix = 'athena.archive-observations.'
const settingsChanged = 'athena:archive-retention-changed'
const chatsDeleted = 'athena:archived-chats-deleted'

function storedPolicy(account: string): string {
  try { return localStorage.getItem(settingsPrefix + account) ?? '' }
  catch { return '' }
}

function retentionDays(policy: string): RetentionDays {
  const days = Number(policy.split(':')[0])
  return archiveRetentionOptions.find(option => option === days) ?? 0
}

export function readArchiveRetention(): RetentionDays {
  const account = browserPreferenceAccountId()
  return account ? retentionDays(storedPolicy(account)) : 0
}

export function saveArchiveRetention(account: string, days: RetentionDays) {
  if (browserPreferenceAccountId() !== account) throw new Error('The signed-in account changed.')
  if (days) localStorage.setItem(settingsPrefix + account, `${days}:${randomUuid()}`)
  else {
    localStorage.removeItem(settingsPrefix + account)
    localStorage.removeItem(ledgerPrefix + account)
  }
  window.dispatchEvent(new Event(settingsChanged))
}

export function subscribeArchiveRetention(listener: () => void) {
  const stopAccount = subscribePreferenceSync(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(settingsPrefix)) listener()
  }
  window.addEventListener(settingsChanged, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    stopAccount()
    window.removeEventListener(settingsChanged, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function subscribeArchivedChatCleanup(listener: () => void) {
  window.addEventListener(chatsDeleted, listener)
  return () => window.removeEventListener(chatsDeleted, listener)
}

function readObservations(key: string): Record<string, Observation> {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* Start a new retention period if the observations are unavailable. */ }
  return {}
}

function eligibleArchive(session: SessionInfo) {
  return Boolean(session.archived) && !session.pinned && !session.hidden
}

function isOpen(session: SessionInfo) {
  return [session.id, ...(session._lineage_ids ?? []), session._lineage_root_id].some(id => id &&
    ($selectedStoredSessionId.get() === id || $openStoredSessionIds.get().has(id) || $workingSessionIds.get().includes(id)))
}

function isObservation(value: Observation | undefined, now: number): value is Observation {
  return Boolean(value && Number.isSafeInteger(value.since) && value.since > 0 && value.since <= now &&
    Number.isSafeInteger(value.revision) && value.revision >= 0 &&
    Number.isSafeInteger(value.generation) && value.generation >= 0)
}

async function scanArchivedChats(
  account: string, days: RetentionDays, canContinue: () => boolean, stillConfigured: () => boolean
) {
  const sessions = await listEveryArchivedSession()
  if (!canContinue()) return
  const ledgerKey = ledgerPrefix + account
  const previous = readObservations(ledgerKey)
  const observations: Record<string, Observation> = {}
  const now = Date.now()
  const candidates = sessions.flatMap(session => {
    const profile = session.profile?.trim()
    if (!profile || !eligibleArchive(session) || (session.connection_id && session.connection_id !== WEB_CONNECTION_ID)) return []
    const key = JSON.stringify([profile, session.id])
    const observed = previous[key]
    if (isObservation(observed, now)) observations[key] = observed
    return [{ key, profile, session }]
  })

  let deleted = false
  let verifiedAccount = false
  try {
    for (const { key, profile, session } of candidates) {
      if (!canContinue()) break
      const observed = observations[key]
      if (observed && (now - observed.since < days * dayMs || session.is_active || session.scheduler_owned || isOpen(session))) continue
      const scope = { profile, connectionId: WEB_CONNECTION_ID }
      const path = `/api/sessions/${encodeURIComponent(session.id)}`
      const query = new URLSearchParams({ profile })
      // Hermes does not record archive time. Remember when Athena first saw
      // this archived revision, and start over if the revision changes.
      let snapshot: SessionMutationSnapshot
      try {
        snapshot = await hermesApi<SessionMutationSnapshot>({ ...scope, path: `${path}/mutation-snapshot?${query}` })
      } catch (error) {
        if (isUnroutedRestPath(error)) break
        continue
      }
      const { runtime_revision: revision, runtime_generation: generation } = snapshot
      if (!snapshot.exists || snapshot.session_id !== session.id ||
        !Number.isSafeInteger(revision) || revision < 0 || generation === null ||
        !Number.isSafeInteger(generation) || generation < 0) continue
      if (observed?.revision !== revision || observed.generation !== generation) {
        observations[key] = { since: Date.now(), revision, generation }
        continue
      }

      if (!verifiedAccount) {
        if (await readBrowserPreferenceAccount() !== account) break
        verifiedAccount = true
      }
      try {
        // Read the archive flag after capturing the revision used by DELETE.
        // A restore after this read conflicts with the gateway's revision check.
        const detail = await getSession(session.id, scope)
        if (detail.id !== session.id || detail.profile !== profile || !eligibleArchive(detail)) {
          delete observations[key]
          continue
        }
        if (detail.scheduler_owned || !canContinue() || isOpen(session)) continue
        query.set('request_id', randomUuid())
        query.set('expected_revision', String(revision))
        query.set('expected_generation', String(generation))
        const receipt = await hermesApi<{ ok: boolean; deleted_ids?: string[] }>({ ...scope, method: 'DELETE', path: `${path}?${query}` })
        if (!receipt.ok) continue

        deleted = true
        delete observations[key]
        const ids = [...new Set([session.id, session._lineage_root_id, ...(session._lineage_ids ?? []), ...(receipt.deleted_ids ?? [])])]
        $archivedSessions.set($archivedSessions.get().filter(row => row.profile !== profile || !ids.includes(row.id)))
        forgetSessionUnread(ids, profile)
        purgeInFlightTurnJournals(ids)
        for (const id of ids) if (id) dropTranscriptTailEverywhere(id)
      } catch { /* A failed read, conflict or delete can be checked again at the next scan. */ }
    }
  } finally {
    if (deleted) window.dispatchEvent(new Event(chatsDeleted))
    if (stillConfigured()) localStorage.setItem(ledgerKey, JSON.stringify(observations))
  }
}

export function installArchiveRetention() {
  let installed = true
  let scanning = false
  let nextScan = 0
  let lastPolicy = ''
  const scan = () => {
    const account = browserPreferenceAccountId()
    const policy = account ? storedPolicy(account) : ''
    const days = retentionDays(policy)
    if (lastPolicy !== policy) { lastPolicy = policy; nextScan = 0 }
    const stillConfigured = () => installed && browserPreferenceAccountId() === account && storedPolicy(account ?? '') === policy
    const canContinue = () => stillConfigured() && !document.hidden && $gatewayState.get() === 'open'
    if (!account || !days || scanning || Date.now() < nextScan || !canContinue()) return
    scanning = true
    const work = () => scanArchivedChats(account, days, canContinue, stillConfigured)
    const result = navigator.locks
      ? navigator.locks.request(ledgerPrefix + account, { ifAvailable: true }, lock => lock ? work() : undefined)
      : work()
    void result.catch(() => { /* Storage or the gateway is unavailable. */ }).finally(() => {
      scanning = false
      if (lastPolicy === policy) nextScan = Date.now() + scanIntervalMs
      else scan()
    })
  }

  const stopSettings = subscribeArchiveRetention(scan)
  const stopGateway = $gatewayState.listen(scan)
  const timer = window.setInterval(scan, 60_000)
  document.addEventListener('visibilitychange', scan)
  scan()
  return () => {
    installed = false
    stopSettings()
    stopGateway()
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', scan)
  }
}
