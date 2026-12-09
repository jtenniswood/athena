import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'
import { createBuildModuleLoader } from './renderer-adapter.mjs'

const root = path.resolve('apps/web-desktop')
const { projectRendererController } = createBuildModuleLoader().load(path.join(root, 'build/renderer/controller.ts'))

test('sidebar view extraction preserves live controller hooks and captured command owners', () => {
  const original = `export function EnginePanel({ owner }: { owner: string }) {
    const selected = useOwner(owner)
    const rows = useRows(selected)
    const decoration = <OldTitle />
    const saveRow = (id: string) => { return save(selected, id) }
    return <OldPanel title={decoration}>{rows}</OldPanel>
  }`
  const source = projectRendererController(original, 'EnginePanel', '<BrowserPanel model={{ owner: selected, rows, saveRow }} />', ['decoration'])
  const calls = [], writes = []
  let rows = ['first']
  const context = vm.createContext({ exports: {}, BrowserPanel: 'browser',
    React: { createElement: (type, props) => ({ type, props }) },
    useOwner: owner => { calls.push(owner); return owner },
    useRows: () => rows, save: (owner, id) => writes.push([owner, id])
  })
  vm.runInContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText, context)
  const first = context.exports.EnginePanel({ owner: 'research' })
  rows = ['second']
  const second = context.exports.EnginePanel({ owner: 'writer' })
  first.props.model.saveRow('shared-id')
  second.props.model.saveRow('shared-id')
  assert.deepEqual(calls, ['research', 'writer'])
  assert.deepEqual(writes, [['research', 'shared-id'], ['writer', 'shared-id']])
  assert.deepEqual(first.props.model.rows, ['first'])
  assert.deepEqual(second.props.model.rows, ['second'])
  assert.equal(first.type, 'browser')
})

test('sidebar view extraction rejects ambiguous returns and removed presentation seams', () => {
  for (const source of [
    'function Different() { return null }',
    'function Panel() {}',
    'function Panel() { return null; return null }'
  ]) assert.throws(() => projectRendererController(source, 'Panel', '<BrowserPanel />'), /controller/)
  assert.throws(() => projectRendererController('function Panel() { return null }', 'Panel', '<BrowserPanel />', ['missing']), /binding/)
})

test('project presentation shows all rows without expansion or paging', () => {
  const { useBrowserProjectController } = createBuildModuleLoader().load(path.join(root, 'build/renderer/transforms/sidebar.ts'))
  const original = readFileSync(path.join(root, '../desktop/src/app/chat/sidebar/projects/overview-row.tsx'), 'utf8')
  const output = useBrowserProjectController(original, root)
  assert.match(output, /useWorkspaceNodeOpen\(project.id\)/)
  assert.match(output, /latestProjectSessions\(project, Infinity\)/)
  assert.match(output, /BrowserProjectControllerSurface/)
  if (original.includes('ProjectOverviewPresentation')) {
    assert.ok(output.includes(original.replace('export function ProjectOverviewRow(', 'function HermesProjectOverviewRow(')))
    assert.match(output, /presentation=\{BrowserProjectControllerSurface\}/)
  } else {
    assert.match(output, /rows: renderRows\?\.\(recent\)/)
    const browserRow = output.slice(output.indexOf('export function ProjectOverviewRow('))
    assert.doesNotMatch(browserRow, /const page =|useOverviewProjectExpansion\(|offerShowAll|setExpanded/)
    assert.doesNotMatch(output, /const shell =|const labelLink =|const lead =/)
  }
})

test('worktree creation retains the captured lane owner and refuses creation after a failed branch switch', async () => {
  const { useBrowserWorkspaceController } = createBuildModuleLoader().load(path.join(root, 'build/renderer/transforms/sidebar.ts'))
  const original = readFileSync(path.join(root, '../desktop/src/app/chat/sidebar/projects/workspace-group.tsx'), 'utf8')
  const output = useBrowserWorkspaceController(original, root)
  const tree = ts.createSourceFile('workspace.tsx', output, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const functions = tree.statements.filter(statement => ts.isFunctionDeclaration(statement)).map(statement => statement.getText(tree)).join('\n')
  const calls = [], errors = []
  let fail = false
  const context = vm.createContext({ exports: {}, BrowserWorkspaceControllerSurface: 'browser-worktree',
    React: { createElement: (type, props) => ({ type, props }) },
    useI18n: () => ({ t: { sidebar: {}, statusStack: { coding: { switchFailed: label => label } } } }),
    $sessionProfilesUsage: 'usage', $sidebarSessionRankIds: 'rank', $sidebarShowAllSessions: 'all',
    useStoreSelector: () => undefined, useStore: key => key === 'all' ? false : [],
    useWorkspaceNodeOpen: () => [true, () => {}], rankSessions: rows => rows,
    SIDEBAR_GROUP_PAGE: 5, PROJECT_PREVIEW_COUNT: 5,
    useRevealedRows: rows => ({ shown: rows.slice(0, 5), more: Math.max(0, rows.length - 5), showMore() {} }),
    setWorkspaceNodeOpen: id => calls.push(['open', id]),
    listRepoBranches: async (path, owner) => { calls.push(['branches', path, owner.profile]); return [] },
    laneSwitchTarget: group => group.label,
    switchBranchInRepo: async (path, branch, owner) => { calls.push(['switch', path, branch, owner.profile]); if (fail) throw Error('refused') },
    notifyError: err => errors.push(err.message)
  })
  vm.runInContext(ts.transpileModule(functions, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText, context)
  const create = profile => {
    const view = context.exports.SidebarWorkspaceGroup({
      group: { id: 'same-lane-id', label: 'main', path: `/repo-${profile}`, mode: 'workspace', isMain: true, sessions: Array.from({ length: 60 }, (_, index) => ({ id: `chat-${index}` })) },
      owner: { connectionId: 'shared', profile }, renderRows: rows => rows,
      onNewSession: path => calls.push(['create', profile, path])
    })
    return typeof view.type === 'function' ? view.type(view.props) : view
  }
  const first = create('research'), second = create('writer')
  assert.equal(first.type, 'browser-worktree')
  assert.equal(first.props.model.rows.length, 60, 'a workspace renders beyond both the preview and page limits')
  assert.equal(first.props.model.rows.at(-1).id, 'chat-59')
  await first.props.model.handleNewSession()
  await second.props.model.handleNewSession()
  assert.deepEqual(calls.filter(call => call[0] === 'switch'), [
    ['switch', '/repo-research', 'main', 'research'], ['switch', '/repo-writer', 'main', 'writer']
  ])
  assert.deepEqual(calls.filter(call => call[0] === 'create'), [
    ['create', 'research', '/repo-research'], ['create', 'writer', '/repo-writer']
  ])
  fail = true
  await first.props.model.handleNewSession()
  assert.equal(calls.filter(call => call[0] === 'create').length, 2)
  assert.deepEqual(errors, ['refused'])
})

test('a renderer with the sidebar presentation context keeps its controller body intact', () => {
  const { useBrowserSidebarController } = createBuildModuleLoader().load(path.join(root, 'build/renderer/transforms/sidebar.ts'))
  const source = `import { ChatSidebarPresentationContext } from './presentation'
interface ChatSidebarProps { owner: string }
export function ChatSidebar(props: ChatSidebarProps) {
  const presentation = useContext(ChatSidebarPresentationContext)
  const current = readPrivateControllerState(props.owner)
  if (presentation) return presentation.render(current)
  return <DesktopSidebar />
}`
  const output = useBrowserSidebarController(source, root)
  assert.ok(output.includes(source.replace('export function ChatSidebar(', 'function HermesChatSidebar(')))
  assert.doesNotMatch(output, /BrowserSidebarControllerSurface|useBrowserProfileGroups|resolveManualSessionOrderIds/)
  const context = vm.createContext({
    exports: {},
    React: { createElement: (type, props, child) => ({ type, props, child }) },
    require(specifier) {
      if (specifier === './presentation') return { ChatSidebarPresentationContext: { Provider: 'sidebar-context' } }
      assert.equal(specifier, path.join(root, 'src/upstream/sidebar'))
      return { useBrowserSidebarPresentation: () => ({ render: model => ({ view: 'athena', model }) }) }
    },
    useContext: () => selected,
    readPrivateControllerState: owner => ({ owner, rows: ['shared'] })
  })
  let selected
  vm.runInContext(ts.transpileModule(output, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React
  } }).outputText, context)
  const result = context.exports.ChatSidebar({ owner: 'research' })
  assert.equal(result.type, 'sidebar-context')
  assert.equal(result.child.props.owner, 'research')
  selected = result.props.value
  assert.equal(result.child.type(result.child.props).view, 'athena')
  assert.equal(result.child.type(result.child.props).model.owner, 'research')
})

test('the section presentation leaves Hermes row grouping and ordering code intact', () => {
  const { useBrowserSessionSection } = createBuildModuleLoader().load(path.join(root, 'build/renderer/transforms/sidebar.ts'))
  const source = `import type { SidebarSessionsSectionPresentation } from './section-presentation'
interface SidebarSessionsSectionProps { sectionId?: string; presentation?: SidebarSessionsSectionPresentation }
export function SidebarSessionsSection(props: SidebarSessionsSectionProps) {
  const rows = readControllerRows()
  return props.presentation?.Section({ model: { sectionId: props.sectionId }, children: rows })
}`
  const output = useBrowserSessionSection(source, root)
  assert.ok(output.includes(source.replace('export function SidebarSessionsSection(', 'function HermesSidebarSessionsSection(')))
  assert.match(output, /sectionId=\{browserSectionId \?\? props.sectionId\}/)
  assert.match(output, /presentation=\{browserSessionSectionPresentation\}/)
  assert.doesNotMatch(output, /renderBrowserRows|BrowserSessionReorderList|browserProfileListRows/)
})
