import { notificationChatTitle, notificationSnippet } from './android-notification-content.mjs'

export const replyLifetimeMs = 60 * 60 * 1000

export function replyNotificationHeaders(req, origin, cookies = []) {
  const jar = new Map()
  for (const part of [...String(req.headers.cookie || '').split(';'), ...cookies.map(cookie => cookie.split(';')[0])]) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const name = part.slice(0, index).trim()
    // Keep the Hermes sign-in cookies in memory. The browser owns refresh-token rotation.
    if (/^(?:__Host-|__Secure-)?hermes_(?:session_(?:at|provider)|webapp_signin)(?:_[\w-]+)?$/.test(name)) {
      jar.set(name, part.slice(index + 1).trim())
    }
  }
  const url = new URL(origin)
  const token = req.headers['x-hermes-session-token']
  return {
    cookie: [...jar].filter(([, value]) => value).map(([name, value]) => name + '=' + value).join('; '),
    ...(typeof token === 'string' && token ? { Authorization: 'Bearer ' + token } : {}),
    'x-forwarded-host': url.host,
    'x-forwarded-proto': url.protocol.slice(0, -1)
  }
}

function replyText(message) {
  if (typeof message?.display_content === 'string') return message.display_content
  if (typeof message?.content === 'string') return message.content
  return ''
}

function savedReply(row, message, since) {
  const metadata = message?.display_metadata
  const note = message?.role === 'user' && Array.isArray(metadata?.completion_note) && metadata.completion_note.length > 0
  const text = notificationSnippet(replyText(message))
  const timestamp = message?.timestamp * 1000
  if (metadata?.notification_category === 'diagnostic' || !text || /^\[SILENT\]$/i.test(text) || !(timestamp >= since) ||
      ['hidden', 'failed_turn'].includes(message.display_kind) || message._compressed_summary ||
      message.tool_calls?.length || ['error', 'agent_error', 'content_filter', 'length'].includes(message.finish_reason) ||
      (!note && (message.role !== 'assistant' || message.display_kind === 'internal_notification'))) {
    return null
  }
  const replyId = message.message_uid || message.id
  if (!replyId) return null
  return {
    replyId, rowId: String(message.row_id ?? message.id ?? replyId), timestamp,
    chatTitle: notificationChatTitle(row.title), body: text
  }
}

export async function scanRecentReplies({ target, headers, request, since, signal, profile: scope = 'all', allUnread = false, shouldInspect, onInspected, onReply }) {
  const read = async path => {
    const response = await request(target + path, {
      headers, redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(6000)])
    })
    if (response.status === 401 || response.status === 403) return null
    if (!response.ok) throw new Error('Hermes could not read recent chats')
    return response.json()
  }
  const limit = 100
  for (let offset = 0; !signal.aborted; offset += limit) {
    const query = new URLSearchParams({ profile: scope, order: 'recent', limit: String(limit), min_messages: '1', offset: String(offset) })
    const list = await read('/api/profiles/sessions?' + query)
    if (!list) return false
    if (!Array.isArray(list.sessions)) throw new Error('Hermes returned an invalid chat list')
    // Older gateways can omit page metadata. An echoed offset also prevents reading the first page repeatedly.
    if (offset && list.offset !== offset) break
    for (const row of list.sessions) {
      if (signal.aborted) break
      if (!row || typeof row.id !== 'string' || !row.id || typeof row.profile !== 'string' || !row.profile ||
          (scope !== 'all' && row.profile !== scope) || row.archived || row.hidden || !(row.last_active * 1000 >= since) ||
          (row.source === 'cron' && row.end_reason !== 'cron_complete')) continue
      if (!shouldInspect(row)) continue
      const pageSize = allUnread ? 32 : 4
      const query = new URLSearchParams({ profile: row.profile, order: 'latest', limit: String(pageSize), inline_images: 'false' })
      const replies = []
      let turnEnd = true
      let latest = true
      let inspected = false
      for (let offset = 0; !signal.aborted; offset += pageSize) {
        query.set('offset', String(offset))
        let page
        try { page = await read('/api/sessions/' + encodeURIComponent(row.id) + '/messages?' + query) }
        catch { break }
        if (!page) return false
        if (page.pagination?.order !== 'latest' || !Array.isArray(page.messages) ||
            (offset && page.pagination.offset !== offset)) break
        let reachedCutoff = false
        for (const message of page.messages.toReversed()) {
          if (!['assistant', 'user', 'tool'].includes(message?.role)) continue
          if (message.timestamp * 1000 < since || message.timestamp <= row.last_read_at) {
            reachedCutoff = true
            break
          }
          // Only the last transcript row of a turn can be its completed reply.
          // A scheduled completion note is a standalone result with the user role.
          if (turnEnd || message.role === 'user') {
            const reply = savedReply(row, message, since)
            if (reply) replies.push({ ...reply, latest })
          }
          latest = false
          turnEnd = message.role === 'user'
          if (!allUnread) break
        }
        if (!allUnread || reachedCutoff || page.messages.length < pageSize) {
          inspected = true
          break
        }
      }
      for (const reply of replies.reverse()) onReply(row, reply)
      if (inspected) onInspected(row)
    }
    // Hermes appends older pinned rows after the ordered page. Stop at the
    // last row of the ordered window once it falls outside the reply lifetime.
    const lastRecent = list.sessions[limit - 1]
    if (!lastRecent || (lastRecent.last_active || lastRecent.started_at) * 1000 < since ||
        list.offset !== offset || list.limit !== limit || !(list.total > offset + limit)) break
  }
  return true
}
