import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import registry from './compatibility-registry.json'
const fixtures = registry.filter(entry => entry.kind === 'renderer-transform')

export function redirectAssistantRuntimeHooks(source: string): string {
  return source.replace(/import\s*\{([^}]+)\}\s*from '@assistant-ui\/react'/, (declaration, names: string) => {
    const imports = names.split(',').map(name => name.trim()).filter(Boolean)
    const legacy = imports.filter(name => ['useComposerRuntime', 'useMessageRuntime', 'useThreadRuntime'].includes(name))
    if (!legacy.length) throw new Error('Renderer runtime hooks changed')
    const current = imports.filter(name => !legacy.includes(name))
    return `import { ${current.join(', ')} } from '@assistant-ui/react'\nimport { ${legacy.join(', ')} } from 'hermes:web-assistant-ui-runtime'`
  })
}

export function exposeGoalResumeAction(code: string): string {
  const start = '              accessory={\n                <DropdownMenu'
  const end = '                </DropdownMenu>\n              }'
  if (code.split(start).length !== 2 || code.split(end).length !== 2) {
    throw new Error('Goal header actions changed')
  }
  return code.replace(start, `              accessory={
                <>
                  {(visibleState === 'paused' || visibleState === 'waiting') && (
                    <Button
                      aria-label={visibleState === 'waiting' ? ctrl.resumeNow : ctrl.resumeGoal}
                      disabled={isBusy}
                      loading={pendingAction === 'goal.resume' || pendingAction === 'goal.unwait'}
                      onClick={() => void handleAction(visibleState === 'waiting' ? 'goal.unwait' : 'goal.resume')}
                      size="xs"
                      type="button"
                      variant="secondary"
                    >
                      <Codicon name="play" size="0.8rem" />
                      {visibleState === 'waiting' ? ctrl.resumeNow : ctrl.resumeGoal}
                    </Button>
                  )}
                <DropdownMenu`).replace(end, `                </DropdownMenu>
                </>
              }`)
}

function rewrite(code: string, id: string): { code: string; map: null } | null {

    const normalizedId = id.replaceAll('\\', '/').split('?')[0]
    if (normalizedId.endsWith('/desktop/src/lib/browser-uploads.ts')) {
      const limit = 'export const BROWSER_UPLOAD_MAX_BYTES = 16 * 1024 * 1024'
      if (code.split(limit).length !== 2) throw new Error('Browser attachment limit changed')
      return {
        code: code.replace(limit, 'export const BROWSER_UPLOAD_MAX_BYTES = 25 * 1024 * 1024')
          .replace('the 16 MiB file-read cap', 'the file-read cap'),
        map: null
      }
    }
    if (normalizedId.endsWith('/desktop/src/lib/clipboard.ts')) {
      // Browser copy controls share the bridge's native API and selection fallback.
      const target = '  const clipboard = navigator.clipboard'
      const start = code.indexOf(target)
      if (start < 0) throw new Error('Browser clipboard routing no longer matches the renderer source')
      const route = `  if (window.__HERMES_WEB_BRIDGE__ && window.hermesDesktop?.writeClipboard) {
    if (!await window.hermesDesktop.writeClipboard(text)) throw new Error('Could not copy text to the clipboard')
    return
  }

`
      return { code: code.slice(0, start) + route + code.slice(start), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/components/assistant-ui/thread/assistant-message.tsx') || normalizedId.endsWith('/desktop/src/components/assistant-ui/thread/use-message-reactions.ts') || normalizedId.endsWith('/desktop/src/components/assistant-ui/tool/tool-step.ts')) {
      return { code: redirectAssistantRuntimeHooks(code), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/app/chat/composer/status-stack/session-control-goal.tsx')) {
      return { code: exposeGoalResumeAction(code), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/components/assistant-ui/markdown-text.tsx')) {
      const target = '            remarkPlugins={REMARK_PLUGINS}'
      const anchor = "import { defaultRemarkPlugins } from 'streamdown'\n"
      if (code.split(target).length !== 2 || code.split(anchor).length !== 2) throw new Error('Response Markdown plugin configuration changed')
      const codePlugin = '  const code = useCodePlugin()'
      const codeLoader = 'function useCodePlugin(): CodePlugin | null {'
      const unloadGuard = '    if (plugin) {'
      if ([codePlugin, codeLoader, unloadGuard, '  }, [plugin])'].some(anchor => code.split(anchor).length !== 2)) {
        throw new Error('Response Markdown code loader changed')
      }
      // A fence inside a quoted or nested block can also require highlighting.
      code = code.replace(codePlugin, '  const code = useCodePlugin(/(?:```|~~~)/.test(text))')
        .replace(codeLoader, 'function useCodePlugin(needsHighlighting: boolean): CodePlugin | null {')
        .replace(unloadGuard, '    if (plugin || !needsHighlighting) {')
        .replace('  }, [plugin])', '  }, [plugin, needsHighlighting])')
      const imports = `import type { Root } from 'hast'
import { externalUrlTarget } from '@hermes/shared'
import { SKIP, visitParents } from 'unist-util-visit-parents'
`
      const inlineLinks = `
// Walk the parsed HTML tree so existing links and fenced code can be skipped.
function rehypeInlineUrlLinks() {
  return (tree: Root) => {
    visitParents(tree, 'element', node => {
      if (node.tagName === 'a' || node.tagName === 'pre') return SKIP
      const child = node.children[0]
      if (node.tagName !== 'code' || node.children.length !== 1 || child.type !== 'text') return
      if (inlineHttpUrl.test(child.value) && externalUrlTarget(child.value)) {
        node.children = [{ type: 'element', tagName: 'a', properties: { href: child.value }, children: [child] }]
      }
      return SKIP
    })
  }
}
const inlineHttpUrl = ${/^https?:\/\/[^/\s\\][^\s\\]*$/i}
const INLINE_URL_REHYPE_PLUGINS = [...Object.values(defaultRehypePlugins), rehypeInlineUrlLinks]
`
      return {
        code: code.replace(anchor, "import { defaultRehypePlugins, defaultRemarkPlugins } from 'streamdown'\n" + imports + inlineLinks)
          .replace(target, '            rehypePlugins={previewOnly ? undefined : INLINE_URL_REHYPE_PLUGINS}\n' + target),
        map: null
      }
    }
    if (normalizedId.endsWith('/desktop/src/lib/markdown-preprocess.ts')) {
      // HTML attributes already own their URLs. Keep bare-URL autolinking
      // from inserting angle brackets inside href/src attribute values.
      const target = '  `(${['
      if (code.split(target).length !== 2) throw new Error('Browser HTML link preprocessing no longer matches the renderer source')
      const htmlTag = '    String.raw`' + /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:"[^"]*"|'[^']*'|[^>"'])*>/.source + '`, '
      return { code: code.replace(target, target + '\n' + htmlTag), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/lib/external-link.tsx')) {
      // Athena has no desktop browser pane. Open synchronously through the
      // browser bridge while the click still grants popup permission.
      const target = '    options.native ||'
      if (code.split(target).length !== 2) throw new Error('Browser external link routing no longer matches the renderer source')
      return { code: code.replace(target, '    window.__HERMES_WEB_BRIDGE__ ||\n' + target), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/store/gateway-reconnect.ts')) {
      const target = '/** Toast button'
      if (code.split(target).length !== 2) throw new Error('Browser credential reconnect no longer matches its owner')
      const command = `/** Credential changes start a new dial after an older recovery settles. */
export async function reconnectGatewayAfterPending(options?: GatewayReconnectOptions): Promise<void> {
  if (inFlight) await inFlight.catch(() => undefined)
  return reconnectGateway(options)
}

`
      return { code: code.replace(target, command + target), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/app/gateway/hooks/use-gateway-boot.ts')) {
      // Browser profile selection scopes the sidebar; a background Bot socket
      // becoming ready must not replace an explicit user choice.
      const target = `onActiveRouteChanged: profile => {
        const key = normalizeProfileKey(profile)`
      const primary = '    function primaryProfileOverride(connection: HermesConnection): null | string | undefined {'
      if (code.split(primary).length !== 2) throw new Error('Browser primary profile contract changed')
      code = code.replace(primary, primary + `
      // Athena tabs may start on any served profile; their native socket ticket binds that profile.
      if (window.__HERMES_WEB_BRIDGE__) return windowProfileOverride() ?? connection.profile
`)
      let patched = code.replace(target, `${target}
        if (window.__HERMES_WEB_BRIDGE__ && window.__HERMES_WEB_ACTIVE_PROFILE__) {
          return
        }`)
      if (patched === code) throw new Error('Browser profile commit guard no longer matches gateway boot')
      // Credentials refresh the configured gateway; completed boots retain their chat context.
      const switchTarget = '        switchToken = beginGatewaySwitch()'
      if (patched.split(switchTarget).length !== 2) throw new Error('Browser connection apply no longer matches gateway boot')
      patched = patched.replace(switchTarget, `        if (window.__HERMES_WEB_BRIDGE__ && bootCompleted) {
          await reconnectGatewayAfterPending()
          return
        }

${switchTarget}`)
      const appliedTarget = 'desktop.onConnectionApplied?.(detail => void softSwitch(detail))'
      if (patched.split(appliedTarget).length !== 2) throw new Error('Browser connection completion no longer matches gateway boot')
      patched = patched.replace(appliedTarget, 'desktop.onConnectionApplied?.(detail => softSwitch(detail))')
      const importTarget = '  reconnectGateway,\n  registerGatewayReconnect,'
      if (patched.split(importTarget).length !== 2) throw new Error('Browser reconnect imports no longer match gateway boot')
      patched = patched.replace(importTarget, '  reconnectGateway,\n  reconnectGatewayAfterPending,\n  registerGatewayReconnect,')
      return { code: patched, map: null }
    }
    if (normalizedId.endsWith('/desktop/src/components/boot-failure-overlay.tsx')) {
      const recovery = '  const { actions, hint } = resolveRecoveryActions({'
      if (code.split(recovery).length !== 2) throw new Error('Browser gateway recovery action owner changed')
      let patched = code.replace(recovery, `  const { actions, hint } = window.__HERMES_WEB_BRIDGE__
    ? {
        actions: [
          ...(remoteReauth
            ? [{ key: 'signin', label, onClick: () => void signInRemote(), icon: <LogIn />, busy: 'signin' } satisfies RecoveryAction]
            : []),
          { key: 'settings', label: copy.gatewaySettings, onClick: () => setView('connect'), variant: remoteReauth ? 'secondary' : undefined },
          { key: 'retry', label: copy.retry, variant: 'secondary', busy: 'retry', onClick: () => {
            setBusy('retry')
            void window.hermesDesktop.applyConnectionConfig({ mode: 'remote' })
              .catch(error => notifyError(error, 'Could not reconnect'))
              .finally(() => setBusy(null))
          } }
        ] satisfies RecoveryAction[],
        hint: remoteReauth
          ? 'Sign in to restore your gateway session. Your chats and settings are preserved.'
          : 'Reconnect to the configured gateway, or check its settings if the problem continues.'
      }
    : resolveRecoveryActions({`)
      patched = patched.replace(
        "      await desktop?.oauthLogoutConnectionConfig?.(remoteReauth.url)",
        "      if (!window.__HERMES_WEB_BRIDGE__) await desktop?.oauthLogoutConnectionConfig?.(remoteReauth.url)"
      )
      patched = patched.replace(
        '<Button onClick={openLogs} variant="ghost">',
        '{!window.__HERMES_WEB_BRIDGE__ && <Button onClick={openLogs} variant="ghost">'
      ).replace('{copy.openLogs}\n              </Button>', '{copy.openLogs}\n              </Button>}')
      return { code: patched, map: null }
    }

    if (normalizedId.endsWith('/desktop/src/store/composer.ts')) {
      const target = '\n/**\n * Patch one asynchronous attachment occurrence'
      if (code.split(target).length !== 2 || !code.includes('function syncPersistedDrafts(')) {
        throw new Error('Browser draft stash owner changed')
      }
      const registration = `
registerBrowserDraftSafety({
  snapshot: () => {
    beginBrowserDraftSnapshot()
    requestComposerDraftSync('flush', 'web-all')
    return {
      storageKey: SESSION_DRAFTS_STORAGE_KEY,
      texts: Object.fromEntries([...draftsBySession].filter(([, draft]) => draft.text).map(([key, draft]) => [key, draft.text])),
      attachments: $composerAttachments.get().length + [...draftsBySession.values()].reduce((count, draft) => count + draft.attachments.length, 0)
    }
  },
  flush: async () => {
    if (!navigator.locks) throw new Error('Shared draft locking is unavailable')
    await navigator.locks.request(SESSION_DRAFTS_STORAGE_KEY, () => {
      syncPersistedDrafts()
      if (!writeDraftStash(persistedDrafts, SESSION_DRAFTS_STORAGE_KEY)) throw new Error('Draft storage did not retain the write')
    })
  }
})
`
      return { map: null, code: `import { registerBrowserDraftSafety, beginBrowserDraftSnapshot } from 'hermes:web-draft-safety'\n` + code.replace(target, registration + target) }
    }
    if (normalizedId.endsWith('/desktop/src/app/chat/composer/hooks/use-composer-draft.ts')) {
      code = redirectAssistantRuntimeHooks(code)
      return { map: null, code: `import { blockBrowserDraftSnapshot } from 'hermes:web-draft-safety'\n` + code.replace(
        'onComposerDraftSyncRequest(({ mode, target: requested }) => {',
        `onComposerDraftSyncRequest(({ mode, target: requested }) => {
        if (requested === 'web-all') {
          if (queueEditStateRef.current || isBrowsingHistory(sessionIdRef.current)) {
            blockBrowserDraftSnapshot()
          } else {
            syncDraftRef.current(mode)
            // Ordinary saves can defer to another tab's newer stash. An update
            // must describe this editor's visible text so conflicting tabs refuse
            // activation. Never resurrect a draft cleared by another tab.
            const text = syncDraftFromEditor()
            const stashed = takeSessionDraft(draftScopeRef.current)
            if (mode === 'flush' && text && stashed.text !== text) {
              if (!stashed.text) blockBrowserDraftSnapshot('Another tab cleared this draft. Clear the stale text or copy it before updating.')
              else stashAt(draftScopeRef.current, text)
            }
          }
          return
        }`
      ) }
    }


    if (normalizedId.endsWith('/apps/desktop/src/sdk/index.ts') || normalizedId.endsWith('/desktop/src/sdk/index.ts')) {
      const retryableMarker = code.indexOf('const retryable')
      const throwError = retryableMarker < 0 ? -1 : code.indexOf('throw error', retryableMarker)
      const patched =
        throwError < 0
          ? code
          : `${code.slice(0, throwError)}if (options.workspaceMode === 'bots' && error instanceof Error && error.message === 'Session open was superseded by a newer selection.') {\n              return\n            }\n            ${code.slice(throwError)}`

      // Browser Bot navigation shares the main workspace. Desktop workspace
      // ownership can change while it dials, so use the Bot intent generation
      // at this commit owner instead of bypassing cancellation in the browser.
      const generationTarget = '    const generation = ++openSessionGeneration'
      const currentTarget = `      generation === openSessionGeneration &&
      (options.workspaceMode !== 'bots' ||`
      if (patched.split(generationTarget).length !== 2 || patched.split(currentTarget).length !== 2) throw new Error('Browser Bot selection generation target changed')
      const scoped = (`import { getBotOpenGeneration } from '@/plugins/hermes-bots/shared'\n` + patched)
        .replace(generationTarget, generationTarget + '\n    const botGeneration = getBotOpenGeneration()')
        .replace(currentTarget, `      generation === openSessionGeneration &&
      (window.__HERMES_WEB_BRIDGE__ && options.workspaceMode === 'bots'
        ? botGeneration === getBotOpenGeneration()
        : options.workspaceMode !== 'bots' ||`)
      const profileCommit = '      } else if (explicitRoute) {\n        setShowAllProfiles(true)'
      if (scoped.split(profileCommit).length !== 2) throw new Error('Browser Bot profile scope commit changed')
      const webPatched = scoped.replace(profileCommit, `      } else if (window.__HERMES_WEB_BRIDGE__ && window.__HERMES_WEB_ACTIVE_PROFILE__) {
        setShowAllProfiles(false)
      } else if (explicitRoute) {
        setShowAllProfiles(true)`)

      if (patched === code) {
        throw new Error('Bot Mode cancellation override no longer matches the SDK source')
      }

      return { code: webPatched, map: null }
    }

    if (
      normalizedId.endsWith('/apps/desktop/src/store/gateway.ts') ||
      normalizedId.endsWith('/desktop/src/store/gateway.ts')
    ) {
      const agentStart = code.indexOf('export async function ensureGatewayForAgent')
      const scopeMarker = 'const scope = registryBackendScopeKey(connectionId, profile)'
      const scopeMarkerStart = agentStart < 0 ? -1 : code.indexOf(scopeMarker, agentStart)
      const agentPatched =
        scopeMarkerStart < 0
          ? code
          : `${code.slice(0, scopeMarkerStart + scopeMarker.length)}
  if (window.__HERMES_WEB_BRIDGE__) {
    return !signal?.aborted
  }
${code.slice(scopeMarkerStart + scopeMarker.length)}`

      if (agentStart < 0 || scopeMarkerStart < 0) {
        throw new Error('Web agent activation fast path no longer matches the renderer source')
      }

      return { code: agentPatched, map: null }
    }
    if (normalizedId.endsWith('/desktop/src/store/connections.ts')) {
      const target = 'if (previous[connectionId] !== profile) {'
      if (code.split(target).length !== 2) throw new Error('Connection preference listener changed')
      return { code: code.replace(target, 'if (previous?.[connectionId] !== profile) {'), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/lib/hermes-cloud-agents.ts')) {
      const target = 'export const transferAvailable = (): boolean => !servedByHermesCloud()'
      if (code.split(target).length !== 2) throw new Error('Cloud transfer capability changed')
      return { code: code.replace(target, target + ' && Boolean(window.hermesDesktop?.connections)'), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/app/settings/backup-palette.ts')) {
      const imported = "import { servedByHermesCloud } from '@/lib/hermes-cloud-host'"
      const target = '...(servedByHermesCloud()'
      if (code.split(imported).length !== 2 || code.split(target).length !== 2) throw new Error('Cloud transfer palette changed')
      return { code: code.replace(imported, "import { transferAvailable } from '@/lib/hermes-cloud-agents'")
        .replace(target, '...(!transferAvailable()'), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/lib/browser-desktop-bridge.ts')) {
      // Athena persists its own owner ID. The native browser transport must
      // always address the configured origin, never a saved-gateway relay.
      const relays = "return (window as Window & { __HERMES_UI_SURFACE__?: string }).__HERMES_UI_SURFACE__ === 'webapp'"
      const active = '$connection.get()?.connectionId ?? LOCAL_CONNECTION_ID'
      if (code.split(relays).length !== 2 || code.split(active).length !== 2) {
        throw new Error('Browser bridge connection routing changed')
      }
      return { code: code.replace(relays, 'return false').replace(active, 'LOCAL_CONNECTION_ID'), map: null }
    }
    if (normalizedId.endsWith('/desktop/src/store/gateway-shared-route.ts')) {
      const target = 'export async function sharedPrimaryRoute(profile: string): Promise<boolean> {'
      if (code.split(target).length !== 2) throw new Error('Web shared-primary route changed')
      const patched = code.replace(target, target + `
  if (window.__HERMES_WEB_BRIDGE__) return true
`)
      return { code: patched, map: null }
    }

    if (
      normalizedId.endsWith('/apps/desktop/src/store/profile.ts') ||
      normalizedId.endsWith('/desktop/src/store/profile.ts')
    ) {
      const selectStart = code.indexOf('function selectProfile')
      const targetMarker = 'const target = normalizeProfileKey(name)'
      const targetStart = selectStart < 0 ? -1 : code.indexOf(targetMarker, selectStart)
      const targetEnd = targetStart < 0 ? -1 : targetStart + targetMarker.length
      const patched =
        targetStart < 0
          ? code
          : `${code.slice(0, targetEnd)}
  if (window.__HERMES_WEB_BRIDGE__) {
    window.__HERMES_WEB_ACTIVE_PROFILE__ = target
    return batch(() => {
      $showAllProfiles.set(false)
      $activeGatewayProfile.set(target)
    })
  }
${code.slice(targetEnd)}`

      if (selectStart < 0 || targetStart < 0) {
        if (code.includes('__HERMES_WEB_ACTIVE_PROFILE__ = target')) {
          return { code, map: null }
        }

        throw new Error('Web profile selection scope no longer matches the renderer source')
      }

      const commits = patched.split('\n    batch(() => {')
      if (commits.length !== 3) throw new Error('Browser profile publication guards no longer match profile activation')
      return { code: commits.join(`
    if (window.__HERMES_WEB_BRIDGE__ && window.__HERMES_WEB_ACTIVE_PROFILE__ && window.__HERMES_WEB_ACTIVE_PROFILE__ !== target) {
      return
    }
    batch(() => {`), map: null }
    }

    if (
      normalizedId.endsWith('/apps/desktop/src/plugins/hermes-bots/roster-actions.ts') ||
      normalizedId.endsWith('/desktop/src/plugins/hermes-bots/roster-actions.ts')
    ) {
      const withoutStaleFront = code.replace(/const fronted = focusExistingBotTab\(bot\)/, 'const fronted = window.__HERMES_WEB_BRIDGE__ ? null : focusExistingBotTab(bot)')
      const notifyStart = withoutStaleFront.lastIndexOf('notifyBotOpenFailure(error, bot,')
      const lineStart = notifyStart < 0 ? -1 : withoutStaleFront.lastIndexOf('\n', notifyStart) + 1
      const patched =
        lineStart < 0
          ? withoutStaleFront
          : `${withoutStaleFront.slice(0, lineStart)}      if (error instanceof Error && error.message === 'Session open was superseded by a newer selection.') {
        return false
      }

${withoutStaleFront.slice(lineStart)}`

      return { code: patched, map: null }
    }

    if (
      normalizedId.endsWith('/apps/desktop/src/app/session/hooks/use-session-list-actions.ts') ||
      normalizedId.endsWith('/desktop/src/app/session/hooks/use-session-list-actions.ts')
    ) {
      code = "import { $showAllProfiles } from '@/store/profile'\n" + code
      const patched = code
        .replaceAll('sidebarProfileForScope(profileScopeRef.current)', 'sidebarProfileForScope(window.__HERMES_WEB_BRIDGE__ && !$showAllProfiles.get() ? (window.__HERMES_WEB_ACTIVE_PROFILE__ ?? profileScopeRef.current) : profileScopeRef.current)')
        .replaceAll('sidebarProfileForScope(profileScope)', 'sidebarProfileForScope(window.__HERMES_WEB_BRIDGE__ && !$showAllProfiles.get() ? (window.__HERMES_WEB_ACTIVE_PROFILE__ ?? profileScope) : profileScope)')
        .replaceAll(
          'gatewayActivationEpoch() !== activationEpoch',
          '!window.__HERMES_WEB_BRIDGE__ && gatewayActivationEpoch() !== activationEpoch'
        )
        .replaceAll(
          'gatewayActivationEpoch() === activationEpoch',
          '(window.__HERMES_WEB_BRIDGE__ || gatewayActivationEpoch() === activationEpoch)'
        )
      const refreshed = patched.replace(
          /const loadMoreSessions\s*=\s*useCallback\(async\s*\(\)\s*=>\s*\{/,
          `  useEffect(() => {
    if (window.__HERMES_WEB_BRIDGE__) {
      void refreshSessions().catch(() => undefined)
    }
  }, [profileScope, refreshSessions])

  const loadMoreSessions = useCallback(async () => {`
      )

      if (refreshed === patched) {
        throw new Error('Web profile session refresh hook no longer matches the renderer source')
      }

      return { code: refreshed, map: null }
    }

    if (
      !normalizedId.endsWith('/apps/desktop/src/plugins/hermes-bots/canonical-chat.ts') &&
      !normalizedId.endsWith('/desktop/src/plugins/hermes-bots/canonical-chat.ts')
    ) {
      return null
    }

    // The desktop shell activates a profile-scoped agent before Bot Mode RPCs.
    // The web bridge already rides one shared gateway socket, so that extra
    // registry activation can create a second, non-landing socket and leave
    // the click waiting forever. Keep the web path on the shared socket.
    const botCode = code.replace(
      /if \(!route && typeof host\.ensureAgent === ['"]function['"]\) \{/,
      'if (false) {'
    )
    const webScopedBotCode = botCode.replace(
      /const \{ bot, name, route \} = botOwner\(owner\);?\s+const ownerKey = botWorkspaceOwnerKey\(bot\);?/,
      `let { bot, name, route } = botOwner(owner)
  if (window.__HERMES_WEB_BRIDGE__ && !route) {
    route = { connectionId: 'web-single', mode: 'remote', profile: name, targetProfile: name }
  }
  const ownerKey = botWorkspaceOwnerKey(bot)`
    )

    if (webScopedBotCode === botCode) {
      throw new Error('Bot Mode web owner route no longer matches the renderer source')
    }
    const listing = "  try {\n    const res = await requestForBot<{ sessions?: CanonicalChatRow[] }>("
    if (webScopedBotCode.split(listing).length !== 2) throw new Error('Browser Bot Chat listing owner changed')
    const webCanonicalLookup = webScopedBotCode
      .replace('awaitHydration: !background,', 'awaitHydration: window.__HERMES_WEB_BRIDGE__ ? false : !background,')
      .replace(listing, `  try {
    const desktop = typeof window !== 'undefined' ? window.hermesDesktop : null

    if (window.__HERMES_WEB_BRIDGE__ && query.title && typeof desktop?.api === 'function') {
      const response = await desktop.api<{ sessions?: CanonicalChatRow[] } | CanonicalChatRow[]>({
        path: '/api/profiles/sessions?limit=' + query.limit + '&offset=0&min_messages=0&archived=exclude&order=created&include_hidden=true&title=' + encodeURIComponent(query.title),
        profile: backendTargetProfile(route, name)
      })

      return Array.isArray(response) ? response : response.sessions ?? []
    }

    const res = await requestForBot<{ sessions?: CanonicalChatRow[] }>(`)
    const startMatch = /(?:export\s+)?async function openBotCanonicalChat\s*\(/.exec(webCanonicalLookup)
    const start = startMatch?.index ?? -1
    const end = start < 0 ? -1 : webCanonicalLookup.slice(start).search(/(?:export\s+)?async function prepareBotSource/) + start
    if (start < 0 || end < start) {
      return null
    }

    const functionSource = webCanonicalLookup
      .slice(start, end)
      .replace(/(?:export\s+)?async function openBotCanonicalChat\s*\(/, 'async function openBotCanonicalChatImpl(')
    const wrapper = `${functionSource}\n\nexport async function openBotCanonicalChat(owner: RosterRow | string, options: OpenCanonicalChatOptions = {}) {\n  const { background = false, openingStillCurrent = null } = options\n  const { key: ownerKey } = botOwner(owner)\n  const key = ownerKey + (background ? ':background' : ':foreground')\n  const pending = canonicalChatOpens.get(key)\n\n  if (pending) {\n    return pending\n  }\n\n  const run = openBotCanonicalChatImpl(owner, options)\n  canonicalChatOpens.set(key, run)\n  const clear = () => {\n    if (canonicalChatOpens.get(key) === run) {\n      canonicalChatOpens.delete(key)\n    }\n  }\n  run.then(clear, clear)\n\n  return run\n}\n`
    const transformed = `${webCanonicalLookup.slice(0, start)}const canonicalChatOpens = new Map()\n\n${wrapper}${webCanonicalLookup.slice(end)}`

    const guarded = transformed.replace(
      `  if (pending) {
    return pending
  }`,
      `  if (pending) {
    try {
      const result = await pending
      if (!openingStillCurrent || !openingStillCurrent()) return result
    } catch (error) {
      const current = typeof openingStillCurrent === 'function' && openingStillCurrent()
      const superseded = /superseded by a newer selection/i.test(String((error as { message?: unknown } | null)?.message || error))

      if (!current || !superseded) {
        throw error
      }
    }
  }`
    )

    const retried = guarded.replace(
      `  const run = openBotCanonicalChatImpl(owner, options)
  canonicalChatOpens.set(key, run)`,
      `  const run = openBotCanonicalChatImpl(owner, options).catch(async error => {
    const superseded = /superseded by a newer selection/i.test(String((error as { message?: unknown } | null)?.message || error))

    if (!superseded || !openingStillCurrent?.()) {
      throw error
    }

    return openBotCanonicalChatImpl(owner, options)
  })
  canonicalChatOpens.set(key, run)`
    )

    if (retried === guarded) {
      throw new Error('Bot Mode open-race guard no longer matches the generated wrapper')
    }

    if (retried === code) {
      throw new Error('Bot Mode open-race override no longer matches the renderer source')
    }

    return { code: retried, map: null }
}

export const compatibilityTransforms = fixtures
function rendererFixture(id: string) {
  const normalized = id.replaceAll('\\', '/').split('?')[0]
  return fixtures.find(item => normalized.endsWith('/desktop/src/' + item.module))
}

function renderFixture(code: string, id: string, name: string): string {
  const result = rewrite(code, id)
  if (!result || result.code === code) throw new Error(`Incomplete renderer compatibility transform: ${name}`)
  return result.code
}

/** Produce review text for a candidate source. The build uses transformRenderer. */
export function previewRendererTransform(code: string, id: string): string {
  const fixture = rendererFixture(id)
  return fixture ? '// hermes-web-compatibility:' + fixture.name + '\n' + renderFixture(code, id, fixture.name) : code
}

export function transformRenderer(code: string, id: string): { code: string; map: null } | null {
  const fixture = rendererFixture(id)
  if (!fixture) return null
  const marker = '// hermes-web-compatibility:' + fixture.name + '\n'
  if (code.startsWith(marker)) {
    if (digest(code.slice(marker.length)) !== fixture.outputHash) throw new Error(`Modified compatibility output: ${fixture.name}`)
    return { code, map: null }
  }
  if (digest(code) !== fixture.sourceHash) throw new Error(`Renderer compatibility changed: ${fixture.name} (${fixture.module}). Review this transform before updating its fixture.`)
  const result = renderFixture(code, id, fixture.name)
  if (digest(result) !== fixture.outputHash) {
    throw new Error(`Incomplete renderer compatibility transform: ${fixture.name}`)
  }
  return { code: marker + result, map: null }
}

function digest(code: string): string { return createHash('sha256').update(code).digest('hex') }

export function rendererCompatibilityPlugin(root: string): Plugin {
  return {
    name: 'hermes:renderer-compatibility',
    enforce: 'pre',
    buildStart() {
      for (const fixture of fixtures) transformRenderer(readFileSync(path.join(root, fixture.module!), 'utf8'), path.join(root, fixture.module!))
    },
    transform: transformRenderer
  }
}
