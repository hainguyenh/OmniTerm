/**
 * The browser's home: the agent sessions the desktop has open, chats and terminals in one list, and
 * the way to start either.
 */
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useMemo, useState } from 'react'
import { useStore } from 'zustand'

import type { Workspace } from '../domain'
import { RunningElsewhere } from '../features/outside-agents/RunningElsewhere'
import { isWorking } from '../ide/features/agents/model'
import { openHome, openTask, useAgents } from '../ide/features/agents/store'
import { executeAction } from '../ide/platform/actions'
import { useTx } from '../ide/platform/i18n'
import { useProject } from '../ide/platform/project'
import { IconButton, Select } from '../ide/ui'
import { notifyTabTitlesChanged } from '../ide/workbench/contributions'
import { useUnifiedTheme } from '../platform/theme/unifiedTheme'
import { QUICK_START_AGENTS } from '../utils/sessionQuickStart'
import { renameSession } from '../workbench/sessions/sessionNames'
import { toggleAgentSound, useAgentSound } from './agentSound'
import { SessionRow } from './SessionRow'
import { useLayoutSize } from './useLayoutSize'
import { toggleWebTheme } from './webSettings'
import { showScreen, useWebState } from './webState'
import {
  errorText, launchWebTerminal, openWebTerminal, refreshWebSessions, SESSION_POLL_MS, useWebTerminals, type WebSession,
} from './webTerminals'
import { signOut, webConnection, webSupports } from './webMode'

async function rename({ id, label }: WebSession): Promise<void> {
  if (!(await renameSession(id, label))) return
  await refreshWebSessions()
  notifyTabTitlesChanged()
}

/** The folders a new terminal may start in: the workspaces' and the open project's. */
function useFolders(open: boolean): string[] {
  const project = useProject((state) => state.project)
  const [listed, setListed] = useState<string[]>([])
  useEffect(() => {
    if (!open || !webSupports('list_workspaces')) return
    let current = true
    void invoke<Workspace[]>('list_workspaces')
      .then((workspaces) => {
        const paths = workspaces.flatMap((w) => w.folders.filter((f) => !f.disabled).map((f) => f.path))
        if (current) setListed(paths)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [open])
  return useMemo(() => {
    const own = project ? (project.workspace?.projects ?? [project.root]) : []
    return [...new Set([...own, ...listed])]
  }, [project, listed])
}

function NewTerminal({ close }: { close: () => void }) {
  const tx = useTx()
  const folders = useFolders(true)
  const [folder, setFolder] = useState('')
  const [agent, setAgent] = useState<string>('terminal')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const chosen = folder || folders[0] || ''

  const start = async () => {
    setBusy(true)
    setProblem(null)
    try {
      if (await launchWebTerminal(chosen, agent)) close()
      else setProblem(tx('The terminal did not open. OmniTerm on the desktop shows why.'))
    } catch (error) {
      setProblem(errorText(error))
    }
    setBusy(false)
  }

  return (
    <form
      className="web-form"
      aria-label={tx('New Terminal')}
      onSubmit={(event) => {
        event.preventDefault()
        void start()
      }}
    >
      <div className="web-field">
        <span>{tx('Folder')}</span>
        <Select
          searchable
          value={chosen}
          options={folders.map((path) => ({
            value: path, label: path.split(/[\\/]/).findLast(Boolean) ?? path, detail: path, verbatim: true,
          }))}
          onChange={setFolder}
          aria-label="Folder"
        />
      </div>
      <div className="web-field">
        <span>{tx('Agent')}</span>
        <Select
          searchable
          value={agent}
          options={QUICK_START_AGENTS.map((item) => ({ value: item.id, label: item.label }))}
          onChange={setAgent}
          aria-label="Agent"
        />
      </div>
      {folders.length === 0 && <p role="status">{tx('No folder is open on the desktop.')}</p>}
      {problem && <p role="alert">{problem}</p>}
      <div className="web-actions">
        <IconButton
          type="submit"
          icon="run"
          title={busy ? 'Starting…' : 'Start'}
          iconSize={20}
          className="web-icon web-primary"
          disabled={busy || !chosen}
        />
        <IconButton icon="close" title="Cancel" iconSize={20} className="web-icon" onClick={close} />
      </div>
    </form>
  )
}

/** Keeps the terminal list fresh while this screen is mounted and the page is visible. */
function useSessionPolling(): void {
  const generation = useWebState((state) => state.generation)
  useEffect(() => {
    const poll = () => {
      if (!document.hidden) void refreshWebSessions()
    }
    poll()
    const timer = setInterval(poll, SESSION_POLL_MS)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [generation])
}

export function WebSessions() {
  const tx = useTx()
  useSessionPolling()
  const connection = useStore(webConnection, (state) => state.state)
  useStore(webConnection, (state) => state.commands)
  const dark = useUnifiedTheme((state) => state.mode === 'dark')
  const sound = useAgentSound((state) => state.on)
  const tasks = useAgents((state) => state.tasks)
  const chatsError = useAgents((state) => state.error)
  const hasProject = useProject((state) => !!state.project)
  const phone = useLayoutSize() === 'phone'
  const { sessions, chats: openChats, loaded, error } = useWebTerminals()
  const [starting, setStarting] = useState(false)
  const chats = [...tasks.values()].filter((task) => task.status !== 'archived' && openChats?.includes(task.id))
  // Plain shells, and sessions the desktop no longer has open, are not listed.
  const terminals = sessions.filter(
    (session): session is WebSession & { agent: string } => session.open && !!session.agent,
  )
  const canChat = hasProject && webSupports('agent_create')
  const canLaunch = webSupports('web_launch_terminal')
  const newChat = () => {
    showScreen('work')
    openHome()
  }

  // On a phone what starts and switches things is at the bottom, where the thumb is.
  const dock = (
    <div className="web-dock">
      {starting && <NewTerminal close={() => setStarting(false)} />}
      <div className="web-toolbar">
        <span className="web-status" data-status={connection === 'open' ? 'done' : 'waiting'} role="status">
          {connection === 'open' ? tx('Connected') : tx('Connecting…')}
        </span>
        <div className="web-tools">
          {canChat && (
            <IconButton
              icon="new-chat"
              title="New Chat"
              iconSize={20}
              className="web-icon web-primary"
              onClick={newChat}
            />
          )}
          {canLaunch && (
            <IconButton
              icon="new-terminal"
              title="New Terminal"
              iconSize={20}
              className="web-icon"
              aria-expanded={starting}
              onClick={() => setStarting(!starting)}
            />
          )}
          <IconButton
            icon={sound ? 'sound-on' : 'sound-off'}
            title="Sound When an Agent Finishes"
            pressed={sound}
            iconSize={20}
            className="web-icon"
            onClick={toggleAgentSound}
          />
          <IconButton
            icon={dark ? 'sun' : 'moon'}
            title={dark ? 'Light Theme' : 'Dark Theme'}
            iconSize={20}
            className="web-icon"
            onClick={() => void toggleWebTheme()}
          />
          <IconButton
            icon="sign-out"
            title="Sign Out"
            iconSize={20}
            className="web-icon"
            onClick={() => void signOut()}
          />
        </div>
      </div>
    </div>
  )

  return (
    <div className="web-sessions">
      {!phone && dock}
      <div className="web-scroll">
        {(error ?? chatsError) && <p role="alert">{error ?? chatsError}</p>}
        {loaded && !error && openChats === null && (
          <p className="web-empty" role="status">{tx('Waiting for OmniTerm on the desktop…')}</p>
        )}
        {openChats !== null && chats.length + terminals.length === 0 && (
          <div className="web-empty">
            <p>{tx('No agent sessions are open.')}</p>
            {canChat ? (
              <button type="button" onClick={newChat}>{tx('New Chat')}</button>
            ) : canLaunch && (
              <button type="button" onClick={() => setStarting(true)}>{tx('New Terminal')}</button>
            )}
          </div>
        )}
        {chats.length > 0 && (
          <section aria-label={tx('Chats')}>
            <h2>{tx('Chats')}</h2>
            <ul>
              {chats.map((task) => (
                <SessionRow
                  key={task.id}
                  title={task.title}
                  folder={task.projectRoot ?? task.cwd}
                  detail={task.provider}
                  rename={webSupports('agent_rename') ? () => void executeAction('agents.renameTask', task.id) : undefined}
                  status={task.status === 'needsInput' ? 'waiting' : isWorking(task) ? 'working' : 'done'}
                  open={() => {
                    showScreen('work')
                    openTask(task.id)
                  }}
                />
              ))}
            </ul>
          </section>
        )}
        {terminals.length > 0 && (
          <section aria-label={tx('Terminals')}>
            <h2>{tx('Terminals')}</h2>
            <ul>
              {terminals.map((session) => (
                <SessionRow
                  key={session.id}
                  title={session.label}
                  folder={session.folder}
                  detail={session.agent}
                  rename={webSupports('session_rename') ? () => void rename(session) : undefined}
                  status={session.busy ? 'working' : 'done'}
                  open={() => void openWebTerminal(session)}
                />
              ))}
            </ul>
          </section>
        )}
        <RunningElsewhere onOpen={() => showScreen('work')} />
      </div>
      {phone && dock}
    </div>
  )
}
