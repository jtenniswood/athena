import { useState } from 'react'
import { Button } from '../upstream/browser-api'
import { useBrowserBotsPlugin } from '../upstream/browser-bots-plugin'

export function BrowserBotsFallback() {
  const { status, error, retry } = useBrowserBotsPlugin()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(false)

  if (status === 'loading') return <p className="browser-empty" role="status">Loading Bots…</p>

  const disabled = status === 'disabled'
  const message = disabled ? 'Bot Mode is disabled.' : error || 'The Bots roster could not load.'
  return <div className="browser-empty" role="status">
    <p>{failure ? 'Bot Mode could not start. Try again.' : message}</p>
    <Button type="button" className="mt-2" disabled={busy} onClick={async () => {
      setBusy(true)
      setFailure(false)
      try { await retry() } catch { setFailure(true) } finally { setBusy(false) }
    }}>
      {busy ? 'Starting…' : disabled ? 'Enable Bots' : 'Retry Bots'}
    </Button>
  </div>
}
