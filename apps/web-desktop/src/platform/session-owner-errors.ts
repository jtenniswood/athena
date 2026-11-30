import type { HermesApiRequest } from '../upstream/types'

export class SessionOwnerUnavailableError extends Error {
  constructor(reason: string, cause: Error) {
    super(`Hermes could not reach the gateway that owns this chat. Check the control socket or use the gateway’s Webapp listener. (${reason})`, { cause })
  }
}

export function sessionOwnerError(request: HermesApiRequest, error: unknown): SessionOwnerUnavailableError | undefined {
  if (!/^\/api\/sessions\/[^/?]+(?:\?|$)/.test(request.path) || !(error instanceof Error) || !error.message.startsWith('503:')) return

  const body = request.body
  const changesArchive = request.method === 'PATCH' && body && typeof body === 'object' &&
    'archived' in body && typeof body.archived === 'boolean'
  if (request.method !== 'DELETE' && !changesArchive) return

  try {
    const detail: unknown = JSON.parse(error.message.slice(4))?.detail
    const reason = typeof detail === 'string' && /^owner_unavailable: (unsafe_control_(?:path|permissions)):/.exec(detail)?.[1]
    if (reason) return new SessionOwnerUnavailableError(reason, error)
  } catch { /* Proxy-generated 503 responses retain their original error. */ }
}
