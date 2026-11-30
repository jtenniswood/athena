import { Codicon } from '@/components/ui/codicon'
import { useI18n } from '@/i18n'
import { requestProfileCreate } from '@/store/profile'
import { runImportProfileFlow } from '@/store/profile-share'
import type { BrowserAction } from '../experience/ui/action-surface'

export function useBrowserProfileMenuActions(): BrowserAction[] {
  const { t } = useI18n()
  return [
    { key: 'new-profile', label: t.profiles.newProfile, icon: <Codicon name="add" />, afterClose: true, run: requestProfileCreate },
    { key: 'import-profile', label: t.profiles.importProfile, icon: <Codicon name="cloud-download" />, afterClose: true, run: () => void runImportProfileFlow() }
  ]
}
