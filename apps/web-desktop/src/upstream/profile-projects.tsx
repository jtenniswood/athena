import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { WEB_CONNECTION_ID } from '../platform/connection'
import { hermesApi } from '@/api/client'
import { $profiles, normalizeProfileKey, type AgentProfileRoute } from '@/store/profile'
import { $sidebarAllProfilesAgentsGrouped } from '@/store/layout'
import type { SessionInfo } from '@/hermes'
import type { NewSessionSplitHandler } from '@/app/chat/new-session-drag'
import type { SidebarProjectTree, SidebarSessionGroup } from '@/app/chat/sidebar/projects'
import { useWorkspaceNodeOpen } from '@/app/chat/sidebar/projects/model'
import { BrowserProjectControllerSurface } from './sidebar-project'
import { $browserProfileProjectVisibility, browserProfileShowsProjects } from './profile-project-visibility'

type BrowserProfileProject = SidebarProjectTree & { savedProfiles?: ReadonlySet<string> }
type BrowserProfileProjectGroup = SidebarSessionGroup & { project: SidebarProjectTree }
type ProfileGroupOwner = Pick<SidebarSessionGroup, 'connectionId' | 'profile'>

const isSavedProject = (project: SidebarProjectTree) => !project.isAuto && !project.isNoProject

/** The combined tree has no owner for an empty project. Read each profile's saved IDs from the scoped tree. */
export function useBrowserProfileProjectOverview(projects: SidebarProjectTree[] | undefined, combined: boolean) {
  const profiles = useStore($profiles)
  const [savedIds, setSavedIds] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map())

  useEffect(() => {
    if (!combined || !projects?.some(isSavedProject)) return
    let current = true
    for (const { name } of profiles) {
      void hermesApi<{ projects: SidebarProjectTree[]; errors?: unknown[] }>({
        path: '/api/profiles/projects/tree?preview_limit=0', profile: name
      }).then(result => {
        if (!current || result.errors?.length) return
        const ids = new Set(result.projects.filter(isSavedProject).map(project => project.id))
        setSavedIds(previous => new Map(previous).set(name, ids))
      }).catch(() => { /* Keep the last successful ownership data until the next tree refresh. */ })
    }
    return () => { current = false }
  }, [combined, profiles, projects])

  return useMemo(() => combined ? projects?.map(project => isSavedProject(project) ? {
    ...project, savedProfiles: new Set(profiles.filter(({ name }) => savedIds.get(name)?.has(project.id)).map(({ name }) => name))
  } : project) : projects, [combined, profiles, projects, savedIds])
}

function profileRoute(sessions: SessionInfo[], group?: ProfileGroupOwner): AgentProfileRoute | undefined {
  const session = sessions[0]
  if (group?.profile) return { connectionId: group.connectionId ?? WEB_CONNECTION_ID, profile: group.profile }
  if (session) return { connectionId: session.connection_id ?? WEB_CONNECTION_ID, profile: session.profile ?? 'default' }
}

export function useBrowserProfileProjectsVisible() {
  const visibility = useStore($browserProfileProjectVisibility)
  const fallback = useStore($sidebarAllProfilesAgentsGrouped)
  return useCallback((profile: string | null | undefined) => browserProfileShowsProjects(visibility, normalizeProfileKey(profile), fallback),
    [visibility, fallback])
}

/** Use the backend's project membership, scoped to the rows of one profile. */
export function browserProfileProjectGroups(sessions: SessionInfo[], projects: BrowserProfileProject[], profileGroup?: ProfileGroupOwner): BrowserProfileProjectGroup[] {
  const owner = profileRoute(sessions, profileGroup)
  if (!owner) return []
  const remaining = new Set(sessions)
  const groups: BrowserProfileProjectGroup[] = []
  for (const project of projects.filter(project => !project.isNoProject)) {
    const members = new Set(project.sessionIds ?? [
      ...(project.previewSessions ?? []), ...project.repos.flatMap(repo => repo.groups.flatMap(group => group.sessions))
    ].map(session => session.id))
    const rows = sessions.filter(session => remaining.has(session) && members.has(session.id))
    if (!rows.length && !project.savedProfiles?.has(owner.profile)) continue
    rows.forEach(session => remaining.delete(session))
    groups.push({ id: JSON.stringify(['profile-project', owner.connectionId, owner.profile, project.id]),
      label: project.label, path: project.path, sessions: rows, mode: 'workspace', project })
  }
  const home = projects.find(project => project.isNoProject)
  if (remaining.size) groups.unshift({ id: JSON.stringify(['profile-project', owner.connectionId, owner.profile, 'home']),
    label: home?.label ?? 'Home', path: null, sessions: [...remaining], mode: 'workspace', isHome: true,
    project: home ?? { id: '__no_project__', label: 'Home', path: null, isNoProject: true, repos: [], sessionCount: remaining.size } })
  return groups
}

interface BrowserProfileProjectsProps {
  sessions: SessionInfo[]; projects: BrowserProfileProject[]; renderRows(items: SessionInfo[]): ReactNode
  profileGroup?: ProfileGroupOwner
  activeProjectId?: string | null
  onEnterProject?(id: string): void
  onNewSession?(path: string | null, owner?: AgentProfileRoute): void
  onNewSessionSplit?: NewSessionSplitHandler
}

/** Share project presentation and menus while keeping each profile's disclosure and rows separate. */
export function BrowserProfileProjectRow({ group, renderRows, activeProjectId, onEnterProject, onNewSession, onNewSessionSplit }: {
  group: BrowserProfileProjectGroup
} & Omit<BrowserProfileProjectsProps, 'sessions' | 'projects' | 'profileGroup'>) {
  const [open, toggleOpen] = useWorkspaceNodeOpen(group.id)
  const rowRef = useRef<HTMLDivElement>(null)
  const project = group.project
  return <BrowserProjectControllerSurface model={{
    project, isActive: project.id === activeProjectId, open, toggleOpen, rowRef,
    onEnter: onEnterProject, onNewSession, onNewSessionSplit,
    newSessionPath: project.path || project.repos.find(repo => repo.path)?.path || null,
    reorderable: false, dragging: false, hasRows: group.sessions.length > 0, rows: renderRows(group.sessions)
  }} />
}

export function renderBrowserProfileProjects({ sessions, projects, profileGroup, renderRows, activeProjectId, onEnterProject, onNewSession, onNewSessionSplit }: BrowserProfileProjectsProps) {
  const owner = profileRoute(sessions, profileGroup)
  return browserProfileProjectGroups(sessions, projects, profileGroup).map(group => <BrowserProfileProjectRow key={group.id} group={group} renderRows={renderRows}
    activeProjectId={activeProjectId} onEnterProject={onEnterProject} onNewSession={onNewSession ? path => onNewSession(path, owner) : undefined}
    onNewSessionSplit={onNewSessionSplit ? (dir, options) => onNewSessionSplit(dir, { ...options, profile: owner?.profile,
      route: owner }) : undefined} />)
}
