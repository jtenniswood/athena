export interface BrowserPaneContribution {
  id: string
  data?: unknown
}

const BOTS_PANE_ID = 'hermes-bots:pane'
const CHROME_OWNED_PANES = new Set(['workspace', 'sessions', BOTS_PANE_ID, 'terminal'])

/** Athena's conversation and navigation surfaces never become tool panels. */
export function isBrowserToolPane(id: string): boolean {
  return !CHROME_OWNED_PANES.has(id)
}

/** Keep sidebar actions and upstream workspace projection on one pane policy. */
export function browserPaneComposition<T extends BrowserPaneContribution>(panes: readonly T[]) {
  const toolbarPanes = panes.filter(pane => isBrowserToolPane(pane.id))
  const workspacePanelIds = new Set(toolbarPanes.filter(pane =>
    (pane.data as { placement?: string } | undefined)?.placement !== 'main'
  ).map(pane => pane.id))
  return { bots: panes.find(pane => pane.id === BOTS_PANE_ID), toolbarPanes, workspacePanelIds }
}
