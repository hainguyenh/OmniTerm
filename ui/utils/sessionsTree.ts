import type { Connection, Workspace, WorkspaceFolder } from '../domain'

import type { StoredAgentSession } from './agentSessionStorage'
import { workspaceForConnection } from './workspaceIdentity'

export type SessionsFilter = 'all' | 'terminals' | 'agents' | 'resume'

export interface SessionsTreeTab {
  id: string
  connId: string
  name: string
}

export interface SessionNode {
  id: string
  name: string
  kind: 'terminal' | 'agent'
  /** Agent brand when `kind` is `agent`. */
  agent?: string
  /** Set for an agent chat: the task the row opens. */
  chat?: { taskId: string }
  /** Set for a session that is not open: it was cut off (`interrupted`) or kept by the user (`saved`). */
  stored?: { id: string; state: 'interrupted' | 'saved'; bookmarked: boolean }
}

/** An open (not archived) agent chat of the project; it may have no terminal tab. */
export interface SessionsTreeChat {
  /** The agent task. */
  id: string
  name: string
  /** Agent brand, as for a terminal; the provider id for an agent without one. */
  agent: string
  /** The project folder the chat works for. */
  cwd: string
  /** The pane whose session the chat holds now: the chat row stands for that pane. */
  tabId?: string
  /** That session, so it is not also listed as one to resume. */
  sessionId?: string
}

export interface SessionGroup {
  key: string
  /** Project or folder the sessions belong to; duplicates are numbered ("OmniTerm (2)"). */
  label: string
  /** The local folder the group stands for, when it is one: new sessions can start there. */
  cwd?: string
  sessions: SessionNode[]
}

/** The project groups of one workspace, or of the sessions outside every workspace. */
export interface SessionSection {
  key: string
  label: string
  /** Null for the sessions that belong to no workspace. */
  workspaceId: string | null
  groups: SessionGroup[]
}

export interface SessionsTreeInput {
  tabs: readonly SessionsTreeTab[]
  workspaces: readonly Workspace[]
  connById: (id: string) => Connection | undefined
  /** Sessions that are editor files rather than terminals are left out. */
  isEditor: (tabId: string) => boolean
  cwdOf: (tabId: string) => string | undefined
  agentOf: (tabId: string) => string | undefined
  filter: SessionsFilter
  chats?: readonly SessionsTreeChat[]
  /** Agent sessions remembered by the app; only the ones without an open tab are listed. */
  stored?: readonly StoredAgentSession[]
  /**
   * The workspace the tree shows: its sessions by project, including enabled projects without
   * sessions under "All". Null shows every workspace with sessions, then sessions with no workspace.
   */
  scopeWorkspaceId: string | null
}

interface Project {
  key: string
  label: string
  cwd?: string
}

interface Placement {
  workspace: Workspace | null
  project: Project
}

export const NO_WORKSPACE_SECTION = 'section:none'

const lastSegment = (path: string): string => path.replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? path
const normalized = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

const folderProject = (folder: WorkspaceFolder): Project => ({
  key: `dir:${normalized(folder.path)}`,
  label: folder.name?.trim() || lastSegment(folder.path),
  cwd: folder.path,
})

/** The innermost project folder of `workspaces` that `cwd` lies in. */
function innermostFolder(cwd: string, workspaces: readonly Workspace[]): Placement | null {
  const dir = normalized(cwd)
  let found: { workspace: Workspace; folder: WorkspaceFolder; length: number } | null = null
  for (const workspace of workspaces) {
    for (const folder of workspace.folders ?? []) {
      const root = normalized(folder.path)
      const inside = dir === root || dir.startsWith(`${root}/`)
      if (inside && (!found || root.length > found.length)) found = { workspace, folder, length: root.length }
    }
  }
  return found ? { workspace: found.workspace, project: folderProject(found.folder) } : null
}

/**
 * The workspace project folder `cwd` lies in. Workspaces can share a folder (a multi-folder
 * workspace often holds projects that also have their own workspace), so the `preferred` ones are
 * asked first, in order: otherwise a session of the workspace shown would land in whichever
 * workspace was created first, and the scoped tree would hide it.
 */
function folderOf(cwd: string | undefined, workspaces: readonly Workspace[], preferred: readonly (Workspace | null | undefined)[] = []): Placement | null {
  if (!cwd) return null
  for (const workspace of preferred) {
    const inside = workspace ? innermostFolder(cwd, [workspace]) : null
    if (inside) return inside
  }
  return innermostFolder(cwd, workspaces)
}

/**
 * Where an open session belongs: the workspace project folder it runs in, else its connection's
 * workspace with the folder it runs in (or, for a remote connection, the connection) as project.
 */
function placeTab(tab: SessionsTreeTab, input: SessionsTreeInput, scoped: Workspace | null): Placement {
  const conn = input.connById(tab.connId)
  const cwd = input.cwdOf(tab.id) ?? conn?.localCwd
  const workspace = workspaceForConnection([...input.workspaces], conn) ?? null
  const inFolder = folderOf(cwd, input.workspaces, [scoped, workspace])
  if (inFolder) return inFolder
  if (cwd) return { workspace, project: { key: `dir:${normalized(cwd)}`, label: lastSegment(cwd), ...(conn?.type === 'LOCAL' ? { cwd } : {}) } }
  return { workspace, project: { key: `conn:${tab.connId}`, label: conn?.name || tab.name } }
}

/** A folder of no workspace: its own group outside every workspace. */
const strayFolder = (cwd: string): Placement =>
  ({ workspace: null, project: { key: `dir:${normalized(cwd)}`, label: lastSegment(cwd), cwd } })

/** Where a chat belongs: its project folder, else where the pane it stands for would be. */
function placeChat(chat: SessionsTreeChat, tab: SessionsTreeTab | undefined, input: SessionsTreeInput, scoped: Workspace | null): Placement {
  const paneWorkspace = tab ? workspaceForConnection([...input.workspaces], input.connById(tab.connId)) : null
  return folderOf(chat.cwd, input.workspaces, [scoped, paneWorkspace])
    ?? (tab ? placeTab(tab, input, scoped) : strayFolder(chat.cwd))
}

/** Where a remembered session belongs; it only knows its folder. */
function placeStored(session: StoredAgentSession, input: SessionsTreeInput, scoped: Workspace | null): Placement {
  const inFolder = folderOf(session.cwd, input.workspaces, [scoped])
  if (inFolder) return inFolder
  if (session.cwd) return strayFolder(session.cwd)
  return { workspace: null, project: { key: `stored:${session.id}`, label: session.folderName ?? 'Workspace' } }
}

const OTHERS: Project = { key: 'others', label: 'Others' }

function isStrayFolder(project: Project, workspace: Workspace): boolean {
  return project.key.startsWith('dir:') && !(workspace.folders ?? []).some((folder) => folderProject(folder).key === project.key)
}

function isResumable(session: StoredAgentSession): boolean {
  return session.state === 'interrupted' || session.state === 'saved'
}

/**
 * Number of remembered sessions the tree lists, waiting to be resumed or discarded. Counted from
 * the tree, so the Resume chip never counts a session of another workspace the scoped tree hides.
 */
export function storedSessionCount(sections: readonly SessionSection[]): number {
  let count = 0
  for (const section of sections) {
    for (const group of section.groups) count += group.sessions.filter((node) => node.stored).length
  }
  return count
}

/** Two different projects can share a folder name; number them so rows stay distinguishable. */
function numbered(groups: readonly SessionGroup[]): SessionGroup[] {
  const seen = new Map<string, number>()
  return groups.map((group) => {
    const count = (seen.get(group.label) ?? 0) + 1
    seen.set(group.label, count)
    return count === 1 ? group : { ...group, label: `${group.label} (${count})` }
  })
}

/**
 * Groups open terminal and agent sessions and agent chats by workspace and project, in first-seen
 * order, applying the filter chip. A chat that holds a pane's session takes that pane's row.
 * Interrupted and bookmarked agent sessions without an open tab follow the open ones. "All" in a
 * scoped workspace also lists its enabled projects before they have a session.
 */
export function buildSessionsTree(input: SessionsTreeInput): SessionSection[] {
  const scoped = input.scopeWorkspaceId === null ? null : input.workspaces.find((w) => w.id === input.scopeWorkspaceId) ?? null
  const shown = scoped ? [scoped] : input.workspaces
  const sections = new Map<string, Map<string, SessionGroup>>()
  const sectionKey = (workspace: Workspace | null) => (workspace ? `section:${workspace.id}` : NO_WORKSPACE_SECTION)
  for (const workspace of shown) sections.set(sectionKey(workspace), new Map())
  if (!scoped) sections.set(NO_WORKSPACE_SECTION, new Map())

  // Seed enabled project rows under "All" in workspace order; filtered views only add matches.
  if (scoped && input.filter === 'all') {
    const groups = sections.get(sectionKey(scoped))
    for (const folder of scoped.folders ?? []) {
      if (folder.disabled) continue
      const project = folderProject(folder)
      groups?.set(project.key, { ...project, sessions: [] })
    }
  }

  const add = (placement: Placement, node: SessionNode) => {
    // A session outside the scoped workspace has no section and is not listed. A running AI agent
    // or open chat that belongs to no workspace at all (its project was removed, or it runs outside
    // every project) still shows under the scoped workspace instead of vanishing while it runs.
    const groups = sections.get(sectionKey(placement.workspace))
      ?? (placement.workspace === null && node.kind === 'agent' && scoped ? sections.get(sectionKey(scoped)) : undefined)
    if (!groups) return
    // In the scoped tree, a local folder that is none of the workspace's projects (a git worktree
    // outside the project, a folder an agent moved to) says nothing the user can place: such
    // sessions share one "Others" group instead of a group per stray folder.
    const project = scoped && isStrayFolder(placement.project, scoped) ? OTHERS : placement.project
    const group = groups.get(project.key) ?? { ...project, sessions: [] }
    groups.set(project.key, group)
    group.sessions.push(node)
  }

  const chats = input.chats ?? []
  const listedChats = new Set<string>()
  const addChat = (chat: SessionsTreeChat, tab?: SessionsTreeTab) => {
    listedChats.add(chat.id)
    if (input.filter === 'terminals' || input.filter === 'resume') return
    add(placeChat(chat, tab, input, scoped), {
      id: `chat:${chat.id}`, name: chat.name, kind: 'agent', agent: chat.agent, chat: { taskId: chat.id },
    })
  }

  for (const tab of input.tabs) {
    if (input.isEditor(tab.id) || input.filter === 'resume') continue
    const agent = input.agentOf(tab.id)
    // The pane's CLI has exited for the chat (the process scan may still report it for a moment).
    // Another agent running there now is a session of its own.
    const chat = chats.find((item) => item.tabId === tab.id)
    if (chat && (!agent || agent === chat.agent)) {
      addChat(chat, tab)
      continue
    }
    const kind = agent ? 'agent' : 'terminal'
    if (input.filter === 'agents' && kind !== 'agent') continue
    if (input.filter === 'terminals' && kind !== 'terminal') continue
    add(placeTab(tab, input, scoped), { id: tab.id, name: tab.name, kind, agent })
  }
  for (const chat of chats) if (!listedChats.has(chat.id)) addChat(chat)
  if (input.filter !== 'terminals') {
    for (const session of input.stored ?? []) {
      if (!isResumable(session)) continue
      if (chats.some((chat) => chat.agent === session.agent && chat.sessionId === session.sessionId)) continue
      add(placeStored(session, input, scoped), {
        id: `stored:${session.id}`,
        name: session.title ?? session.folderName ?? 'Untitled session',
        kind: 'agent',
        agent: session.agent,
        stored: { id: session.id, state: session.state as 'interrupted' | 'saved', bookmarked: Boolean(session.bookmarked) },
      })
    }
  }

  const labels = new Map(shown.map((workspace) => [sectionKey(workspace), workspace]))
  return [...sections.entries()].flatMap(([key, groups]) => {
    const listed = [...groups.values()]
      .sort((a, b) => Number(a.key === OTHERS.key) - Number(b.key === OTHERS.key))
    if (!listed.length && !scoped) return []
    const workspace = labels.get(key) ?? null
    return [{ key, label: workspace?.name ?? 'No workspace', workspaceId: workspace?.id ?? null, groups: numbered(listed) }]
  })
}
