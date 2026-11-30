import { AndroidSharePicker } from './android-share'
import { useEffect, type ReactNode } from 'react'
import { BrowserLinkContextMenu } from '../experience/link-context-menu'
import { ContribWiring, WiredPane } from '@/app/contrib/wiring'
import { createPluginContext } from '@/contrib/plugin'
import { $pluginRecords } from '@/contrib/plugins-store'
import { ContribBoundary, ContribRender } from '@/contrib/react/boundary'
import { host } from '@hermes/plugin-sdk'
import { startFaceClock, stopFaceClock } from '@/plugins/hermes-bots/avatar'
import { migrateBotMeta } from '@/plugins/hermes-bots/data'
import { BOTS_LOCALES } from '@/plugins/hermes-bots/i18n'
import { getPluginCtx, ID, setPluginCtx } from '@/plugins/hermes-bots/shared'
import { useContributions } from '@/contrib/react/use-contributions'
import { navigateToWorkspacePage } from '@/app/routes'
import { SessionTileCloseConfirm } from '@/app/chat/session-tile'
import { browserPaneComposition } from '../experience/browser-pane-composition'
import type { BrowserHostPanel } from '../experience/contracts/host'
import type { BrowserNavigate } from '../experience/contracts/selection'
import { BrowserWorkspace } from './browser-workspace'
import { BrowserPageRoutes } from './browser-routes'
import { publishBrowserProfileRoster } from './profile-avatars'
import { useBrowserSettings } from './settings'

/** Mount engine contributions once; Athena supplies the product shell. */
export function BrowserEngineHost({ children }: { children: ReactNode }) {
  useEffect(() => {
    // Keep profile editing and avatars available while Bot Mode is disabled.
    const context = createPluginContext(ID)
    let disposeLocales: (() => void) | undefined
    const unsubscribePlugin = $pluginRecords.subscribe(records => {
      if (records[ID]?.status === 'loaded') {
        // The plugin now owns the shared context, locales and face clock.
        disposeLocales = undefined
      } else if (getPluginCtx() !== context) {
        setPluginCtx(context)
        disposeLocales = context.i18n.register(BOTS_LOCALES)
        startFaceClock()
      }
    })
    const metadata = migrateBotMeta(context.storage).catch(() => undefined)
    let loading: AbortController | undefined
    const unsubscribe = host.state.gateway.subscribe(state => {
      loading?.abort()
      if (state !== 'open') return
      const controller = new AbortController()
      loading = controller
      void metadata.then(() => {
        if (!controller.signal.aborted) return publishBrowserProfileRoster(controller.signal)
      })
    })
    return () => {
      loading?.abort()
      unsubscribe()
      unsubscribePlugin()
      if (getPluginCtx() === context) {
        stopFaceClock()
        disposeLocales?.()
        setPluginCtx(null)
      }
    }
  }, [])
  return <ContribWiring>{children}<AndroidSharePicker /><BrowserLinkContextMenu /><SessionTileCloseConfirm /></ContribWiring>
}

export function BrowserSessionsSurface() { return <WiredPane part="sidebar" /> }
export function BrowserStatusSurface() { return <WiredPane part="statusbar" /> }
export function BrowserPageSurface() {
  return <BrowserPageRoutes><WiredPane part="chatRoutes" /></BrowserPageRoutes>
}

export function BrowserBotsSurface({ fallback }: { fallback: ReactNode }) {
  const { bots } = browserPaneComposition(useContributions('panes'))
  return bots?.render ? <ContribBoundary id={bots.id}><ContribRender render={bots.render} /></ContribBoundary> : fallback
}

export function BrowserConversationSurface() {
  const { workspacePanelIds } = browserPaneComposition(useContributions('panes'))
  return <BrowserWorkspace panelIds={workspacePanelIds} />
}

/** Project pane commands without exposing renderer contribution objects. */
export function useBrowserHostPanels(): readonly BrowserHostPanel[] {
  const { toolbarPanes } = browserPaneComposition(useContributions('panes'))
  const { panels } = useBrowserSettings(toolbarPanes.map(pane => ({
    id: pane.id,
    collapsible: Boolean((pane.data as { collapsible?: boolean } | undefined)?.collapsible)
  })))
  return panels.map(panel => {
    const title = String(toolbarPanes.find(pane => pane.id === panel.id)?.title || panel.id).replaceAll('-', ' ').trim()
    return { ...panel, label: title ? title[0].toUpperCase() + title.slice(1) : panel.id }
  })
}

export function openBrowserPage(navigate: BrowserNavigate, path: string): void {
  navigateToWorkspacePage(navigate, path)
}
