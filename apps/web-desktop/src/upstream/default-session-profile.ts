import { $activeGatewayProfile, $newChatRoute, $profileOrder, $profiles, $showAllProfiles, ensureGatewayAgent, ensureGatewayProfile, captureNewChatSource, pinLegacyNewChatProfile, pinNewChatProfile, sortByProfileOrder, type AgentProfileRoute } from '@/store/profile'
import { WEB_CONNECTION_ID } from '../platform/connection'
import { readHiddenProfiles } from '../experience/browser-preferences'
import { reportActionFailure } from '../experience/action-errors'

/** Generic creation in All profiles uses the first enabled profile in rail order. */
export function defaultNewSessionTarget(): { profile: string; route: AgentProfileRoute } | null {
  if (!$showAllProfiles.get()) return null
  const profiles = $profiles.get()
  const order = $profileOrder.get()
  const defaultProfile = profiles.find(profile => profile.is_default)
  const ordered = sortByProfileOrder(profiles, defaultProfile && !order.includes(defaultProfile.name) ? [defaultProfile.name, ...order] : order)
  const hidden = readHiddenProfiles()
  const first = ordered.find(profile => !hidden.includes(profile.name))
  if (!first) return null
  return { profile: first.name, route: { connectionId: WEB_CONNECTION_ID, profile: first.name } }
}

/** Capture the preferred owner before starting a new draft. */
export function prepareDefaultNewSession(): void {
  const target = defaultNewSessionTarget()
  if (!target) {
    // An ordinary new session must release a previous draft's explicit owner.
    pinNewChatProfile($activeGatewayProfile.get())
    return
  }
  prepareNewSessionFor(target)
}

/** Capture an explicit owner before opening a new session from an upstream action. */
export function prepareNewSessionFor(
  target: { profile: string; route: AgentProfileRoute | null },
  onOpened?: () => void
): void {
  if (target.route) {
    pinNewChatProfile(target.profile)
    $newChatRoute.set(target.route)
    captureNewChatSource(target.route.connectionId)
  } else {
    pinLegacyNewChatProfile(target.profile)
  }

  const activation = target.route
    ? ensureGatewayAgent(target.route.connectionId, target.profile)
    : ensureGatewayProfile(target.profile, { forceLegacyRoute: true })
  void activation.then(onOpened).catch(() => {
    reportActionFailure('Could not open the profile for this session.')
  })
}
