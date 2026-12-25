import { useEffect, useMemo } from 'react'

import { useEditorRegistry } from '../ide/editor/api'
import { useTabs } from '../ide/editor/core/controller'
import { draftFolder, HOME_KIND, SESSION_KIND as CHAT_KIND } from '../ide/features/agents/model'
import { useAgents } from '../ide/features/agents/store'
import { useVcs } from '../ide/features/vcs/store'
import { useProject } from '../ide/platform/project'
import { useWorkspaceStore } from '../platform/workspaceStore'
import { decodeWorkspaceSelection } from '../utils/workspaceSelection'

import { lookupExternalRepo, useExternalRepos, type ExternalRepo } from './externalRepos'
import { footerContextPath, isNestedWorktreePath, normalizeDir, rootContaining, type FooterContext } from './footerGitModel'
import { waitingSessionId } from './sessions/chatWaitingInput'
import { useSessionBridge } from './sessions/sessionBridge'
import { parseSessionInput } from './sessions/sessionInput'

export interface ActiveGitContext {
  activeTabKey: string | null
  sessionId: string | null
  contextPath: string | null
  projectRoot: string | null
  defaultFolder: string | null
  externalRepo: ExternalRepo | null
}

export interface ActiveGitOverrides {
  sessionId?: string | null
  launchCwd?: string
  sessionCwd?: string
}

const EXTERNAL_REFRESH_MS = 15_000

/** Stable identifier for the currently focused tab in the active pane. */
function useActiveTabKey(): string | null {
  return useTabs((state) => {
    const pane = state.panes[state.activePane]
    return pane?.active ? `${state.activePane}:${pane.active}` : null
  })
}

/** The active session tab's id, or that of the terminal a waiting chat stands for; null for other tabs. */
export function useActiveSession(): string | null {
  return useTabs((state) => {
    const pane = state.panes[state.activePane]
    const input = pane?.tabs.find((tab) => tab.id === pane.active)?.input
    return input ? parseSessionInput(input) ?? waitingSessionId(input) : null
  })
}

/**
 * The folder of the active agent chat tab (its worktree, if it has one), or the project picked for
 * a new chat; null while another kind of tab is active.
 */
function useActiveChatFolder(): string | null {
  const input = useTabs((state) => {
    const pane = state.panes[state.activePane]
    return pane?.tabs.find((tab) => tab.id === pane.active)?.input
  })
  const project = useProject((state) => state.project)
  const task = input?.kind === CHAT_KIND ? (input.data as { task?: unknown } | null)?.task : null
  const starting = input?.kind === HOME_KIND
  return useAgents((state) => {
    if (starting) return draftFolder(project, state.draft.projectRoot) || null
    return typeof task === 'string' ? (state.tasks.get(task)?.cwd ?? null) : null
  })
}

/** The default (selected) project's folder path. */
function useDefaultFolder(): string | null {
  return useWorkspaceStore((state) => {
    const selection = decodeWorkspaceSelection(state.selection)
    const workspace = state.workspaces.find((item) => item.id === selection?.workspaceId)
    const folders = workspace?.folders?.filter((folder) => !folder.disabled) ?? []
    return (folders.find((folder) => folder.id === selection?.folderId) ?? folders[0])?.path ?? null
  })
}

/**
 * Resolves the active folder and Git repository from what the user is currently focused on:
 * the active chat, the active terminal/AI agent (its launch or live cwd), else the active editor file, else the
 * workspace's default folder. Kept free of heavy shell imports so IDE features can share it.
 */
export function useActiveGitContext(overrides?: ActiveGitOverrides): ActiveGitContext {
  const activeTabKey = useActiveTabKey()
  const detectedSessionId = useActiveSession()
  const sessionId = overrides?.sessionId !== undefined ? overrides.sessionId : detectedSessionId
  const bridgeSession = useSessionBridge((state) => (sessionId ? state.sessions.find((item) => item.id === sessionId) : undefined))
  const editorPath = useEditorRegistry((state) => state.active?.ctx.path ?? null)
  const chatFolder = useActiveChatFolder()
  const defaultFolder = useDefaultFolder()
  const roots = useVcs((state) => state.roots)
  const available = useVcs((state) => state.available)
  const external = useExternalRepos((state) => state.byDir)

  const launchCwd = overrides?.launchCwd ?? bridgeSession?.launchCwd ?? undefined
  const cwd = overrides?.sessionCwd ?? bridgeSession?.cwd ?? undefined
  const contextPath = useMemo(() => {
    const context: FooterContext = {
      chatFolder,
      editorPath,
      session: sessionId ? { launchCwd, cwd } : null,
      defaultFolder,
    }
    return footerContextPath(context)
  }, [chatFolder, editorPath, sessionId, launchCwd, cwd, defaultFolder])
  const projectRoot = contextPath && available ? rootContaining(contextPath, roots) : null
  const nestedWorktree = contextPath !== null && isNestedWorktreePath(contextPath, projectRoot)
  const needsLookup = contextPath !== null && (projectRoot === null || nestedWorktree)
  const rawExternal = needsLookup && contextPath ? (external[normalizeDir(contextPath)] ?? null) : null
  const externalRepo = rawExternal && (!projectRoot || normalizeDir(rawExternal.root).toLowerCase() !== normalizeDir(projectRoot).toLowerCase())
    ? rawExternal
    : null

  useEffect(() => {
    if (!needsLookup || !contextPath) return undefined
    void lookupExternalRepo(contextPath)
    const timer = setInterval(() => void lookupExternalRepo(contextPath, true), EXTERNAL_REFRESH_MS)
    return () => clearInterval(timer)
  }, [needsLookup, contextPath])

  return { activeTabKey, sessionId, contextPath, projectRoot, defaultFolder, externalRepo }
}
