import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Workspace } from '../domain'

import { loadChatProfiles, useChatProfiles } from '../ide/features/agents/chatProfiles'
import type { ChatProfileSelection } from '../ide/features/agents/profileIdentity'
import { Icon } from '../ide/ui'
import { showContextMenu } from '../ide/ui/Menu'
import { folderKey, recordAgentLaunch, useRecentLaunches } from '../utils/recentAgentLaunches'
import { QUICK_START_AGENTS, type QuickStartProject } from '../utils/sessionQuickStart'
import { claudeProfilesForMenu, useClaudeProfiles } from '../utils/useClaudeProfiles'
import { useLaunchModePicker } from '../workbench/sessions/LaunchModePicker'
import { launchAgent } from '../workbench/sessions/agentLauncher'
import { launchProfiles } from '../workbench/sessions/launchProfiles'
import { agentChatMenuItems, claudeProfileMenuItems } from '../workbench/sessions/sessionRowMenu'
import { useQuickStartProject } from '../workbench/sessions/useQuickStartProject'
import { SESSIONS_ICON } from '../workbench/shellIcons'

import { QuickStartProjectSelect } from './QuickStartProjectSelect'
import { Tooltip } from './Tooltip'

interface SessionsQuickStartProps {
  workspaces: readonly Workspace[]
  /** `project` is null when the workspace has no folders; the session then opens in the default place. */
  onStart: (project: QuickStartProject | null, command: string | null) => void
  onClose: () => void
  /** Show the searchable project list immediately in the Sessions header popup. */
  expandProjects?: boolean
  /** The current workspace: only its projects are offered (all workspaces' when it has none). */
  workspaceId?: string | null
  /** Start in this folder: the project list is left out ("Start agent here…" of the Project view). */
  project?: QuickStartProject | null
  /** Adds a project folder to the current workspace (the list's last row). */
  onAddProject?: () => void
  /** Viewport point of the popup's top-left corner; by default below the Sessions header's "+". */
  at?: { x: number; y: number } | null
}

const POPUP_WIDTH = 340
const ADD_BUTTON = '[data-feature="p2.sessions.addProject"]'

/** Below the Sessions header's "+" button (or `at`), kept inside the window. */
function popupPosition(at: { x: number; y: number } | null | undefined): { left: number; top: number } {
  const anchor = at ?? (() => {
    const rect = document.querySelector(ADD_BUTTON)?.getBoundingClientRect()
    return rect ? { x: rect.left - 10, y: rect.bottom + 4 } : { x: 48, y: 72 }
  })()
  return {
    left: Math.max(4, Math.min(anchor.x, window.innerWidth - POPUP_WIDTH - 4)),
    top: Math.max(4, anchor.y),
  }
}

/**
 * Popup of the Sessions header's "+" (and of "Start agent here…"): pick a project of the workspace,
 * then the agent or the plain terminal to start in it.
 */
export const SessionsQuickStart: React.FC<SessionsQuickStartProps> = ({
  workspaces, onStart, onClose, workspaceId, project: fixedProject, onAddProject, at, expandProjects,
}) => {
  const { projects, project: chosenProject, choose: setProjectKey } = useQuickStartProject(workspaces, workspaceId)
  const ref = useRef<HTMLDivElement>(null)
  const { mode, picker } = useLaunchModePicker()
  const claudeProfiles = useClaudeProfiles()
  const chatProfiles = useChatProfiles()
  const [profileMenu, setProfileMenu] = useState(false)
  // Measured once: a new anchor remounts the popup (see QuickStartOverlay).
  const [position] = useState(() => popupPosition(at))
  const project = fixedProject ?? chosenProject
  const launches = useRecentLaunches()
  // Only folders still among the projects are offered: a removed one is not started blindly.
  const recent = fixedProject ? [] : launches.flatMap(launch => {
    const target = projects.find(item => item.key === folderKey(launch.cwd))
    return target ? [{ command: launch.command, project: target }] : []
  })
  const start = (target: QuickStartProject | null, command: string | null, profile?: ChatProfileSelection) => {
    // Recents are shell commands, not account-bound chat launches.
    if (command && target && profile == null) recordAgentLaunch(command, target.cwd)
    launchAgent(target, command, onStart, mode, profile)
    onClose()
  }
  const showAgentMenu = (target: QuickStartProject, at: { x: number; y: number }) => {
    onClose()
    void Promise.all([claudeProfilesForMenu(), loadChatProfiles()]).then(([terminals, chats]) => {
      showContextMenu(at, agentChatMenuItems(target, onStart, false, chats, terminals))
    })
  }

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null
      // The "+" that opened the popup toggles it itself.
      if (target instanceof Element && target.closest(ADD_BUTTON)) return
      if (ref.current && target && !ref.current.contains(target)) onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  const row = 'flex h-[26px] w-full items-center gap-2 rounded px-2 text-left hover:bg-[var(--bg-selected)]'
  const popup = (
    <div
      ref={ref}
      role="dialog"
      aria-label="Start a session"
      className="fixed z-[1000] flex flex-col rounded-lg border border-[var(--border-popup)] bg-[var(--bg-popup)] p-1 text-[var(--fg)] shadow-[0_8px_24px_#0006]"
      style={{ left: position.left, top: position.top, width: POPUP_WIDTH }}
      data-feature="p2.sessions.quickStart"
    >
      {recent.length > 0 && (
        <>
          <div className="px-2 pb-0.5 pt-1.5 text-[11.5px] text-[var(--fg-muted)]">Recent</div>
          {recent.map(item => (
            <button
              key={`${item.command}:${item.project.key}`}
              type="button"
              aria-label={`Start ${item.command} in ${item.project.label}`}
              onClick={() => start(item.project, item.command)}
              className={row}
            >
              <Icon name={SESSIONS_ICON} size={16} className="flex-none text-[var(--fg-muted)]" />
              <span className="flex-none">{item.command}</span>
              <span className="flex-none text-[var(--fg-muted)]">·</span>
              <span className="flex-none">{item.project.label}</span>
              <span className="min-w-0 truncate text-[var(--fg-muted)]">{item.project.cwd}</span>
            </button>
          ))}
          <div className="mx-1.5 my-1 h-px bg-[var(--border-strong)]" />
        </>
      )}
      {!fixedProject && (
        <>
          <div className="px-2 pb-0.5 pt-1.5 text-[11.5px] text-[var(--fg-muted)]">Project</div>
          {projects.length === 0 && <div className="px-2 py-1 text-[var(--fg-muted)]">No project folders</div>}
          {projects.length > 0 && (
            <QuickStartProjectSelect projects={projects} value={project?.key ?? null} onChange={setProjectKey} initiallyOpen={expandProjects} />
          )}
          {onAddProject && (
            <button type="button" className={row} onClick={() => { onAddProject(); onClose() }}>
              <Icon name="plus" size={16} className="flex-none text-[var(--fg-muted)]" />
              Add project folder…
            </button>
          )}
          <div className="mx-1.5 my-1 h-px bg-[var(--border-strong)]" />
        </>
      )}
      <div className="flex items-center gap-2 px-2 pb-1 pt-1.5 text-[11.5px] text-[var(--fg-muted)]">
        <span className="flex-1 truncate">{project ? `Start in ${project.label}` : 'Start'}</span>
        {project && (
          <Tooltip content="Start a new AI agent session">
            <button
              type="button"
              aria-haspopup="menu"
              aria-description="Start a new AI agent session"
              className="inline-flex items-center gap-1 rounded px-1 text-[var(--fg)] hover:bg-[var(--bg-hover)]"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect()
                showAgentMenu(project, { x: rect.left, y: rect.bottom })
              }}
              onContextMenu={(event) => {
                event.preventDefault()
                const at = { x: event.clientX, y: event.clientY }
                if (mode === 'chat') {
                  showAgentMenu(project, at)
                } else {
                  onClose()
                  void claudeProfilesForMenu().then(profiles => showContextMenu(at, claudeProfileMenuItems(project, onStart, profiles)))
                }
              }}
            >
              AI Session
              <Icon name="chevron-down" size={12} />
            </button>
          </Tooltip>
        )}
      </div>
      {picker}
      <div className="flex flex-wrap gap-1.5 px-2 pb-2">
        {QUICK_START_AGENTS.map(agent => {
          const button = (
            <button
              key={agent.id}
              type="button"
              aria-label={agent.label}
              onClick={() => start(project, agent.command)}
              className="inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] px-3 hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
            >
              <Icon name={agent.command ? SESSIONS_ICON : 'terminal'} size={14} className="flex-none" />
              {agent.label}
            </button>
          )
          const choices = launchProfiles(agent, mode, claudeProfiles, chatProfiles)
          if (choices.length < 2) return button
          return (
            <div
              key={agent.id}
              className="relative"
              onMouseEnter={() => setProfileMenu(true)}
              onMouseLeave={() => setProfileMenu(false)}
              onFocus={() => setProfileMenu(true)}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setProfileMenu(false) }}
            >
              {button}
              {profileMenu && (
                <div
                  role="menu"
                  aria-label={`${agent.label} profiles`}
                  className="absolute left-0 top-full z-10 flex min-w-[180px] flex-col rounded-md border border-[var(--border-popup)] bg-[var(--bg-popup)] p-1 shadow-[0_8px_24px_#0006]"
                >
                  {choices.map(choice => (
                    <button
                      key={choice.key}
                      type="button"
                      role="menuitem"
                      disabled={choice.disabled}
                      aria-disabled={choice.disabled || undefined}
                      onClick={choice.disabled ? undefined : () => start(project, choice.command, choice.profile)}
                      className={choice.disabled ? `${row} cursor-not-allowed text-[var(--fg-muted)] hover:bg-transparent` : row}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
  return createPortal(popup, document.body)
}
