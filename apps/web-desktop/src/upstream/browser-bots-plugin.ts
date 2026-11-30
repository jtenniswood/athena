import { useStore } from '@nanostores/react'
import { $pluginRecords, setPluginEnabled, type PluginRecord } from '@/contrib/plugins-store'
import { ID } from '@/plugins/hermes-bots/shared'

export function useBrowserBotsPlugin() {
  const plugin = useStore($pluginRecords)[ID] as PluginRecord | undefined
  return {
    status: plugin?.status ?? 'loading',
    error: plugin?.error,
    async retry() {
      if (plugin?.status !== 'disabled') await setPluginEnabled(ID, false)
      await setPluginEnabled(ID, true)
    }
  }
}
