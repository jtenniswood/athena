import { createHash } from 'node:crypto'
import path from 'node:path'
import registry from '../compatibility-registry.json'
import { replaceBrowserContract } from './contract'
const contracts = registry.filter(entry => entry.sourceRoot === 'renderer' && entry.module && entry.sourceHash)
const storageScope = `\n  if (/^hermes\\.desktop\\.(?:layout|pane|sidebar|fileBrowser|rightRail|profileRail|terminal|statusbar|hiddenStrip|dismissedPanes|userPlaced)/.test(key)) key = 'hermes-web.browser.' + key\n`
export function useBrowserPinWrites(source: string, root: string): string {
  const start = source.indexOf('function writePin(')
  const end = source.indexOf('\n/**', start)
  if (start < 0 || end < 0) throw new Error('Browser pin write owner changed')
  const imports = JSON.stringify(path.join(root, 'src/upstream/browser-pin-writes'))
  const write = `let browserPreviousPinOrder: readonly string[] = []

function writePin(id: string, pinned: boolean, profile?: null | string): void {
  const restoreIndex = browserPreviousPinOrder.indexOf(id)
  const confirmed = unconfirmed.get(id)?.value ?? loadedRowFor(id)?.pinned ?? !pinned
  unconfirmed.set(id, { at: Date.now(), value: pinned })
  queueBrowserPinWrite(id, pinned, profile, confirmed, (value, failed) => {
    // Keep the confirmed value ahead of session pages issued before this write.
    unconfirmed.set(id, { at: Date.now(), value })
    if (failed) {
      pending.delete(id)
      if (value) mirrored.add(id)
      else mirrored.delete(id)
      // Mirror bookkeeping is settled before notifying the reconciliation owner.
      if (value) pinSession(id, restoreIndex < 0 ? undefined : restoreIndex)
      else unpinSession(id)
    }
    publishUnconfirmed()
  })
}
`
  const replacements = [
    ["import { setSessionPinnedRemote } from '@/hermes'", `import { hasBrowserPinWrite, queueBrowserPinWrite, resetBrowserPinWrites } from ${imports}`],
    [source.slice(start, end), write],
    ['    if (guard && guardKey) {', '    if (hasBrowserPinWrite(pinId) || hasBrowserPinWrite(row.id)) continue\n\n    if (guard && guardKey) {'],
    ['void writePin(id, false, profileFor(id)).catch(() => {})', 'writePin(id, false, profileFor(id))'],
    [`void writePin(id, true, row.profile).catch(() => {
      // Let a later reconcile retry the mirror.
      mirrored.delete(id)
      pending.add(id)
    })`, 'writePin(id, true, row.profile)'],
    ['$pinnedSessionIds.listen(reconcile)', `$pinnedSessionIds.listen((_ids, previous) => {
    // Capture the removed pin's position before reconciliation queues its unpin.
    browserPreviousPinOrder = previous ?? []
    reconcile()
  })`],
    ['export function resetSessionPinMirror(): void {', 'export function resetSessionPinMirror(): void {\n  browserPreviousPinOrder = []\n  resetBrowserPinWrites()']
  ]
  let output = source
  for (const [before, after] of replacements) {
    if (output.split(before).length !== 2) throw new Error('Browser pin reconciliation contract changed')
    output = output.replace(before, after)
  }
  return output
}

export function useBrowserOpenSessionOwner(source: string, root: string): string {
  const target = 'export function openSession('
  if (source.split(target).length !== 2) throw new Error('Browser session entry point changed')
  const owner = JSON.stringify(path.join(root, 'src/upstream/selection-owner'))
  return `import { runBrowserSessionSelection } from ${owner}\n` + source.replace(target, 'function openEngineSession(') + `
export function openSession(
  storedSessionId: string,
  navigate: OpenSessionNavigate,
  intent: OpenSessionIntent = 'in-place',
  workspaceScope: OpenSessionWorkspaceScope = { workspaceMode: 'sessions' }
): void {
  if (!storedSessionId) return
  const bot = workspaceScope.workspaceMode === 'bots'
  // Browser navigation has one conversation surface, including palette/refs.
  const browserIntent = !bot && ['stack', 'tab', 'window'].includes(intent) ? 'in-place' : intent
  const select = () => openEngineSession(storedSessionId, navigate, browserIntent, workspaceScope)
  // Bot activation owns its existing generation and must not cancel itself.
  if (bot) select()
  else runBrowserSessionSelection(select)
}
`
}

export function useBrowserFreshSessionOwner(source: string, root: string): string {
  const start = '    (options: boolean | FreshSessionDraftOptions = false) => {'
  const end = '      setFreshDraftReady(true)\n    },'
  if (source.split(start).length !== 2 || source.split(end).length !== 2) throw new Error('Browser fresh-session owner changed')
  const owner = JSON.stringify(path.join(root, 'src/upstream/selection-owner'))
  return `import { runBrowserSessionSelection } from ${owner}\n` + source
    .replace(start, start.replace('=> {', '=> runBrowserSessionSelection(() => {'))
    .replace(end, end.replace('    },', '    }),'))
}

export function useBrowserDefaultSessionProfile(source: string, root: string): string {
  const owner = JSON.stringify(path.join(root, 'src/upstream/default-session-profile'))
  const targets = [
    ['    startFreshSession: startFreshSessionDraft,', '    startFreshSession: () => { prepareDefaultNewSession(); startFreshSessionDraft() },'],
    ['    onNewSessionInWorkspace: (path, owner) => startSessionInWorkspace(path, { owner }),', '    onNewSessionInWorkspace: (path, owner) => { if (!owner) prepareDefaultNewSession(); startSessionInWorkspace(path, { owner }) },']
  ]
  for (const [target, replacement] of targets) {
    if (source.split(target).length !== 2) throw new Error('Browser default new-session profile entry point changed')
    source = source.replace(target, replacement)
  }
  return `import { prepareDefaultNewSession } from ${owner}\n` + source
}

export function keepBrowserWorkspaceRoute(source: string, root: string): string {
  const target = "import { Navigate, Route, Routes, useLocation, useParams } from 'react-router'"
  if (source.split(target).length !== 2) throw new Error('Browser workspace routes changed')
  const owner = JSON.stringify(path.join(root, 'src/upstream/browser-routes'))
  return source.replace(target, `import { Navigate, Route, useLocation, useParams } from 'react-router'\nimport { BrowserWorkspaceRoutes as Routes } from ${owner}`)
}

export function useBrowserOverlayFocusOwner(source: string, root: string): string {
  const start = '}: OverlayViewProps) {', element = '    <div\n      className={cn('
  if (source.split(start).length !== 2 || source.split(element).length !== 2) throw new Error('Browser overlay focus owner changed')
  const owner = JSON.stringify(path.join(root, 'src/experience/ui/overlay-focus'))
  const embedded = JSON.stringify(path.join(root, 'src/experience/settings/embedded-overlay'))
  return `import { useSettingsEmbeddedOverlay, BrowserSettingsEmbeddedContent } from ${embedded}\nimport { useBrowserOverlayFocus } from ${owner}\n` + source
    .replace('export function OverlayView({', 'function BrowserStandaloneOverlayView({')
    .concat('\nexport function OverlayView(props: OverlayViewProps) {\n  const embedded = useSettingsEmbeddedOverlay()\n  return embedded ? <BrowserSettingsEmbeddedContent>{props.children}</BrowserSettingsEmbeddedContent> : <BrowserStandaloneOverlayView {...props} />\n}\n')
    .replace(start, start + '\n  const browserOverlayRef = useBrowserOverlayFocus()')
    .replace(element, '    <div\n      ref={browserOverlayRef}\n      tabIndex={-1}\n      className={cn(')
}

export function respectBrowserOverlayFocusReturn(source: string, root: string): string {
  const target = '    if (!inputDisabled && paneVisible && !floating) {'
  if (source.split(target).length !== 2) throw new Error('Browser composer autofocus owner changed')
  const owner = JSON.stringify(path.join(root, 'src/experience/ui/overlay-focus'))
  return `import { browserOverlayOwnsReturnedFocus, browserShouldSkipAutomaticComposerFocus } from ${owner}\n` + source
    .replace(target, '    if (!inputDisabled && paneVisible && !floating && !browserOverlayOwnsReturnedFocus() && !browserShouldSkipAutomaticComposerFocus()) {')
}

export function useBrowserDirectResumeOwner(source: string): string {
  const target = '    resumeStoredSession: resumeSession,'
  if (source.split(target).length !== 2) throw new Error('Browser direct resume owner changed')
  // Navigate first, so the route-resume owner cannot restore the previous route
  // while a typed /resume command loads its chosen conversation.
  return source.replace(target, '    resumeStoredSession: id => openSession(id, navigate),')
}

export function scopeBrowserStorage(source: string): string {
  const original = source.split(storageScope).join('')
  const contract = contracts.find(item => item.module === 'lib/storage.ts')!
  if (createHash('sha256').update(original).digest('hex') !== contract.sourceHash) throw new Error('Browser storage scope no longer matches upstream')
  const targets = ['export function readKey(key: string): null | string {', 'export function writeKey(\n  key: string,\n  value: null | string,\n  { isDefault = false, provisional = false }: WriteOptions = {}\n) {']
  let output = original
  for (const target of targets) {
    if (output.split(target).length !== 2) throw new Error('Browser storage scope no longer matches upstream')
    output = output.replace(target, target + storageScope)
  }
  if (source !== original && source !== output) throw new Error('Browser storage scope was partially modified')
  return output
}

export function filterBrowserNarrowNavigation(source: string, root: string): string {
  const before = 'panes.filter(p => paneChrome(p).collapsible && inTree.has(p.id)'
  const after = 'panes.filter(p => isBrowserToolPane(p.id) && paneChrome(p).collapsible && inTree.has(p.id)'
  const owner = `import { isBrowserToolPane } from ${JSON.stringify(path.join(root, 'src/experience/browser-pane-composition'))}\n`
  const headerTarget = '          {/* Zone-mates share the overlay'
  const closeHeader = `          <div className="browser-overlay-title">
            <span>{revealed.title ?? revealed.id}</span>
            <button aria-label={\`Close \${revealed.title ?? revealed.id} panel\`} onClick={() => { setReveal(null); closeTabPane(revealed.id) }}>×</button>
          </div>
`
  const replacements = [
    [before, after],
    ['import { $hiddenTreePanes, $layoutTree, $narrowViewport }', 'import { $hiddenTreePanes, $layoutTree, $narrowViewport, closeTabPane }'],
    [headerTarget, closeHeader + headerTarget]
  ]
  let original = source.replace(owner, '')
  for (const [target, replacement] of replacements) original = original.replace(replacement, target)
  const contract = contracts.find(item => item.module?.endsWith('/narrow-overlays.tsx'))!
  if (createHash('sha256').update(original).digest('hex') !== contract.sourceHash) throw new Error('Browser narrow tool overlay contract changed')
  let output = original
  for (const [target, replacement] of replacements) {
    if (output.split(target).length !== 2) throw new Error('Browser narrow tool overlay target changed')
    output = output.replace(target, replacement)
  }
  output = owner + output
  if (source !== original && source !== output) throw new Error('Browser narrow tool overlay was partially modified')
  return output
}

export function closeBrowserWorkspacePanels(source: string): string {
  // Without a selected project the visibility binding already reads false,
  // so calling the owner's closer cannot emit another false notification.
  // Explicit browser Close must also hide a manually revealed empty panel.
  const before = 'export function closeTreePane(paneId: string) {\n  const closer = paneClosers[paneId]\n\n  if (closer) {\n    closer()'
  const after = before + "\n    if (['files', 'review'].includes(paneId)) setTreePaneHidden(paneId, true)"
  const original = source.replace(after, before)
  const contract = contracts.find(item => item.module === 'components/pane-shell/tree/store.ts')!
  if (createHash('sha256').update(original).digest('hex') !== contract.sourceHash || original.split(before).length !== 2) throw new Error('Browser empty-panel close contract changed')
  return original.replace(before, after)
}

export function exportBrowserStatusbarItem(source: string): string {
  const before = 'const StatusbarItemView = memo(function StatusbarItemView('
  const after = 'export ' + before
  const original = source.replace(after, before)
  const contract = contracts.find(item => item.module === 'app/shell/statusbar-controls.tsx')!
  if (createHash('sha256').update(original).digest('hex') !== contract.sourceHash || original.split(before).length !== 2) throw new Error('Browser statusbar item contract changed')
  return original.replace(before, after)
}

export function useBrowserProjectDeleteOwner(source: string, root: string): string {
  const start = 'export async function deleteProject(id: string): Promise<void> {\n  const context = await activeProjectsContext(writableProjectProfile())'
  const request = `  await persistOrRollback(snap, async () => {
    applyPayload(
      await gatewayRequestOn<ProjectsPayload>(
        context.gateway,
        'projects.delete',
        projectParams({ id }, context.profile)
      )
    )
  })`
  let output = replaceBrowserContract(source, [
    [start, start + `
  const allProfiles = viewingAllProfiles()
  const deleteProfile = allProfiles
    ? await browserProjectOwnerProfile(context.gateway, id, $profiles.get().map(profile => profile.name))
    : context.profile
  if (!stillOnWritableProjectOwner(context) || viewingAllProfiles() !== allProfiles) {
    throw new Error('Active Hermes profile changed before deleting the project')
  }
  // Keep the row and its confirmation mounted until the server accepts deletion.
  const payload = await gatewayRequestOn<ProjectsPayload>(
    context.gateway, 'projects.delete', projectParams({ id }, deleteProfile)
  )
  if (!stillOnWritableProjectOwner(context) || viewingAllProfiles() !== allProfiles) {
    void refreshProjectTree()
    return
  }`],
    [request, `  // A sibling profile's project list must never replace the active cache.
  if (deleteProfile === context.profile) applyPayload(payload)`],
    ["// Optimistic: drop the project from the cached tree + list the instant it's\n// clicked (the entered-scope effect exits if you deleted the project you were\n// inside), reconciling from the server payload. A failed delete restores both.",
      '// Remove the cached project only after deletion succeeds so failures stay in the confirmation.']
  ])
  for (const signature of [
    `export async function updateProject(
  id: string,
  patch: { name?: string; color?: null | string; icon?: null | string }
): Promise<void> {`,
    `export async function addProjectFolder(
  id: string,
  path: string,
  opts: { label?: string; isPrimary?: boolean } = {}
): Promise<void> {`,
    'export async function setActiveProject(id: null | string): Promise<void> {'
  ]) {
    output = replaceBrowserContract(output, [[signature + '\n  const context = await activeProjectsContext(writableProjectProfile())',
      signature + '\n  const context = await browserProjectWriteContext(id)']])
  }
  output = replaceBrowserContract(output, [
    ['export async function renameProject(id: string, name: string): Promise<void> {', `async function browserProjectWriteContext(id: null | string): Promise<ActiveProjectsContext> {
  const context = await activeProjectsContext(writableProjectProfile())
  const allProfiles = viewingAllProfiles()
  const profile = allProfiles && id
    ? await browserProjectOwnerProfile(context.gateway, id, $profiles.get().map(profile => profile.name))
    : context.profile
  if (!stillOnWritableProjectOwner(context) || viewingAllProfiles() !== allProfiles) {
    throw new Error('Active Hermes profile changed before editing the project')
  }
  return { ...context, profile }
}

export async function renameProject(id: string, name: string): Promise<void> {`],
    ['  $activeProjectId.set(res.active_id ?? null)\n}\n\n// ── Project management dialog', '  if (stillOnWritableProjectOwner(context)) $activeProjectId.set(res.active_id ?? null)\n}\n\n// ── Project management dialog']
  ])
  const owner = JSON.stringify(path.join(root, 'src/upstream/project-owner'))
  return `import { browserProjectOwnerProfile } from ${owner}\n` + output
}

function sidebarSourceBlock(source: string, first: string, next: string): string {
  const start = source.indexOf(first)
  const end = source.indexOf(next, start + first.length)
  if (start < 0 || end < 0) throw new Error('Browser sidebar source block changed: ' + first)
  return source.slice(start, end)
}

export function filterBrowserSessionMenu(source: string, root: string): string {
  const target = 'function OptionCheckbox({ checked, onCheck, option }: { checked: boolean; onCheck: () => void; option: Option }) {'
  if (source.split(target).length !== 2) throw new Error('Browser session filter menu target changed')
  const archivedRow = `          <OptionCheckbox
            checked={showArchived}
            onCheck={() => setSidebarShowArchived(!showArchived)}
            option={{ id: 'archived', label: f.archived }}
          />

`
  const replacements: [string, string][] = [
    [
      "      {option.label}\n    </DropdownMenuCheckboxItem>",
      "      {option.id === 'archived' ? browserSidebarActionLabel('archived', option.label) : option.label}\n    </DropdownMenuCheckboxItem>"
    ],
    [
      '  const unreadIds = useStore($unreadFinishedSessionIds)',
      `  const unreadIds = useStore($unreadFinishedSessionIds)
  useBrowserSidebarShortcuts({
    archived: { run: () => setSidebarShowArchived(!showArchived) },
    read: { disabled: unreadIds.length === 0, run: markAllSessionsRead }
  })`
    ],
    [
      'function OptionGlyph({ option }: { option: Option }) {',
      `const OPTION_ICONS: Record<string, string> = { 'all-profiles': 'account', archived: 'archive' }

function OptionGlyph({ option }: { option: Option }) {`
    ],
    [
      "  return option.icon ? <Codicon className=\"text-(--ui-text-tertiary)\" name={option.icon} size=\"0.8125rem\" /> : null",
      "  const icon = option.icon || OPTION_ICONS[option.id]\n  return icon ? <Codicon className=\"text-(--ui-text-tertiary)\" name={icon} size=\"0.8125rem\" /> : null"
    ],
    ['<DropdownMenuSubTrigger>{f.show}</DropdownMenuSubTrigger>', '<DropdownMenuSubTrigger><Codicon name="eye" size="0.8125rem" />{f.show}</DropdownMenuSubTrigger>'],
    ['<DropdownMenuSubTrigger>{f.pullRequest}</DropdownMenuSubTrigger>', '<DropdownMenuSubTrigger><Codicon name="git-pull-request" size="0.8125rem" />{f.pullRequest}</DropdownMenuSubTrigger>'],
    ['<DropdownMenuItem onSelect={resetSidebarView}>{f.resetToDefaults}</DropdownMenuItem>', '<DropdownMenuItem onSelect={resetSidebarView}><Codicon name="refresh" size="0.8125rem" />{f.resetToDefaults}</DropdownMenuItem>'],
    ['            {foldCollapsed ? f.expandAll : f.collapseAll}', '            <Codicon name={foldCollapsed ? "expand-all" : "collapse-all"} size="0.8125rem" />\n            {foldCollapsed ? f.expandAll : f.collapseAll}'],
    ['          {t.sidebar.markAllRead}\n', '          <Codicon name="check-all" size="0.8125rem" />\n          {browserSidebarActionLabel(\'read\', t.sidebar.markAllRead)}\n'],
    ['        {foldIds.length > 0 && (', '        <BrowserRestoreProfilesItem />\n        {foldIds.length > 0 && (']
  ]
  let output = source
  for (const [before, after] of replacements) {
    if (output.split(before).length !== 2) throw new Error(`Browser session menu icon contract changed: ${before.slice(0, 48)}`)
    output = output.replace(before, after)
  }
  const hideDesktopOnlyRows = "\n  if (['card-rows', 'profile-rail', 'all-profiles'].includes(option.id)) return null\n"
  const owner = JSON.stringify(path.join(root, 'src/experience/sidebar-shortcuts'))
  const profilesOwner = JSON.stringify(path.join(root, 'src/experience/profile-list-visibility'))
  output = replaceBrowserContract(output, [
    ["  const grouping = useStore($sidebarGrouping)", "  const grouping = useStore($sidebarGrouping)\n  const combinedProfiles = useBrowserProfileGrouping()"],
    ['      <DropdownMenuContent align="start" className="min-w-52">', `      <DropdownMenuContent align="start" className="min-w-52">
        <DropdownMenuRadioGroup aria-label="Profile layout"
          value={combinedProfiles ? 'combined' : 'separate'}
          onValueChange={value => setBrowserProfilesCombined(value === 'combined')}>
          <DropdownMenuLabel>Profile layout</DropdownMenuLabel>
          <DropdownMenuRadioItem value="combined" onSelect={keepOpen}>Combined</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="separate" onSelect={keepOpen}>Separate</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />`],
    ["? projects.map(project => project.id)", "? combinedProfiles ? listGroupIds : projects.map(project => project.id)"],
    [sidebarSourceBlock(output, "  const GROUPING_OPTIONS", "  const ROW_META"), ""],
    [sidebarSourceBlock(output, "  const groupings =", "  const rowMetaOptions"), ""],
    [`function OptionRadio({ option }: { option: Option }) {
  return (
    <DropdownMenuRadioItem onSelect={keepOpen} value={option.id}>
      <OptionGlyph option={option} />
      {option.label}
    </DropdownMenuRadioItem>
  )
}

`, ""],
    [sidebarSourceBlock(output, "          <DropdownMenuSub>\n            <DropdownMenuSubTrigger hideChevron>", "          {showsAdvancedChrome"), `          {!combinedProfiles && <OptionCheckbox
            checked={grouping === 'project'}
            onCheck={() => setSidebarGrouping(grouping === 'project' ? 'none' : 'project')}
            option={{ icon: 'root-folder', id: 'show-projects', label: 'Show projects' }}
          />}
${archivedRow.replace('f.archived', "showArchived ? 'Hide archived' : 'Show archived'")}`],
    [archivedRow, ''],
    [sidebarSourceBlock(output, "  const STATUS_FILTERS:", "  const grouping"), ""],
    [sidebarSourceBlock(output, "          <DropdownMenuSub>\n            <DropdownMenuSubTrigger>{f.status}", "          {/* `gh`"), ""],
    ["import { sessionDotClassName } from '@/app/chat/session-status-dot'\n", ""],
    [sidebarSourceBlock(output, "          <DropdownMenuSub>\n            <DropdownMenuSubTrigger>{f.profile}", "          {/* Off by default:"), ""],
    ["  $sidebarProjectFilter,\n", ""],
    ["  toggleSidebarProjectFilter,\n", ""],
    ["  const projectFilter = useStore($sidebarProjectFilter)\n", ""],
    ["  $sidebarProfileFilter,\n", ""],
    ["  toggleSidebarProfileFilter,\n", ""],
    ["  const profileFilter = useStore($sidebarProfileFilter)\n", ""],
    ["  const narrowsByProfile = showAllProfiles && profileNames.length > 1\n", ""],
    ["  requestProfileCreate,\n", ""],
    ["import { runImportProfileFlow } from '@/store/profile-share'\n", ""],
    ["  $sidebarOrdering,\n", ""],
    ["  $sidebarStatusFilter,\n", ""],
    ["  setSidebarOrdering,\n", ""],
    ["  SIDEBAR_GROUPING_ORDER,\n", ""],
    ["  type SidebarGrouping,\n", ""],
    ["  type SidebarOrdering,\n", ""],
    ["import type { SessionStatusBucket } from '@/store/session-dot-state'\n", ""],
    ["  const ordering = useStore($sidebarOrdering)\n", ""],
    ["  const statusFilter = useStore($sidebarStatusFilter)\n", ""],
    ["  toggleSidebarRowMeta,\n  toggleSidebarStatusFilter\n", "  toggleSidebarRowMeta\n"],
    [`          {grouping === 'project' && (
            <OptionCheckbox
              checked={showAllSessions}
              onCheck={() => setSidebarShowAllSessions(!showAllSessions)}
              option={{ icon: 'list-unordered', id: 'all-sessions', label: t.sidebar.projects.showAllSessions }}
            />
          )}`, ''],
    ['  setSidebarShowAllSessions,\n', ''],
    ['  $sidebarShowAllSessions,\n', ''],
    ['  const showAllSessions = useStore($sidebarShowAllSessions)\n', ''],
    ['{viewCustomized && <DropdownMenuItem onSelect={resetSidebarView}', '{(viewCustomized || !combinedProfiles) && <DropdownMenuItem onSelect={() => resetBrowserSidebarView(resetSidebarView)}']
  ])
  const sectionOwner = JSON.stringify(path.join(root, 'src/upstream/profile-section'))
  return `import { useBrowserProfileGrouping, resetBrowserSidebarView, setBrowserProfilesCombined } from ${sectionOwner}\n` +
    `import { BrowserRestoreProfilesItem } from ${profilesOwner}\nimport { browserSidebarActionLabel, useBrowserSidebarShortcuts } from ${owner}\n` + output.replace(target, target + hideDesktopOnlyRows)
}

export function useBrowserSessionReordering(source: string, surface: 'section' | 'groups'): string {
  const replacements: [string, string][] = surface === 'section' ? [
    [`    (items: SessionInfo[]) =>
      flattenSessionsWithBranches(items).map(({ branchStem, session }) => renderRow(session, false, branchStem)),
    [renderRow]`, `    (items: SessionInfo[]) => {
      const profileGroups = !embeddedGroups && groups?.every(group => group.mode === 'profile')
      const scoped = profileGroups ? browserProfileListRows(items, grouping, dotStates, statusDividerLabels)
        : toSessionRows(flattenSessionsWithBranches(items))
      return renderBrowserRows(scoped)
    },
    [renderBrowserRows, embeddedGroups, groups, grouping, dotStates, statusDividerLabels]`],
    ['  const renderRows = useCallback(', `  const renderBrowserRows = useCallback((rows: SidebarListRow[]) => {
    const ordered = orderRowsWithinGroups(rows, manualOrderIds ?? [])
    const visible = hideCollapsedGroupRows(ordered, isListGroupOpen)
    const content = visible.map(row => renderListRow(row, sessionsDraggable))
    if (!sessionsDraggable) return content
    const allIds = reorderableRowIds(orderRowsWithinGroups(toSessionRows(flattenSessionsWithBranches(sessions)), manualOrderIds ?? []))
    return <BrowserSessionReorderList ids={reorderableRowIds(visible)} sensors={dndSensors}
      onReorder={ids => onReorderSessions?.(mergeVisibleReorder(allIds, ids))}>
      {content}
    </BrowserSessionReorderList>
  }, [renderListRow, sessionsDraggable, manualOrderIds, sessions, dndSensors, onReorderSessions, isListGroupOpen])

  const renderRows = useCallback(`],
    [sidebarSourceBlock(source, '  // Limit complete groups, not sessions', '  // Same as `renderRows`'), ''],
    ['renderRows={showAllSessions ? items => renderPreviewRows(items, project.id) : renderRows}', 'renderRows={renderRows}'],
    ['  const showAllSessions = useStore($sidebarShowAllSessions)\n', ''],
    ['  $sidebarShowAllSessions,\n', ''],
    ['return hideCollapsedGroupRows(rows, isListGroupOpen).map(row => renderListRow(row, false))', 'return renderBrowserRows(rows)'],
    ['[grouping, isListGroupOpen, renderListRow]', '[grouping, renderBrowserRows]']
  ] : [
    ['  const rankIds = useStore($sidebarSessionRankIds)', `  const rankedIds = useStore($sidebarSessionRankIds)
  const manualIds = useStore($sidebarSessionOrderIds)
  const manual = useStore($sidebarSessionOrderManual)
  const rankIds = manual ? manualIds : rankedIds`]
  ]
  let output = replaceBrowserContract(source, replacements)
  if (surface === 'groups') output = "import { $sidebarSessionOrderIds, $sidebarSessionOrderManual } from '@/store/layout'\n" + output
  return output
}

export function enableBrowserUngroupedSessions(source: string, root: string): string {
  const owner = JSON.stringify(path.join(root, 'src/upstream/profile-project-visibility'))
  const output = replaceBrowserContract(source, [
    ["const SIDEBAR_SHOW_ALL_SESSIONS_STORAGE_KEY = 'hermes.desktop.sidebarShowAllSessions'\n", ""],
    ["    $sidebarShowAllSessions,\n", ""],
    ["(grouping, ordering, rowMeta, cardRows, showAllSessions, filtersActive)", "(grouping, ordering, rowMeta, cardRows, filtersActive)"],
    ["export const $sidebarShowAllSessions = persistentAtom(SIDEBAR_SHOW_ALL_SESSIONS_STORAGE_KEY, false, Codecs.bool)", `// Browser groups always show every available session, regardless of saved preview preferences.
export const $sidebarShowAllSessions = atom(true)`],
    ["export function setSidebarShowAllSessions(on: boolean) {\n  $sidebarShowAllSessions.set(on)\n}", ""],
    ["  $sidebarShowAllSessions.set(false)\n", ""],
    ["    showAllSessions ||\n", ""],
    ["const SIDEBAR_GROUPING_STORAGE_KEY = 'hermes.desktop.sidebarGrouping'\n", ""],
    ["const SIDEBAR_ALL_PROFILES_GROUPING_STORAGE_KEY = 'hermes.desktop.sidebarGrouping.allProfiles'\n", ""],
    ["const SIDEBAR_SORT_KEY_STORAGE_KEY = 'hermes.desktop.sidebarSortKey'\n", ""],
    ["const SIDEBAR_STATUS_FILTER_STORAGE_KEY = 'hermes.desktop.sidebarStatusFilter'\n", ""],
    ["const STATUS_FILTERS: readonly SessionStatusBucket[] = ['needs-input', 'working', 'unread', 'draft', 'idle']\n", ""],
    ["import { $showAllProfiles, setShowAllProfiles } from './profile'\n", "import { $activeGatewayProfile, $profileScope, $profiles, ALL_PROFILES, normalizeProfileKey } from './profile'\n"],
    [sidebarSourceBlock(source, '// The Project-grouping flag, per scope', '/** How the recents list is divided.'), `// Keep the previous scope values as defaults for existing installations.
const $sidebarFlatAgentsGrouped = persistentAtom(SIDEBAR_AGENTS_GROUPED_STORAGE_KEY, false, Codecs.bool)
export const $sidebarAllProfilesAgentsGrouped = persistentAtom(SIDEBAR_ALL_PROFILES_AGENTS_GROUPED_STORAGE_KEY, false, Codecs.bool)

export const $sidebarAgentsGrouped: ReadableAtom<boolean> = computed(
  [$profileScope, $activeGatewayProfile, $profiles, $browserCombinedProfiles, $browserProfileProjectVisibility,
    $sidebarFlatAgentsGrouped, $sidebarAllProfilesAgentsGrouped],
  (scope, activeProfile, profiles, combined, visibility, flat, allProfiles) => {
    if (scope !== ALL_PROFILES) return browserProfileShowsProjects(visibility, scope, flat)
    if (!combined) return browserProfileShowsProjects(visibility, ALL_PROFILES, allProfiles)
    return browserProfileShowsProjects(visibility, normalizeProfileKey(activeProfile), allProfiles)
      || profiles.some(profile => browserProfileShowsProjects(visibility, normalizeProfileKey(profile.name), allProfiles))
  }
)

`],
    [sidebarSourceBlock(source, "/** How the recents list is divided.", "/** What ranks rows"), `export const SIDEBAR_GROUPING_ORDER = ['none', 'project'] as const
export type SidebarGrouping = (typeof SIDEBAR_GROUPING_ORDER)[number] | 'date' | 'status' | 'profile'
`],
    [sidebarSourceBlock(source, "// `project` deliberately", "// Simple mode rests"), `const SIDEBAR_DEFAULT_GROUPING: SidebarGrouping = 'none'
const SIDEBAR_DEFAULT_ROW_META: SidebarRowMeta[] = ['preview', 'updated']

`],
    [sidebarSourceBlock(source, "export const $sidebarStatusFilter", "// Project ids as"),
      "export const $sidebarStatusFilter = atom<SessionStatusBucket[]>([])\n\n"],
    ["const SIDEBAR_PROJECT_FILTER_STORAGE_KEY = 'hermes.desktop.sidebarProjectFilter'\n", ""],
    [sidebarSourceBlock(source, "// Project ids as", "// Profile names, as `normalizeProfileKey` reports them."),
      "export const $sidebarProjectFilter = atom<string[]>([])\n\n"],
    ["const SIDEBAR_PROFILE_FILTER_STORAGE_KEY = 'hermes.desktop.sidebarProfileFilter'\n", ""],
    [sidebarSourceBlock(source, "// Profile names, as `normalizeProfileKey` reports them.", "// Whether a session's branch has a PR"),
      "export const $sidebarProfileFilter = atom<string[]>([])\n\n"],
    ["export function toggleSidebarProfileFilter(profile: string) {\n  toggleIn($sidebarProfileFilter, profile)\n}\n\n", ""],
    [sidebarSourceBlock(source, "export const $sidebarGrouping:", "export const $sidebarFiltersActive"), `export const $sidebarGrouping: ReadableAtom<SidebarGrouping> = computed(
  $sidebarAgentsGrouped,
  grouped => grouped ? 'project' : 'none'
)

export const $sidebarOrdering: ReadableAtom<SidebarOrdering> = atom('manual')

`],
    ["    $sidebarOrdering,\n", ""],
    ["    $sidebarCardRows,\n", "    $sidebarCardRows,\n    $browserProfileProjectVisibility,\n"],
    ["(grouping, ordering, rowMeta, cardRows, filtersActive)", "(grouping, rowMeta, cardRows, visibility, filtersActive)"],
    ["    grouping !== SIDEBAR_DEFAULT_GROUPING ||", "    grouping !== SIDEBAR_DEFAULT_GROUPING ||\n    Object.keys(visibility).length > 0 ||"],
    ["    ordering !== SIDEBAR_DEFAULT_ORDERING ||\n", ""],
    [sidebarSourceBlock(source, "export function setSidebarAgentsGrouped", "export function setSidebarShowArchived"), `function sidebarProjectVisibilityTarget(): string {
  const scope = $profileScope.get()
  return scope === ALL_PROFILES && $browserCombinedProfiles.get() ? normalizeProfileKey($activeGatewayProfile.get()) : scope
}

export function setSidebarAgentsGrouped(grouped: boolean) {
  setBrowserProfileProjectsVisible(sidebarProjectVisibilityTarget(), grouped)
}

export function setSidebarGrouping(grouping: SidebarGrouping) {
  setSidebarAgentsGrouped(grouping === 'project')
}

export function cycleSidebarGrouping() {
  const fallback = $profileScope.get() === ALL_PROFILES ? $sidebarAllProfilesAgentsGrouped.get() : $sidebarFlatAgentsGrouped.get()
  const visible = browserProfileShowsProjects($browserProfileProjectVisibility.get(), sidebarProjectVisibilityTarget(), fallback)
  setSidebarAgentsGrouped(!visible)
}

`],
    [sidebarSourceBlock(source, "export function toggleSidebarStatusFilter", "export function toggleSidebarProfileFilter"), ""],
    [sidebarSourceBlock(source, "/** Every knob the filter menu owns", "  $sidebarRowMeta.set(SIDEBAR_DEFAULT_ROW_META)"), `export function resetSidebarView() {
  $sidebarFlatAgentsGrouped.set(false)
  $sidebarAllProfilesAgentsGrouped.set(false)
  resetBrowserProfileProjects()
`],
  ])
  return `import { $browserCombinedProfiles, $browserProfileProjectVisibility, browserProfileShowsProjects, resetBrowserProfileProjects, setBrowserProfileProjectsVisible } from ${owner}\n` + output
}

export function disableBrowserSessionTabs(source: string): string {
  const keybind = '    openNewSessionTab,\n'
  const marker = '    // Browser-focused shell does not register chat tab creation.\n    openNewSessionTab: () => undefined,\n'
  const action = '    $newSessionTabAction.set(openNewSessionTab)'
  const disabledAction = '    $newSessionTabAction.set(null)'
  const newSession = '    onNewSessionInWorkspace: (path, owner) => startSessionInWorkspace(path, { openTab: true, owner }),'
  const browserNewSession = '    onNewSessionInWorkspace: (path, owner) => startSessionInWorkspace(path, { owner }),'
  const original = source.replace(marker, keybind).replace(disabledAction, action).replace(browserNewSession, newSession)
  const contract = contracts.find(item => item.module === 'app/contrib/wiring.tsx')!
  if (createHash('sha256').update(original).digest('hex') !== contract.sourceHash || original.split(keybind).length !== 2 || original.split(action).length !== 2 || original.split(newSession).length !== 2) {
    throw new Error('Browser chat tab action contract changed')
  }
  return source.replace(keybind, marker).replace(action, disabledAction).replace(newSession, browserNewSession)
}

export function disableBrowserSessionTileMirrors(source: string): string {
  const target = 'if (!isBrowserWindow() && !isHudWindow()) {'
  const replacement = 'if (false) {'
  const contract = contracts.find(item => item.module === 'app/contrib/controller.tsx')!
  if (createHash('sha256').update(source).digest('hex') !== contract.sourceHash || source.split(target).length !== 2) {
    throw new Error('Browser session tile mirror contract changed')
  }
  // Browser chat navigation is single-view. The desktop-only mirrors create
  // session-tile panes that become chat tabs in the shared layout tree.
  return source.replace(target, replacement)
}

export function useBrowserSessionSelection(source: string, root: string): string {
  const target = `  const openStoredSession = (sessionId: string, session?: SessionInfo) => {
    const ownerRoute = sessionOwnerRouteFromRow(session)

    if (ownerRoute) {
      requestSessionResume(sessionId, ownerRoute)
    } else {
      forgetSessionOwnerHintsForSession(sessionId)
      requestSessionResume(sessionId)
    }

    openSession(sessionId, navigate)
  }`
  if (source.split(target).length !== 2) throw new Error('Browser session selection target changed')
  const adapter = JSON.stringify(path.join(root, 'src/upstream/selection.ts'))
  return (`import { selectBrowserSession } from ${adapter}\n` + source).replace(target, `  const openStoredSession = (sessionId: string, session?: SessionInfo) => selectBrowserSession({
    sessionId, connectionId: session?.connection_id, profile: session?.profile
  }, navigate)`)
}

export function disableBrowserSessionOpenActions(source: string, root: string): string {
  const tabCondition = "...(surface === 'row' && !alreadyTabbed"
  const windowCondition = '...(canOpenSessionWindow()'
  const closeCondition = '...(tabPaneId\n'
  const projectTarget = '        >\n          {node.label}\n        </kit.Item>'
  const contextCopyTarget = '      <CopyButton\n        appearance={kit.copyAppearance}'
  const contextProjectTarget = '      <kit.Sub>\n        <kit.SubTrigger disabled={!sessionId}>\n          <Codicon name="folder"'
  const copyImport = "import { CopyButton } from '@/components/ui/copy-button'\n"
  const contract = contracts.find(item => item.module === 'app/chat/sidebar/session-actions-menu.tsx')!
  if (createHash('sha256').update(source).digest('hex') !== contract.sourceHash || source.split(tabCondition).length !== 2 || source.split(windowCondition).length !== 2 || source.split(closeCondition).length !== 3 || source.split(projectTarget).length !== 2 || source.split(contextCopyTarget).length !== 2 || source.split(contextProjectTarget).length !== 2 || source.split(copyImport).length !== 2) {
    throw new Error('Browser session open-action contract changed')
  }
  // Browser chat is single-view. Remove tab/window and copy/branch/export
  // actions while retaining session mutations and project destinations.
  const output = source.replace(tabCondition, '...(false').replace(windowCondition, '...(false')
    .replaceAll(closeCondition, '...(tabPaneId && !window.__HERMES_WEB_BRIDGE__\n')
    .replace(projectTarget, '        >\n          <Codicon name="root-folder" size="0.875rem" />\n          {node.label}\n        </kit.Item>')
  const copyStart = output.indexOf(contextCopyTarget)
  const projectStart = output.indexOf(contextProjectTarget, copyStart)
  if (copyStart < 0 || projectStart < 0) throw new Error('Browser session context-action boundary changed')
  const owner = JSON.stringify(path.join(root, 'src/experience/session-shortcuts'))
  let menu = (output.slice(0, copyStart) + output.slice(projectStart)).replace(copyImport, '')
  const shortcuts = [
    ['        suppressCloseFocusRef.current = true', '        suppressCloseFocusRef.current = Boolean(document.querySelector(\'[role="menu"]\'))'],
    ['      label: r.rename,', "      key: 'rename',\n      label: browserSessionActionLabel('rename', r.rename.replace(/(?:\\.{3}|…)$/, '')),"],
    ['      label: pinned ? r.unpin : r.pin,', "      key: 'pin',\n      label: browserSessionActionLabel('pin', pinned ? r.unpin : r.pin),"],
    ['      label: unread || isUnread ? r.markRead : r.markUnread,', "      key: 'unread',\n      label: browserSessionActionLabel('unread', unread || isUnread ? r.markRead : r.markUnread),"],
    ['      label: archived ? r.unarchive : r.archive,', "      key: 'archive',\n      label: browserSessionActionLabel('archive', archived ? r.unarchive : r.archive),"],
    ['      label: t.common.delete,', "      key: 'delete',\n      label: browserSessionActionLabel('delete', t.common.delete),"],
  ]
  for (const [before, after] of shortcuts) {
    if (menu.split(before).length !== 2) throw new Error('Browser session shortcut contract changed')
    menu = menu.replace(before, after)
  }
  const titleUpdate = JSON.stringify(path.join(root, 'src/upstream/update-session-title'))
  menu = replaceBrowserContract(menu, [
    ["  const [renameOpen, setRenameOpen] = useState(false)", `  const [renameOpen, setRenameOpen] = useState(false)
  const { updatingTitle, updateTitle } = useBrowserUpdateTitle(sessionId, profile)`],
    [`          })
        ]
      : []),
    spec({
      disabled: !onPin,`, `          }),
          spec({
            key: 'update-title',
            disabled: !sessionId || updatingTitle,
            icon: 'refresh',
            label: browserSessionActionLabel('update-title', updatingTitle ? 'Updating title…' : 'Update title'),
            onSelect: () => void updateTitle()
          })
        ]
      : []),
    spec({
      disabled: !onPin,`],
  ])
  return `import { useBrowserUpdateTitle } from ${titleUpdate}\nimport { browserSessionActionLabel } from ${owner}\n` + menu
}

/** Session references are browser links, including their native link gestures. */
export function useBrowserSessionLinks(source: string, root: string): string {
  const start = source.indexOf('export function openSessionRef(value: string) {')
  const end = source.indexOf('\n/** What activating a directive', start)
  if (start < 0 || end < 0) throw new Error('Browser session reference action boundary changed')
  const output = source.slice(0, start) + `export function openSessionRef(value: string) {
  const href = browserSessionRefHref(value)
  if (href) void window.hermesDesktop?.openExternal(href)
}
` + source.slice(end)
  const owner = JSON.stringify(path.join(root, 'src/upstream/browser-session-links'))
  return `import { browserSessionRefHref } from ${owner}\n` + replaceBrowserContract(output, [
    ['<DirectiveChip id={value} label={resolved} onClick={() => openSessionRef(value)} type="session" />', '<DirectiveChip id={value} label={resolved} type="session" />'],
    ["  session: {\n    icon: 'link-external',", "  session: {\n    href: browserSessionRefHref,\n    icon: 'link-external',"],
    [`<a
      {...refAttrs('session', 'wrap-anywhere')}
      href="#"
      onClick={event => {
        event.preventDefault()
        event.stopPropagation()
        openSessionRef(value)
      }}`, `<ExternalLink
      {...refAttrs('session', 'wrap-anywhere')}
      href={browserSessionRefHref(value)}`],
    ['      <DirectiveIcon type="session" />\n      {resolved}\n    </a>', '      <DirectiveIcon type="session" />\n      {resolved}\n    </ExternalLink>']
  ])
}

/** Pane fallback menus retain reload and app actions without desktop tab verbs. */
export function removeBrowserZoneTabControls(source: string): string {
  const start = source.indexOf('        <kit.Separator />\n        {paneTabCloseItems(kit, {')
  const end = source.indexOf('        {minimizable &&', start)
  if (start < 0 || end < 0) throw new Error('Browser zone tab menu boundary changed')
  return source.slice(0, start) + source.slice(end)
}

export function removeBrowserTabPaletteControl(source: string): string {
  const start = source.indexOf("  paletteToggle({\n    id: 'view.toggleTabStrip',")
  const end = source.indexOf("  // The keybind panel's non-titlebar door", start)
  if (start < 0 || end < 0) throw new Error('Browser tab palette boundary changed')
  return source.slice(0, start) + source.slice(end)
}

export function removeBrowserShellTabControl(source: string): string {
  const start = source.indexOf('      // The pointer-only way back to a hidden tab strip:')
  const end = source.indexOf('      settings', start)
  if (start < 0 || end < 0) throw new Error('Browser shell tab menu boundary changed')
  return source.slice(0, start) + source.slice(end)
}
