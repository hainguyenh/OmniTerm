import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Workspace } from '../domain'

import { loadChatProfiles, useChatProfiles } from '../ide/features/agents/chatProfiles'
import type { ChatProfileSelection } from '../ide/features/agents/profileIdentity'
import { Icon } from '../ide/ui'
import { showContextMenu } from '../ide/ui/Menu'
import { folderKey, recordAgentLaunch, useRecentLaunches } from '../utils/recentAgentLaunches'
import { QUICK_START_AGENTS, QUICK_START_WIDTH, type QuickStartProject } from '../utils/sessionQuickStart'
import { claudeProfilesForMenu, useClaudeProfiles } from '../utils/useClaudeProfiles'
import { useLaunchModePicker } from '../workbench/sessions/LaunchModePicker'
import { launchAgent } from '../workbench/sessions/agentLauncher'
import { launchProfiles } from '../workbench/sessions/launchProfiles'
import { agentChatMenuItems, claudeProfileMenuItems } from '../workbench/sessions/sessionRowMenu'
import { useQuickStartProject } from '../workbench/sessions/useQuickStartProject'
import { quickStartAgentIconName } from '../workbench/sessions/sessionIcons'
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
  /** The project holding this folder is chosen to begin with, before the workspace's default. */
  folder?: string | null
  /** Adds a project folder to the current workspace (the list's last row). */
  onAddProject?: () => void
  /** Viewport point of the popup's top-left corner; by default below the Sessions header's "+". */
  at?: { x: number; y: number } | null
}

const ADD_BUTTON = '[data-feature="p2.sessions.addProject"]'

/** Below the Sessions header's "+" button (or `at`), kept inside the window. */
function popupPosition(at: { x: number; y: number } | null | undefined): React.CSSProperties {
  const anchor = at ?? (() => {
    const rect = document.querySelector(ADD_BUTTON)?.getBoundingClientRect()
    return rect ? { x: rect.left - 10, y: rect.bottom + 4 } : { x: 48, y: 72 }
  })()
  // Keep the launch controls reachable at high zoom and on small split-screen displays.
  const width = Math.max(0, Math.min(QUICK_START_WIDTH, window.innerWidth - 8))
  const top = Math.max(4, Math.min(anchor.y, window.innerHeight - 480))
  return {
    left: Math.max(4, Math.min(anchor.x, window.innerWidth - width - 4)),
    width,
    top,
    maxHeight: Math.max(0, window.innerHeight - top - 4),
  }
}

/**
 * Popup of the Sessions header's "+" (and of "Start agent here…"): pick a project of the workspace,
 * then the agent or the plain terminal to start in it.
 */
export const SessionsQuickStart: React.FC<SessionsQuickStartProps> = ({
  workspaces, onStart, onClose, workspaceId, project: fixedProject, folder, onAddProject, at, expandProjects,
}) => {
  const { projects, project: chosenProject, choose: setProjectKey } = useQuickStartProject(workspaces, workspaceId, folder)
  const ref = useRef<HTMLDivElement>(null)
  const { mode, picker } = useLaunchModePicker()
  const claudeProfiles = useClaudeProfiles()
  const chatProfiles = useChatProfiles()
  const [profileMenu, setProfileMenu] = useState<string | null>(null)
  // A different anchor remounts the popup. Zoom/resize must not reset the current search.
  const [position, setPosition] = useState(() => popupPosition(at))
  useEffect(() => {
    const resize = () => setPosition(popupPosition(at))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [at])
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

  const row = 'flex min-h-[28px] w-full cursor-pointer items-center gap-2 rounded px-2 text-left hover:bg-[var(--bg-selected)]'
  const action = 'inline-flex min-h-[30px] min-w-0 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] px-1.5 py-1 [overflow-wrap:anywhere] hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]'
  const popup = (
    <div
      ref={ref}
      role="dialog"
      aria-label="Start a session"
      className="fixed z-[1000] overflow-y-auto overscroll-contain rounded-lg border border-[var(--border-popup)] bg-[var(--bg-popup)] p-2 text-[var(--fg)] shadow-[0_8px_24px_#0006]"
      style={position}
      data-feature="p2.sessions.quickStart"
    >
      {!fixedProject && (
        <>
          <div className="px-1 pb-1 text-[11.5px] font-medium text-[var(--fg-muted)]">Project</div>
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
        </>
      )}
      {fixedProject && <div className="truncate px-1 pb-1" data-tooltip={fixedProject.cwd}>Start in {fixedProject.label}</div>}
      <div className="mx-1 mb-2 mt-2 flex gap-2">
        <button type="button" className={action} onClick={() => start(project, null)}>
          <Icon name="terminal" size={15} className="flex-none" />
          Terminal
        </button>
        {project && (
          <Tooltip content="Start a new AI agent session">
            <button
              type="button"
              aria-haspopup="menu"
              aria-description="Start a new AI agent session"
              className={action}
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
              <Icon name={SESSIONS_ICON} size={15} className="flex-none" />
              AI Session
              <Icon name="chevron-down" size={12} />
            </button>
          </Tooltip>
        )}
      </div>
      <div className="mx-1 border-t border-[var(--border-strong)] pt-2">{picker}</div>
      <div role="group" aria-label="Agents" className="mx-1 mt-1.5 grid grid-cols-2 gap-1.5">
        {QUICK_START_AGENTS.filter(agent => agent.command).map((agent, index) => {
          const choices = launchProfiles(agent, mode, claudeProfiles, chatProfiles)
          const button = (
            <button
              key={agent.id}
              type="button"
              aria-label={agent.label}
              onClick={() => start(project, agent.command)}
              aria-haspopup={choices.length > 1 ? 'menu' : undefined}
              aria-expanded={choices.length > 1 ? profileMenu === agent.id : undefined}
              className={action}
            >
              <Icon name={quickStartAgentIconName(agent)} size={15} className="flex-none" />
              <span className="min-w-0">{agent.label}</span>
              {choices.length > 1 && <Icon name="chevron-down" size={12} className="flex-none" />}
            </button>
          )
          if (choices.length < 2) return button
          return (
            <div
              key={agent.id}
              className="relative min-w-0"
              onMouseEnter={() => setProfileMenu(agent.id)}
              onMouseLeave={() => setProfileMenu(null)}
              onFocus={() => setProfileMenu(agent.id)}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setProfileMenu(null) }}
            >
              {button}
              {profileMenu === agent.id && (
                <div
                  role="menu"
                  aria-label={`${agent.label} profiles`}
                  className={`absolute bottom-full z-10 max-h-[100px] w-[min(225px,80vw)] overflow-y-auto rounded-md border border-[var(--border-popup)] bg-[var(--bg-popup)] p-1 [overflow-wrap:anywhere] shadow-[0_8px_24px_#0006] ${index % 2 ? 'right-0' : 'left-0'}`}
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
      {recent.length > 0 && (
        <section aria-label="Recent launches" className="mt-3 border-t border-[var(--border-strong)] pt-1">
          <div className="px-2 pb-0.5 pt-1.5 text-[11.5px] text-[var(--fg-muted)]">Recent</div>
          {recent.map(item => (
            <button
              key={`${item.command}:${item.project.key}`}
              type="button"
              aria-label={`Start ${item.command} in ${item.project.label}`}
              data-tooltip={item.project.cwd}
              data-tooltip-focus=""
              onClick={() => start(item.project, item.command)}
              className={row}
            >
              <Icon name={SESSIONS_ICON} size={16} className="flex-none text-[var(--fg-muted)]" />
              <span className="max-w-[35%] truncate">{item.command}</span>
              <span className="flex-none text-[var(--fg-muted)]">·</span>
              <span className="max-w-[35%] shrink-0 truncate">{item.project.label}</span>
              <span className="min-w-0 flex-1 truncate text-right text-[11.5px] text-[var(--fg-muted)]">{item.project.cwd}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  )
  return createPortal(popup, document.body)
}
