import { browserPreference, useBrowserPreference } from '../platform/preferences'
import { DropdownMenuItem } from '../upstream/browser-api'

export const useHiddenProfileGroups = () => useBrowserPreference('hiddenProfileGroups')

export function BrowserHideProfileItem({ profile }: { profile: string }) {
  return <DropdownMenuItem onSelect={() => {
    const preference = browserPreference('hiddenProfileGroups')
    preference.write([...new Set([...preference.read(), profile])])
  }}>Hide profile</DropdownMenuItem>
}

export function restoreHiddenProfileGroups(): void {
  browserPreference('hiddenProfileGroups').write([])
}
