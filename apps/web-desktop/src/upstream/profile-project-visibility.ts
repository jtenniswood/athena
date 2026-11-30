import { browserPreference, browserPreferenceAtom } from '../platform/preferences'

export const $browserProfileProjectVisibility = browserPreferenceAtom('profileProjectVisibility')
export const $browserCombinedProfiles = browserPreferenceAtom('combinedProfiles')

export function browserProfileShowsProjects(visibility: Record<string, boolean>, profile: string, fallback: boolean): boolean {
  return Object.hasOwn(visibility, profile) ? visibility[profile] : fallback
}

export function setBrowserProfileProjectsVisible(profile: string, visible: boolean): void {
  const preference = browserPreference('profileProjectVisibility')
  const previous = preference.read()
  if (previous[profile] !== visible) preference.write({ ...previous, [profile]: visible })
}

export function resetBrowserProfileProjects(): void {
  browserPreference('profileProjectVisibility').write({})
}
