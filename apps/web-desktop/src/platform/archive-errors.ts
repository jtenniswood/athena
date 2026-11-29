import type { HermesApiRequest } from '../upstream/types'

export class ArchiveOwnerUnavailableError extends Error {
  constructor(reason: string, cause: Error) {
    super(`Hermes could not reach the gateway that owns this chat. Check the control socket or use the gateway’s Webapp listener. (${reason})`, { cause })
  }
}

export function archiveOwnerError(request: HermesApiRequest, error: unknown): ArchiveOwnerUnavailableError | undefined {
  if (request.method !== 'PATCH' || !/^\/api\/sessions\/[^/?]+(?:\?|$)/.test(request.path) ||
    !request.body || typeof request.body !== 'object' || !('archived' in request.body) ||
    typeof request.body.archived !== 'boolean' || !(error instanceof Error) || !error.message.startsWith('503:')) return

  try {
    const detail: unknown = JSON.parse(error.message.slice(4))?.detail
    const reason = typeof detail === 'string' && /^owner_unavailable: (unsafe_control_(?:path|permissions)):/.exec(detail)?.[1]
    if (reason) return new ArchiveOwnerUnavailableError(reason, error)
  } catch { /* Proxy-generated 503 responses retain their original error. */ }
}
