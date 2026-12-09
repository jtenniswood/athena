import path from 'node:path'
import { replaceBrowserContract } from './contract'

export function useBrowserMessagingPresentation(source: string, root: string): string {
  const owner = JSON.stringify(path.join(root, 'src/experience/messaging'))
  return replaceBrowserContract(source, [
    ["import { DetailColumn, ListColumn, MasterDetail } from '../master-detail'", `import { BrowserMessagingDetail as DetailColumn, BrowserMessagingList as ListColumn, BrowserMessagingLayout as MasterDetail, BrowserMessagingShell as PageSearchShell } from ${owner}`],
    ["import { PageSearchShell, PageStickyControls } from '../page-search-shell'\n", "import { PageStickyControls } from '../page-search-shell'\n"],
    ['              <ListColumn>', '              <ListColumn empty={visiblePlatforms.length === 0}>'],
    ['      onClick={onSelect}\n      type="button"', '      data-browser-messaging-platform={platform.id}\n      aria-current={active ? \'true\' : undefined}\n      onClick={onSelect}\n      type="button"'],
    ['        <span className="truncate text-[length:var(--conversation-text-font-size)] font-normal">{platform.name}</span>', '<span className="browser-messaging-platform-label"><span>{platform.name}</span><span>{stateLabel(platform.state, t.messaging)}</span></span>'],
    ['            onClick={() => setShowAdvanced(value => !value)}', '            aria-expanded={showAdvanced}\n            onClick={() => setShowAdvanced(value => !value)}']
  ])
}

export function useBrowserStylesheetOwner(source: string): string {
  // entry.ts loads web.css, which already imports the complete renderer stylesheet.
  // A second Tailwind compilation loads later and overrides responsive utilities.
  const before = "import './styles.css'\n"
  if (source.split(before).length !== 2) throw new Error('Browser renderer stylesheet import changed')
  return source.replace(before, '')
}

export function useBrowserErrorFallback(source: string, root: string): string {
  const start = source.indexOf('function RootErrorFallback({ error, reset }: ErrorBoundaryFallbackProps) {')
  if (start < 0 || !source.slice(start).includes('t.errors.sendDiagnostics')) throw new Error('Browser error fallback boundary changed')
  const imports = [
    "import { Button } from '@/components/ui/button'\n",
    "import { ErrorState } from '@/components/ui/error-state'\n",
    "import { useI18n } from '@/i18n'\n",
    "import { requestSendDiagnostics } from '@/store/send-diagnostics'\n"
  ]
  let output = source.slice(0, start)
  for (const line of imports) output = output.replace(line, '')
  return `import { BrowserErrorFallback as RootErrorFallback } from ${JSON.stringify(path.join(root, 'src/experience/browser-error-fallback'))}\n` + output
}

/** Keep upstream boot/error/reconnect ownership; only adapt its loading visual. */
export function useBrowserConnectingVisual(source: string): string {
  const start = source.indexOf('function ConnectingOverlayView(')
  const end = source.indexOf('/**\n * Held until the app knows whether onboarding runs', start)
  if (start < 0 || end < 0 || !source.slice(start, end).includes('<DecodeText')) {
    throw new Error('Gateway connecting presentation changed')
  }
  return source.slice(0, start)
    .replace("import { DecodeText } from '@/components/ui/decode-text'\n", '')
    .replace("import { cn } from '@/lib/utils'\n", '')
    .replace("const TEXT = 'CONNECTING'\n", '') + `function ConnectingOverlayView({ onExit, phase }: ConnectingOverlayViewProps) {
  return (
    <div className="hermes-startup-loading athena-connecting-overlay" role="status" data-glass-opaque=""
      style={{ opacity: phase === 'overlay-out' || phase === 'gone' ? 0 : 1 }}>
      {onExit ? <SlowSetupStart onExit={onExit} /> : <>
        <img className="hermes-startup-logo" src="/athena.svg" width="64" height="64" alt="" aria-hidden="true" />
        <span className="hermes-startup-spinner" aria-hidden="true" />
        <span className="hermes-startup-label">Connecting to Hermes…</span>
      </>}
    </div>
  )
}

` + source.slice(end)
}

export function filterBrowserActivityToasts(source: string): string {
  const target = '      host.notify({'
  if (source.split(target).length !== 2 || !source.includes('`${label} has new activity`')) {
    throw new Error('Browser activity notification target changed')
  }
  // Keep unread tracking and explicit incoming-message alerts, but omit the
  // generic roster activity toast that adds no information to the browser UI.
  return source.replace(target, '      if (inbound) host.notify({')
}

// Suppress only the automatic desktop updater notice at its owner. Explicit
// update settings/actions and unrelated notifications keep their behavior.
export function omitBrowserDesktopUpdateNotice(source: string): string {
  const start = source.indexOf('export function maybeNotifyUpdateAvailable(')
  const end = source.indexOf('\n/**', start)
  if (start < 0 || end < 0) throw new Error('Browser update notice owner changed')
  return source.slice(0, start) + 'export function maybeNotifyUpdateAvailable(_status: DesktopUpdateStatus | null, _target: UpdateTarget = \'client\') {}\n' + source.slice(end)
}

export function useBrowserSetupHooks(source: string): string {
  // These are reviewed component roots, checked by the registry at build time.
  const pattern = /<div className="fixed inset-0 z-\(--z-setup\)[^"]*">\n(\s*)<div className=/g
  const matches = [...source.matchAll(pattern)]
  const expected = source.includes('function DesktopInstallOverlay') ? 3 : 1
  if (matches.length !== expected) throw new Error('Browser setup surface changed')
  return source.replace(pattern, (match, indent) => match.replace('<div ', '<div data-browser-overlay="setup" ').replace('\n' + indent + '<div ', '\n' + indent + '<div data-browser-overlay-card="setup" '))
}

export function keepBrowserOpenOnProviderMismatch(source: string): string {
  const before = `  writeCachedConfigured(false)
  patch({ configured: false, reason })`

  return replaceBrowserContract(source, [[before, `  // The gateway has a provider configured, but the selected runtime is unavailable.
  // Keep the chat accessible without recording an unverified runtime as ready.
  if (runtime.checksDisagree && !state.requested && !state.manual) {
    patch({ configured: true, reason })

    return false
  }

${before}`]])
}

export function omitBrowserDesktopTips(source: string): string {
  return replaceBrowserContract(source, [
    ["import { TipHost } from '@/components/tips'\n", ''],
    ["    {!isHudWindow() && !isBrowserWindow() && <TipHost />}\n", '']
  ])
}

/** Athena provides its own shell, including the built-in navigation. */
export function keepAthenaShell(source: string): string {
  const target = '  return enabled ? (forced ?? choice) !== false : forced === true'
  return replaceBrowserContract(source, [[target, '  return false']])
}

/** Keep the tab's profile filter independent of the conversation's hash owner. */
export function keepAthenaProfileRoute(source: string): string {
  const start = source.indexOf('function windowSearchOwner(')
  const open = 'export function sessionRouteOwnerForWindow('
  const clear = 'export function clearStaleBrowserProfileSearch('
  if (start < 0 || source.split(open).length !== 2 || source.split(clear).length !== 2) {
    throw new Error('Browser profile URL ownership changed')
  }
  const module = replaceBrowserContract(source.slice(0, start), [
    ["import { hostHas } from '@/lib/host-capabilities'\n", ''],
    ["import { windowConnectionOverride, windowProfileOverride } from '@/store/windows'\n", '']
  ])
  return module + `
export function sessionRouteOwnerForWindow(owner?: SessionRouteOwner | null): SessionRouteOwner | undefined {
  return normalizedOwner(owner) ?? undefined
}

export function clearStaleBrowserProfileSearch(_owner?: SessionRouteOwner | null): boolean {
  return false
}
`
}
