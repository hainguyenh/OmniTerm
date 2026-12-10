/** Recreate saved pane/tab layout with fresh terminal processes at the saved working directories. */
import { useEffect, useRef } from 'react'
import type { Connection } from '../domain'
import type { LayoutMode } from '../themes'
import type { ViewGroup } from '../viewGroups'
import { type PersistedConn, type PersistedTab, type SessionSnapshot } from '../utils/sessionStore'
import { selectPendingSnapshotTabs } from '../utils/sessionCheckpoint'
import { diag } from '../diag'
import type { RestoreOutcome } from '../utils/sessionRecoveryTypes'
import { formatAgentResumeCommand } from '../utils/agentRegistry'
import { parseAgentTitle } from '../utils/agentTitle'
import { findSessionByTabId, loadStoredSessions, upsertSession, type StoredAgentSession } from '../utils/agentSessionStorage'
import { whenAgentSessionsHydrated } from '../utils/agentSessionDurable'
import { markRestoredPane } from '../utils/agentPresenceStore'
import { agentLaunchedBy, noteAgentLaunch } from '../utils/agentLaunchSignal'
import { restoresAsChat } from '../workbench/sessions/chatViewRestore'
import { markSessionRestoreSettled, setLegacyLayout } from '../workbench/sessions/sessionBridge'

interface SessionRestoreInput {
  initialSnapshot: SessionSnapshot | null
  existingTabs?: { id: string; connId: string; name: string }[]
  existingEphemeralConns?: Connection[]
  isRestoreAllowed?: (sessionId: string) => boolean
  /** Optional product policy for excluding panes that should never auto-resume. */
  shouldRestoreTab?: (tab: PersistedTab) => boolean
  setActiveTabs: (fn: (prev: { id: string; connId: string; name: string }[]) => { id: string; connId: string; name: string }[]) => void
  setEphemeralConns: (fn: (prev: Connection[]) => Connection[]) => void
  setResumeMode: (fn: (prev: Record<string, boolean>) => Record<string, boolean>) => void
  setRestoreOutcomes?: (outcomes: Record<string, RestoreOutcome>) => void
  onRestoreResult?: (attemptedIds: string[], unresolvedIds: string[]) => void
  restoreLayout?: boolean
  retryToken?: number
  resolveConnection?: (id?: string) => Connection | undefined
  setPanes: (panes: (string | null)[]) => void
  setLayoutMode: (mode: LayoutMode) => void
  setFocusedPane: (pane: number) => void
}

function connectionFromSnapshot(conn: PersistedConn): Connection {
  return {
    id: conn.id,
    name: conn.name,
    type: conn.type ?? 'LOCAL',
    host: conn.host ?? '',
    port: conn.port ?? '',
    user: conn.user ?? '',
    ...(conn.shell ? { shell: conn.shell as Connection['shell'] } : {}),
    ...(conn.workspaceId ? { workspaceId: conn.workspaceId } : {}),
    ...(conn.localCwd ? { localCwd: conn.localCwd } : {}),
  }
}

function groupsForSnapshot(snapshot: SessionSnapshot): ViewGroup[] {
  const ids = new Set(snapshot.activeTabs.map(tab => tab.id))
  return snapshot.viewGroups.map(group => ({
    ...group,
    panes: group.panes.map(pane => pane && ids.has(pane) ? pane : null),
  }))
}

const AGENT_DISPLAY_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  agy: 'Antigravity CLI',
  copilot: 'Copilot CLI',
}

/**
 * The remembered agent session a restored pane resumes: the one bound to its tab id, else the one
 * its recovery names, else an interrupted one started in the same folder. Every session is resumed
 * by one pane at most (`claimed`), and the folder fallback never takes a session bound to another
 * pane of the snapshot (`reserved`): several panes of one project folder (common in a workspace of
 * several projects) would otherwise all resume the same agent while its siblings stay listed as
 * interrupted, so the resumed panes and the Sessions tab disagree.
 */
export function claimStoredSession(
  tab: PersistedTab,
  reserved: ReadonlySet<string>,
  claimed: Set<string>,
): StoredAgentSession | undefined {
  const stored = loadStoredSessions()
  const free = (item: StoredAgentSession) => !claimed.has(item.id)
  const cwd = tab.recovery.cwd?.toLowerCase()
  const found = [findSessionByTabId(tab.id)].find((item): item is StoredAgentSession => !!item && free(item))
    ?? (tab.recovery.agentSessionId ? stored.find(item => free(item) && item.sessionId === tab.recovery.agentSessionId) : undefined)
    ?? (cwd ? stored.find(item => free(item) && !reserved.has(item.id) && item.state === 'interrupted' && item.cwd?.toLowerCase() === cwd) : undefined)
  if (found) claimed.add(found.id)
  return found
}

function resumeCommandForTab(tab: PersistedTab, savedConn: PersistedConn | undefined, stored: StoredAgentSession | undefined): string | null {
  const rawAgent = stored?.agent ?? tab.recovery.agent
  const agentName = parseAgentTitle(tab.name)?.agentName
    ?? parseAgentTitle(savedConn?.name)?.agentName
    ?? (rawAgent ? (AGENT_DISPLAY_NAMES[rawAgent] ?? rawAgent) : undefined)
  const sessionId = stored?.sessionId ?? tab.recovery.agentSessionId
  const candidateLauncher = stored?.launcher ?? tab.recovery.launcher
  const candidateProfile = stored?.profileName ?? tab.recovery.profileName
  const launcher = candidateLauncher === 'agy-gemini' ? undefined : (candidateLauncher ?? (
    candidateProfile
      ? candidateProfile.startsWith('claude-') || candidateProfile.startsWith('codex-') || candidateProfile.startsWith('opencode-') || (candidateProfile.startsWith('agy-') && candidateProfile !== 'agy-gemini')
        ? candidateProfile
        : candidateProfile !== 'claude' && candidateProfile !== 'codex' && candidateProfile !== 'opencode' && candidateProfile !== 'agy' && candidateProfile !== 'gemini' && !(rawAgent === 'agy' && candidateProfile === 'gemini')
          ? `${rawAgent}-${candidateProfile}`
          : undefined
      : undefined
  ))
  const cleanProfile = candidateProfile === 'agy-gemini' || (rawAgent === 'agy' && candidateProfile === 'gemini')
    ? undefined
    : candidateProfile
  return formatAgentResumeCommand(agentName, sessionId, launcher, cleanProfile)
}

export function useSessionRestore(input: SessionRestoreInput): void {
  const latestInput = useRef(input)
  latestInput.current = input
  const { initialSnapshot, retryToken = 0 } = input

  useEffect(() => {
    const current = latestInput.current
    if (!initialSnapshot || initialSnapshot.activeTabs.length === 0) {
      markSessionRestoreSettled()
      return
    }
    let cancelled = false

    void (async () => {
      // The resume command comes from stored sessions, whose crash-safe copy may still be loading.
      await whenAgentSessionsHydrated()
      if (cancelled) return

      const allowedIds = new Set(initialSnapshot.activeTabs
        .filter(tab => latestInput.current.shouldRestoreTab?.(tab) !== false)
        .filter(tab => latestInput.current.isRestoreAllowed?.(tab.id) !== false)
        .map(tab => tab.id))
      const snapshot = selectPendingSnapshotTabs(initialSnapshot, allowedIds)
      if (!snapshot) {
        markSessionRestoreSettled()
        return
      }

      latestInput.current.setRestoreOutcomes?.(Object.fromEntries(snapshot.activeTabs.map(tab => [tab.id, {
        phase: 'pending',
        message: 'Restoring pane layout and working directory.',
        retryable: false,
      }])))

      const savedConnById = new Map(snapshot.ephemeralConns.map(conn => [conn.id, conn]))
      const restoredConns = new Map<string, Connection>()
      const restoredTabs: { id: string; connId: string; name: string }[] = []
      const outcomes: Record<string, RestoreOutcome> = {}
      const unresolvedIds: string[] = []
      const attemptedIds: string[] = []
      const snapshotTabIds = new Set(snapshot.activeTabs.map(tab => tab.id))
      const reserved = new Set(loadStoredSessions().filter(item => item.tabId && snapshotTabIds.has(item.tabId)).map(item => item.id))
      const claimed = new Set<string>()

      for (const tab of snapshot.activeTabs) {
        if (cancelled || latestInput.current.shouldRestoreTab?.(tab) === false || latestInput.current.isRestoreAllowed?.(tab.id) === false) continue
        attemptedIds.push(tab.id)

        const savedConn = savedConnById.get(tab.connId)
        let conn = current.resolveConnection?.(tab.connId)
          ?? (savedConn ? connectionFromSnapshot(savedConn) : undefined)

        // Never reattach old process state. If a stale daemon session exists under this tab id,
        // kill it first, then reconstruct the pane with a fresh shell.
        await window.omnitermAPI.connect.localDisconnect(tab.id)

        if ((savedConn?.type ?? conn?.type) === 'LOCAL' && savedConn) {
          try {
            const stored = claimStoredSession(tab, reserved, claimed)
            // A pane restored as its chat gets a plain shell: only one side may drive the session.
            const asChat = restoresAsChat(tab.id, stored?.agent ?? tab.recovery.agent)
            const resumeCommand = asChat ? null : resumeCommandForTab(tab, savedConn, stored)
            const opened = await window.omnitermAPI.shells.open(
              savedConn.shell ?? tab.recovery.shell,
              savedConn.workspaceId ?? null,
              undefined,
              tab.recovery.cwd ?? savedConn.localCwd ?? null,
              resumeCommand,
            ) as Connection | null
            if (opened) {
              conn = opened
              if (resumeCommand) {
                // Freeze the pane before its agent draws anything: every restored agent gets its
                // folder-trust answer and `/usage` read without the user typing into it first.
                const agent = agentLaunchedBy(resumeCommand)
                if (agent) noteAgentLaunch(tab.id, agent)
                if (stored) {
                  upsertSession({ ...stored, tabId: tab.id, state: 'active', updatedAt: Date.now() })
                  markRestoredPane(tab.id)
                }
              }
            } else {
              conn = undefined
            }
          } catch (error) {
            diag.warn('[useSessionRestore] fresh shell registration failed', error)
            conn = undefined
          }
        }

        if (cancelled || latestInput.current.shouldRestoreTab?.(tab) === false || latestInput.current.isRestoreAllowed?.(tab.id) === false) {
          if (conn && savedConn && conn.id !== savedConn.id) window.omnitermAPI.shells.release(conn.id)
          continue
        }

        if (!conn) {
          unresolvedIds.push(tab.id)
          restoredTabs.push({ id: tab.id, connId: tab.connId, name: tab.name })
          outcomes[tab.id] = {
            phase: 'failed',
            message: 'The pane could not start a fresh terminal. Retry when the shell is available.',
            retryable: true,
            action: 'retry-session',
          }
          continue
        }

        restoredConns.set(conn.id, conn)
        restoredTabs.push({ id: tab.id, connId: conn.id, name: tab.name })
        outcomes[tab.id] = {
          phase: 'recovering',
          message: 'Starting a fresh terminal in the saved folder.',
          retryable: false,
        }
      }

      if (cancelled) return
      if (attemptedIds.length === 0) {
        markSessionRestoreSettled()
        return
      }
      latestInput.current.onRestoreResult?.(attemptedIds, unresolvedIds)
      if (restoredTabs.length === 0) {
        markSessionRestoreSettled()
        return
      }

      const restoredById = new Map(restoredTabs.map(tab => [tab.id, tab]))
      const existingTabs = latestInput.current.existingTabs ?? []
      const resultingConnIds = new Set(existingTabs.map(tab => restoredById.get(tab.id)?.connId ?? tab.connId))
      for (const tab of restoredTabs) resultingConnIds.add(tab.connId)
      const replacedConnIds = new Set(existingTabs.flatMap(tab => {
        const restored = restoredById.get(tab.id)
        return restored && restored.connId !== tab.connId ? [tab.connId] : []
      }))
      for (const conn of latestInput.current.existingEphemeralConns ?? []) {
        if (replacedConnIds.has(conn.id) && !resultingConnIds.has(conn.id)) {
          window.omnitermAPI.shells.release(conn.id)
        }
      }

      current.setEphemeralConns(previous => {
        const retained = previous.filter(conn => !replacedConnIds.has(conn.id) || resultingConnIds.has(conn.id))
        const ids = new Set(retained.map(conn => conn.id))
        return [...retained, ...[...restoredConns.values()].filter(conn => !ids.has(conn.id))]
      })
      current.setActiveTabs(previous => {
        const ids = new Set(previous.map(tab => tab.id))
        const updated = previous.map(tab => restoredById.get(tab.id) ?? tab)
        return [...updated, ...restoredTabs.filter(tab => !ids.has(tab.id))]
      })
      current.setResumeMode(previous => ({
        ...previous,
        ...Object.fromEntries(restoredTabs.map(tab => [tab.id, false])),
      }))

      if (current.restoreLayout !== false) {
        const activeGroup = groupsForSnapshot(snapshot)[0]
        if (activeGroup) {
          setLegacyLayout({ layoutMode: activeGroup.layoutMode, panes: activeGroup.panes, focusedPane: activeGroup.focusedPane })
          current.setPanes(activeGroup.panes)
          current.setLayoutMode(activeGroup.layoutMode)
          current.setFocusedPane(Math.min(activeGroup.focusedPane, activeGroup.layoutMode - 1))
        }
      }

      current.setRestoreOutcomes?.(outcomes)
      markSessionRestoreSettled()
      diag.log('[useSessionRestore] recreated', restoredTabs.length, 'terminal pane(s)')
    })()

    return () => { cancelled = true }
  }, [initialSnapshot, retryToken])
}
