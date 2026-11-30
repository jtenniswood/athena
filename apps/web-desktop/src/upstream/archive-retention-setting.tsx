import { useState, useSyncExternalStore } from 'react'
import { ListRow } from '@/app/settings/primitives'
import { browserPreferenceAccountId } from '../platform/preference-sync'
import { archiveRetentionOptions, readArchiveRetention, saveArchiveRetention, subscribeArchiveRetention } from './archive-retention'

export function ArchiveRetentionSetting() {
  const account = useSyncExternalStore(subscribeArchiveRetention, browserPreferenceAccountId)
  const days = useSyncExternalStore(subscribeArchiveRetention, readArchiveRetention)
  const [failed, setFailed] = useState(false)
  return <ListRow
    title="Auto-delete archived chats"
    description="The timer starts when this device first sees an unpinned chat in the sidebar archive. Athena permanently deletes it when time is up and the app is in use and connected."
    action={<div>
      <select aria-label="Auto-delete archived chats" disabled={!account} value={days} onChange={event => {
        const selected = archiveRetentionOptions.find(option => option === Number(event.currentTarget.value))
        if (!account || selected === undefined) return
        try { saveArchiveRetention(account, selected); setFailed(false) }
        catch { setFailed(true) }
      }}>
        {archiveRetentionOptions.map(option => <option key={option} value={option}>{option ? `${option} days` : 'Off'}</option>)}
      </select>
      {failed && <p role="alert">Could not save the retention setting.</p>}
    </div>}
  />
}
