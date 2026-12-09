import path from 'node:path'
import { replaceBrowserContract } from './contract'

export function exposeBrowserConfigFieldPresentation(source: string, root: string): string {
  const owner = JSON.stringify(path.join(root, 'src/upstream/config-field-presentation'))
  const before = '  const dataTour = `field-${schemaKey}`'
  const after = before + `
  const browserFieldRef = useBrowserConfigFieldPresentation({
    schemaKey, schema, value, enumOptions, optionLabels, label, description, onChange,
    parseList: parseListFieldDraft, prettyName,
    emptyLabel: schemaKey === 'display.personality' ? c.none : schemaKey === 'memory.provider' ? c.builtinOnly : c.noneParen,
    defaultLabel: c.systemDefault,
    extended: Boolean(descriptionExtra) || (FREE_INPUT_KEYS.has(schemaKey) && !schema.searchable)
  })`
  if (source.split(before).length !== 2 || source.split('data-tour={dataTour}').length !== 4) throw new Error('Config field presentation boundary changed')
  return `import { useBrowserConfigFieldPresentation } from ${owner}\n` + source.replace(before, after)
    .replaceAll('data-tour={dataTour}', 'data-tour={dataTour} presentationRef={browserFieldRef}')
}

export function exposeBrowserSettingsRowRefs(source: string): string {
  const listStart = source.indexOf('export function ListRow({')
  const toggleStart = source.indexOf('export function ToggleRow({')
  const toggleEnd = source.indexOf('// A quiet follow-up', toggleStart)
  if (listStart < 0 || toggleStart < listStart || toggleEnd < toggleStart) throw new Error('Settings row ownership boundary changed')
  const list = replaceBrowserContract(source.slice(listStart, toggleStart), [
    ['  className\n', '  className,\n  presentationRef\n'],
    ['  className?: string\n', '  className?: string\n  presentationRef?: Ref<HTMLDivElement>\n'],
    ["      className={cn('@container', className)}", "      ref={presentationRef}\n      className={cn('@container', className)}"]
  ])
  const toggle = replaceBrowserContract(source.slice(toggleStart, toggleEnd), [
    ['  onChange,\n', '  onChange,\n  presentationRef,\n'],
    ['  onChange: (on: boolean) => void\n', '  onChange: (on: boolean) => void\n  presentationRef?: Ref<HTMLDivElement>\n'],
    ['      data-tour={dataTour}', '      data-tour={dataTour}\n      presentationRef={presentationRef}']
  ])
  return replaceBrowserContract(source.slice(0, listStart), [[
    "import type { ComponentProps, ReactNode } from 'react'", "import type { ComponentProps, ReactNode, Ref } from 'react'"
  ]]) + list + toggle + source.slice(toggleEnd)
}

export function presentBrowserKanbanOrchestration(source: string): string {
  return replaceBrowserContract(source, [
    ['<SelectTrigger className="w-44">', '<SelectTrigger aria-label={label} className="w-44">'],
    ['        className="h-7 flex-1 text-[0.71rem]"', '        aria-label={profile.name + " profile description"}\n        className="h-7 flex-1 text-[0.71rem]"'],
    ['  const { data: settings } = useQuery', '  const settingsQuery = useQuery'],
    ['  const { data: roster } = useQuery', '  const rosterQuery = useQuery'],
    [`  if (!settings || !roster) {
    return null
  }`, `  const settings = settingsQuery.data
  const roster = rosterQuery.data
  if (!settings || !roster) {
    if (settingsQuery.isError || rosterQuery.isError) {
      return <div className="flex items-center gap-2 py-3">
        <p role="alert">Kanban orchestration settings could not be loaded.</p>
        <Button size="sm" variant="outline" onClick={() => {
          void settingsQuery.refetch()
          void rosterQuery.refetch()
        }}>Retry</Button>
      </div>
    }
    return <p role="status">Loading orchestration settings…</p>
  }`],
    [`          {k.autoDecompose}
        </label>`, `          {k.autoDecompose}
        </label>
        {'auto_promote_children' in settings && typeof settings.auto_promote_children === 'boolean' && (
          <label className="flex cursor-pointer items-center gap-2 pb-1.5 text-[0.75rem] text-(--ui-text-secondary)">
            <Switch
              aria-label="Auto-promote child tasks"
              checked={settings.auto_promote_children}
              onCheckedChange={checked => save.mutate({ auto_promote_children: checked })}
              size="xs"
            />
            Auto-promote child tasks
          </label>
        )}`]
  ])
}

export function keepBrowserPluginManagementInSettings(source: string): string {
  const target = 'const MANAGE_PLUGINS_HREF = `#${CAPABILITIES_ROUTE}?tab=plugins`'
  const params = 'export const PAGE_SCOPED_PARAMS = ['
  if (source.split(target).length !== 2 || source.split(params).length !== 2) throw new Error('Browser plugin management link changed')
  return source.replace(target, "const MANAGE_PLUGINS_HREF = '#/settings?tab=plugins&manage=1'")
    .replace(params, params + "\n  'manage',")
}

export function keepBrowserPluginInstallInSettings(source: string): string {
  return replaceBrowserContract(source, [
    ['background: boolean): void {', 'background: boolean, launchedInSettings: boolean): void {'],
    ["    navigate('/capabilities?tab=plugins')", "    navigate(launchedInSettings ? '/settings?tab=plugins&manage=1' : '/capabilities?tab=plugins')"],
    ['  const { request, installing, onRunningChange, background, backgroundRef, onBackgroundChange, shown } = props',
      '  const { request, installing, onRunningChange, background, backgroundRef, onBackgroundChange, shown } = props\n  const path = useLocation().pathname\n  const launchedInSettings = useRef(path.startsWith(SETTINGS_ROUTE)).current'],
    ['finishInstall(request, navigate, hidden)', 'finishInstall(request, navigate, hidden, launchedInSettings)'],
    ['    if (request && onSettings && !hidden) {', '    if (request && onSettings && !hidden && !window.__HERMES_WEB_BRIDGE__) {'],
    ['shown={!onSettings}', 'shown={!onSettings || Boolean(window.__HERMES_WEB_BRIDGE__)}'],
    ['open={request !== null && !onSettings}', 'open={request !== null && (!onSettings || Boolean(window.__HERMES_WEB_BRIDGE__))}']
  ])
}

export function useBrowserSettingsToolActions(source: string, root: string): string {
  const target = '<SettingsView\n'
  const end = '\n          </Suspense>\n        )}\n\n        {currentView'
  if (source.split(target).length !== 2 || source.split(end).length !== 2) throw new Error('Browser settings tool action boundary changed')
  const owner = JSON.stringify(path.join(root, 'src/experience/settings/embedded-overlay'))
  return `import { BrowserSettingsToolActions } from ${owner}\n` + source
    .replace(target, '<BrowserSettingsToolActions.Provider value={{ onDeleteSession: removeSession, onOpenSession: sessionId => openSession(sessionId, navigate) }}>\n              <SettingsView\n')
    .replace(end, '\n            </BrowserSettingsToolActions.Provider>' + end)
}

export function useBrowserConfigurationSettings(source: string, root: string): string {
  const replacements: [string, string][] = [
    ['  importInputRef\n}: ConfigSettingsProps)', '  importInputRef,\n  configurationCommands,\n  configurationScopeProfile\n}: ConfigSettingsProps)'],
    ['      importInputRef={importInputRef}', '      importInputRef={importInputRef}\n      configurationCommands={configurationCommands}\n      configurationScopeProfile={configurationScopeProfile}'],
    ['  importInputRef: React.RefObject<HTMLInputElement | null>', '  importInputRef: React.RefObject<HTMLInputElement | null>\n  configurationCommands?: BrowserConfigurationCommands\n  configurationScopeProfile?: string'],
    ['  importInputRef,\n  scopeProfile', '  importInputRef,\n  configurationCommands,\n  configurationScopeProfile,\n  scopeProfile'],
    ['  const scopeProfile = owner?.profile ?? selectedProfile', "  const scopeProfile = activeSectionId === 'browser-configuration' ? configurationScopeProfile : owner?.profile ?? selectedProfile"],
    ["  const visibleFields =", `  if (activeSectionId === 'browser-configuration' && configurationCommands) {
    return <SettingsContent>
      <BrowserConfigurationPage commands={configurationCommands} scopeProfile={configurationScopeProfile} />
      <input accept=".json,application/json" className="hidden" onChange={handleImport} ref={importInputRef} type="file" />
    </SettingsContent>
  }

  const visibleFields =`]
  ]
  let output = source
  for (const [before, after] of replacements) {
    if (output.split(before).length !== 2) throw new Error('Browser configuration page boundary changed')
    output = output.replace(before, after)
  }
  return `import type { BrowserConfigurationCommands } from ${JSON.stringify(path.join(root, 'src/experience/settings/configuration'))}\nimport { BrowserConfigurationPage } from ${JSON.stringify(path.join(root, 'src/experience/settings/configuration'))}\n` + output
}

export function hideBrowserAppearanceOnlySettings(source: string): string {
  const browserSubpages = "['general', 'typography', 'window-layout', 'chat-display']"
  const visible = 'subpage === undefined || subpage === id'
  const selected = 'const show = (id: AppearanceSubpageId) => ' + visible
  const detail = 'function AppearanceSettingsDetail('
  const detailStart = source.indexOf(detail)
  if (detailStart < 0) throw new Error('Browser appearance settings detail changed')
  const details = replaceBrowserContract(source.slice(detailStart), [
    [selected, `const show = (id: AppearanceSubpageId) => (${visible}) &&
    (!window.__HERMES_WEB_BRIDGE__ || ${browserSubpages}.includes(id))`],
    ['<RedesignedInterfaceToggle />', '{!window.__HERMES_WEB_BRIDGE__ && <RedesignedInterfaceToggle />}'],
    ['            <SectionHeading icon={Palette} title={a.title} />', '            {!window.__HERMES_WEB_BRIDGE__ && <SectionHeading icon={Palette} title={a.title} />}'],
    ['              {a.intro}', '              {!window.__HERMES_WEB_BRIDGE__ && a.intro}']
  ])
  let rows = source.slice(0, detailStart)
  const hostOnly = ['TabStripRow', 'AppActionsRow', 'WindowTranslucencySetting', 'BubbleRow', 'TipsRow', 'ToursRow']
  for (const name of hostOnly) {
    const start = rows.indexOf('function ' + name + '(')
    const render = rows.indexOf('  return (', start)
    const nextFunction = rows.indexOf('\nfunction ', start + 1)
    if (start < 0 || render < start || (nextFunction >= 0 && render > nextFunction)) {
      throw new Error('Browser appearance row changed: ' + name)
    }
    rows = rows.slice(0, render) + '  if (window.__HERMES_WEB_BRIDGE__) return null\n\n' + rows.slice(render)
  }
  rows = replaceBrowserContract(rows, [
    ['            <MarketplaceThemeResults installs={installs} onInstalled={name => setTheme(name)} query={query} />', '            {!window.__HERMES_WEB_BRIDGE__ && <MarketplaceThemeResults installs={installs} onInstalled={name => setTheme(name)} query={query} />}'],
    ['placeholder={a.themeSearchPlaceholder}', 'placeholder="Search available themes"'],
    ['description={a.themeDesc}', 'description="Choose from themes available in this web app."'],
    ['      id={includeId ? settingElementId(ids.theme) : undefined}', '      className="browser-theme-mode-row"\n      id={includeId ? settingElementId(ids.theme) : undefined}']
  ])
  const terminal = '<TerminalFontSetting />'
  if (rows.split(terminal).length !== 3) throw new Error('Browser appearance terminal font changed')
  return rows.replaceAll(terminal, '{!window.__HERMES_WEB_BRIDGE__ && <TerminalFontSetting />}') + details
}

export function hideBrowserLocalProjectDirectory(source: string): string {
  const target = 'function DefaultProjectDirSetting({ compact = false }: { compact?: boolean } = {}) {'
  if (source.split(target).length !== 2) throw new Error('Browser archived-chat directory boundary changed')
  return source.replace(target, `${target}\n  if (window.__HERMES_WEB_BRIDGE__) return null`)
}

export function useBrowserArchivedSessionsTable(source: string, root: string): string {
  const replacements: [string, string][] = [
    ['                <AutoArchiveSetting />', '                <AutoArchiveSetting />\n                <ArchiveRetentionSetting />'],
    ['    void load()\n  }, [load])', '    void load()\n    return subscribeArchivedChatCleanup(load)\n  }, [load])'],
    ['      <div className="grid gap-1">', '      <BrowserArchivedSessionsTable title={s.archivedTitle}>'],
    ['            <div className="scroll-mt-6 rounded-lg" id={`archived-session-${session.id}`} key={rowKey}>\n              <ListRow', '            <BrowserArchivedSessionRow id={`archived-session-${session.id}`} key={rowKey}'],
    ['                hint={label ? `${label} · ${s.messages(session.message_count)}` : s.messages(session.message_count)}', '                workspace={label}\n                messageCount={session.message_count}\n                messageLabel={s.messages(session.message_count)}'],
    ['              />\n            </div>\n          )\n        })}\n      </div>', '            />\n          )\n        })}\n      </BrowserArchivedSessionsTable>']
  ]
  let output = source
  for (const [before, after] of replacements) {
    if (output.split(before).length !== 2) throw new Error('Browser archived sessions table boundary changed')
    output = output.replace(before, after)
  }
  const owner = JSON.stringify(path.join(root, 'src/experience/settings/archived-sessions-table'))
  return `import { ArchiveRetentionSetting } from ${JSON.stringify(path.join(root, 'src/upstream/archive-retention-setting'))}\nimport { subscribeArchivedChatCleanup } from ${JSON.stringify(path.join(root, 'src/upstream/archive-retention'))}\nimport { BrowserArchivedSessionsTable, BrowserArchivedSessionRow } from ${owner}\n` + output
}

export function filterBrowserSettingsFields(source: string, root: string): string {
  const owner = JSON.stringify(path.join(root, 'src/experience/settings/policy'))
  return `import { isSettingsFieldVisible } from ${owner}\n` + replaceBrowserContract(source, [
    ["key !== DELEGATION_ROUTE_COMPANION_KEY && (!agentModel || key !== 'fallback_providers')", "key !== DELEGATION_ROUTE_COMPANION_KEY && (!agentModel || key !== 'fallback_providers') && isSettingsFieldVisible(key)"],
    ["showDesktopSettings: !hasOwner && activeSectionId === 'advanced'", "showDesktopSettings: !window.__HERMES_WEB_BRIDGE__ && !hasOwner && activeSectionId === 'advanced'"],
    ["showAttachments: !hasOwner && activeSectionId === 'chat'", "showAttachments: !window.__HERMES_WEB_BRIDGE__ && !hasOwner && activeSectionId === 'chat'"],
    ["      ? activeSectionId !== 'chat'", "      ? !showAttachments"]
  ])
}

export function keepBrowserProfileTabFocus(source: string): string {
  const target = '    view.focus()\n\n    return () => {'
  if (source.split(target).length !== 2) throw new Error('Browser profile editor focus boundary changed')
  return source.replace(target, `    if (!host.closest('[data-browser-profile-settings]')) view.focus()

    return () => {`)
}

export function useBrowserProfileSettingsTabs(source: string, root: string): string {
  const start = '          <PanelHeader subtitle={p.count(profiles.length)} title={p.title} />'
  const end = '            </PanelList>'
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  const query = "  const [query, setQuery] = useState('')\n"
  const filterStart = '  const visibleProfiles = useMemo(() => {'
  const filterEnd = '  }, [profiles, query])\n'
  if (source.split(start).length !== 2 || source.split(end).length !== 2 || source.split('</PanelBody>').length !== 2
    || source.split(query).length !== 2 || source.split(filterStart).length !== 2 || source.split(filterEnd).length !== 2 || to < from) {
    throw new Error('Browser profile settings tab boundary changed')
  }
  const owner = JSON.stringify(path.join(root, 'src/experience/settings/profile-tabs'))
  const output = source.slice(0, from) + `          <BrowserProfileSettings
            profiles={profiles}
            selectedName={selected?.name}
            onSelect={setSelectedName}
            onCreate={() => setCreateOpen(true)}
            onRename={setPendingRename}
            onDelete={setPendingDelete}
          >` + source.slice(to + end.length)
  const filterFrom = output.indexOf(filterStart)
  const filterTo = output.indexOf(filterEnd, filterFrom) + filterEnd.length
  return `import { BrowserProfileSettings } from ${owner}\n` + (output.slice(0, filterFrom) + output.slice(filterTo))
    .replace(query, '').replace('</PanelBody>', '</BrowserProfileSettings>')
}

export function useBrowserProfileScopeTabs(source: string): string {
  const replacements: [string, string][] = [
    [
      '      <div className="text-[length:var(--conversation-caption-font-size)] font-medium text-(--ui-text-secondary)">\n        {scope.appliesTo}\n      </div>\n',
      ''
    ],
    [
      '      {override !== null || editingNonDefault ? (',
      '      {!window.__HERMES_WEB_BRIDGE__ && (override !== null || editingNonDefault) ? ('
    ],
    [
      'export function ActiveProfileNote({ className }: { className?: string }) {',
      'export function ActiveProfileNote({ className }: { className?: string }) {\n  if (window.__HERMES_WEB_BRIDGE__) return null'
    ],
    [
      "<div className={cn('grid gap-2', className)}>",
      "<div className={cn('grid gap-2', className)} data-browser-profile-scope=\"\">"
    ],
    [
      '<div className="flex flex-wrap gap-1.5">',
      '<div className="flex flex-wrap gap-1.5" data-browser-profile-tabs="" role="group" aria-label={scope.appliesTo}>'
    ],
    [
      "      className={cn(\n        'rounded-full border px-3 py-1 text-[length:var(--conversation-caption-font-size)] transition',",
      "      className={cn(\n        'browser-settings-profile-tab rounded-none border-0 border-b-2 border-transparent px-3 py-2 text-[length:var(--conversation-caption-font-size)] transition',"
    ],
    [
      '      onClick={onSelect}\n      type="button"',
      '      onClick={onSelect}\n      type="button"'
    ]
  ]
  let output = source
  for (const [before, after] of replacements) {
    if (output.split(before).length !== 2) throw new Error('Browser profile scope tab boundary changed')
    output = output.replace(before, after)
  }
  return output
}

export function filterBrowserSettingsSearch(source: string, root: string): string {
  const owner = JSON.stringify(path.join(root, 'src/experience/settings/policy'))
  const target = `  return {
    subpageEntries,
    settingEntries,
    configEntries,
    credentialEntries,
    pluginEntries
  }`
  if (source.split(target).length !== 2) throw new Error('Browser settings search catalog target changed')
  const filtered = `  return {
    subpageEntries: subpageEntries.filter(entry => isSettingsSectionVisible(entry.target.view) && isSettingsFieldVisible(entry.target.setting ?? '')).map(presentSettingsSearchEntry),
    settingEntries: settingEntries.filter(entry => isSettingsSectionVisible(entry.target.view) && isSettingsFieldVisible(entry.target.setting ?? '')).map(presentSettingsSearchEntry),
    configEntries: configEntries.filter(entry => isSettingsSectionVisible(entry.target.view) && isSettingsFieldVisible(entry.target.field ?? '')).map(presentSettingsSearchEntry),
    credentialEntries: credentialEntries.map(presentSettingsSearchEntry),
    pluginEntries
  }`
  return `import { isSettingsFieldVisible, isSettingsSectionVisible, presentSettingsSearchEntry } from ${owner}\n` + source.replace(target, filtered)
}

export function filterBrowserSettingsPalette(source: string, root: string): string {
  const owner = JSON.stringify(path.join(root, 'src/experience/settings/policy'))
  const dialog = '<DialogPrimitive.Content\n        aria-describedby={undefined}'
  const start = 'items: [\n          ...settingsDestinationItems({'
  const end = / {10}\.\.\.backupPaletteEntries\(t\)\.map\([^\n]+\n {8}\]/g
  const entries = '          }).map(entry => ({\n            icon: entry.icon,'
  if (source.split(dialog).length !== 2 || source.split(start).length !== 3 ||
      [...source.matchAll(end)].length !== 2 || source.split(entries).length !== 3) {
    throw new Error('Browser settings palette grouping changed')
  }
  const marketplaceGroup = `// Pinned at the top: drills into the Marketplace browser.
          {
            items: [`
  if (source.split(marketplaceGroup).length !== 2) throw new Error('Browser theme marketplace palette boundary changed')
  let browserSource = source.replace(marketplaceGroup, `// Desktop-only Marketplace search has no browser implementation.
          {
            items: window.__HERMES_WEB_BRIDGE__ ? [] : [`)
  const themePagePlaceholder = 'placeholder: t.settings.appearance.themeDesc,'
  if (browserSource.split(themePagePlaceholder).length !== 2) throw new Error('Browser theme palette placeholder boundary changed')
  browserSource = browserSource.replace(themePagePlaceholder, "placeholder: window.__HERMES_WEB_BRIDGE__ ? 'Choose an available theme.' : t.settings.appearance.themeDesc,")
  const petItems = [
    `          {\n            icon: PawPrint,\n            id: 'appearance-pets',\n            keywords: ['pet', 'petdex', 'mascot', 'pets', '/pet', 'paw'],\n            label: cc.pets.title,\n            to: 'pets'\n          },\n`,
    `          {\n            icon: Egg,\n            id: 'appearance-generate-pet',\n            keywords: ['pet', 'generate', 'create', 'make', 'new pet', 'mascot', 'hatch', 'ai'],\n            label: cc.generatePet.title,\n            run: () => openPetGenerate()\n          }\n`
  ]
  let paletteSource = browserSource
  for (const item of petItems) {
    if (paletteSource.split(item).length !== 2) throw new Error('Browser pet palette item changed')
    paletteSource = paletteSource.replace(item, '')
  }
  paletteSource = paletteSource.replace('right={page === \'pets\' ? <PetInlineToggle /> : undefined}', 'right={undefined}')
  paletteSource = paletteSource.replace(`{page === 'pets' ? (\n              <PetPalettePage\n                onGenerate={() => {\n                  closeCommandPalette()\n                  openPetGenerate()\n                }}\n                search={search}\n              />\n            ) : page === 'install-theme' ? (`, `{page === 'install-theme' ? (`)
  if (paletteSource === browserSource) throw new Error('Browser pet palette controls changed')
  return `import { isSettingsSectionVisible, presentSettingsPalette, settingsPageLabel } from ${owner}\n` + paletteSource
    .replace(dialog, dialog + "\n        data-browser-command-palette=\"\"")
    .replaceAll(start, 'items: presentSettingsPalette([\n          ...settingsDestinationItems({')
    .replaceAll(end, match => match + ", (tab, label) => ({ icon: Settings, id: 'set-' + tab, label, keywords: ['settings'], run: go(settingsTab(tab)) }))")
    .replaceAll(entries, '          }).filter(entry => isSettingsSectionVisible(entry.tab)).map(entry => ({\n            icon: entry.icon,')
    .replaceAll('heading: t.settings.nav.apiKeys,', "heading: settingsPageLabel('keys', t.settings.nav.apiKeys),")
}

export function removeBrowserPetSlashCommands(source: string): string {
  const commands = [
    `  {\n    name: '/pet',\n    description: 'Toggle or adopt a petdex mascot (/pet, /pet list, /pet boba)',\n    surface: action('pet'),\n    argumentMode: 'options'\n  },\n`,
    `  {\n    name: '/hatch',\n    description: 'Generate a new pet (opens the pet generator)',\n    aliases: ['/generate-pet'],\n    surface: action('hatch')\n  },\n`
  ]
  let output = source
  for (const command of commands) {
    if (output.split(command).length !== 2) throw new Error('Browser pet slash-command boundary changed')
    output = output.replace(command, '')
  }
  return output
}

export function trackBrowserSettingsSaves(source: string, root: string): string {
  const service = JSON.stringify(path.join(root, 'src/platform/settings-save'))
  return `import { createBrowserSettingsSaveOwner } from ${service}\n` + replaceBrowserContract(source, [
    ['useEffect, useLayoutEffect', 'useEffect, useId, useLayoutEffect'],
    ['  const mounted = useRef(true)', `  const browserWorkId = useId()
  const browserSettingsSave = useMemo(() => createBrowserSettingsSaveOwner(\`settings-config:\${browserWorkId}\`), [browserWorkId])
  const mounted = useRef(true)`],
    ['    draft.current = null\n    savedDiscoverySignatureRef.current', '    browserSettingsSave.resetScope()\n    draft.current = null\n    savedDiscoverySignatureRef.current'],
    ['    const t = window.setTimeout(() => {\n      // Chained onto the queue', '    const browserSaveScope = browserSettingsSave.scope\n    browserSettingsSave.schedule(() => {\n      // Chained onto the queue'],
    ['          hermesConfigCacheWriter(pending.writeScope)(snapshot)', '          if (browserSettingsSave.scope !== browserSaveScope) return\n          hermesConfigCacheWriter(pending.writeScope)(snapshot)'],
    ['      pending.queue = pending.queue.then(async () => {', '      pending.queue = pending.queue.catch(() => {}).then(async () => {'],
    ['            notifyError(err, c.autosaveFailed)\n          }\n        }\n      })\n    }, 550)\n\n    return () => window.clearTimeout(t)', '            notifyError(err, c.autosaveFailed)\n          }\n          throw err\n        }\n      })\n      return pending.queue\n    })'],
    ['  }, [config, draft, editsActiveAgent, onConfigSaved, owner, queryClient, saveVersion])', '  }, [browserSettingsSave, config, draft, editsActiveAgent, onConfigSaved, owner, queryClient, saveVersion])']
  ])
}

export function useBrowserSettingsFrame(source: string, root: string): string {
  const target = `  return (\n    <OverlayView closeLabel={t.settings.closeSettings} edgeBadge={searchPill} onClose={onClose}>\n      <OverlaySplitLayout>\n        <OverlayNav footer={navFooter} groups={navGroups} />\n\n        <OverlayMain className="px-0 pb-0">{activeSettingsContent}</OverlayMain>\n      </OverlaySplitLayout>\n    </OverlayView>\n  )`
  const replacement = `  return (\n    <BrowserSettingsFrame\n      backLabel={t.common.back}\n      closeLabel={t.settings.closeSettings}\n      footer={navFooter}\n      groups={navGroups}\n      onClose={onClose}\n      search={searchPill}\n      title={t.settings.nav.keysSettings}\n    >\n      {activeSettingsContent}\n    </BrowserSettingsFrame>\n  )`
  if (source.split(target).length !== 2) throw new Error('Browser settings frame composition contract changed')
  const frame = JSON.stringify(path.join(root, 'src/experience/settings/settings-frame'))
  return `import { BrowserSettingsFrame } from ${frame}\n${source.replace(target, replacement)}`
}

export function filterBrowserKeybinds(source: string): string {
  const browserSet = `const BROWSER_UNSUPPORTED_KEYBINDS = new Set([\n  'session.newTab', 'session.newWindow', 'session.next', 'session.prev', 'view.toggleTabStrip',\n  'view.showBrowser', 'view.toggleHud', 'view.showTerminal', 'view.newTerminal',\n  'view.nextTerminal', 'view.prevTerminal', 'view.closeTerminal',\n  'view.terminalCopy', 'view.terminalPaste', 'hud.snapToPointer',\n  'view.findInPage', 'view.findNext', 'view.findPrevious'\n])\n`
  const actionTarget = '  const allActions = useStore($offeredKeybindActions)'
  const readonlyTarget = '  const [query, setQuery] = useState(\'\')'
  if (source.includes('BROWSER_UNSUPPORTED_KEYBINDS')) return source
  const screenshotTarget = 'return <ShortcutSettings includeScreenshot={subpage === undefined} />'
  if (source.split(actionTarget).length !== 2 || source.split(readonlyTarget).length !== 2 || source.split(screenshotTarget).length !== 2) {
    throw new Error('Browser keybind contract changed')
  }
  const output = source.replace('function ShortcutSettings(', browserSet + '\nfunction ShortcutSettings(')
    .replace(actionTarget, actionTarget + '.filter(action => !BROWSER_UNSUPPORTED_KEYBINDS.has(action.id))')
    .replace('function matchShortcuts(', "const browserReadonly = KEYBIND_READONLY.filter(shortcut => !BROWSER_UNSUPPORTED_KEYBINDS.has(shortcut.id))\n\nfunction matchShortcuts(")
    .replace('const readonly = KEYBIND_READONLY.filter', 'const readonly = browserReadonly.filter')
    .replace('readonly: KEYBIND_READONLY', 'readonly: browserReadonly')
    .replace(screenshotTarget, 'return <ShortcutSettings includeScreenshot={false} />')
  if (!output.includes('BROWSER_UNSUPPORTED_KEYBINDS') || output.includes('return KEYBIND_READONLY.filter')) throw new Error('Browser keybind transform was partially modified')
  return output
}
