/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentTask, ProjectInfo } from '@/bindings'

import type { SessionsPanelProps } from '../../../components/SessionsPanel'
import type { Workspace } from '../../../domain'
import { useTabs } from '../../../ide/editor/core/controller'
import { initialTabsState } from '../../../ide/editor/core/model/tabs'
import { HOME_KEY, HOME_KIND, SESSION_KIND, sessionKey } from '../../../ide/features/agents/model'
import { useAgents } from '../../../ide/features/agents/store'
import { useProject } from '../../../ide/platform/project'
import { useWorkspaceStore } from '../../../platform/workspaceStore'
import { useProjectFilterStore } from '../../projectFilterStore'
import { useShellPanels } from '../../shellPanelsStore'
import { PaneQuickStartHost } from '../PaneQuickStartHost'
import { openPaneQuickStartForFolders, usePaneQuickStart } from '../paneQuickStartStore'
import { useSessionBridge, type SessionInfo } from '../sessionBridge'
import { sessionInput } from '../sessionInput'

vi.mock('../../../features/agent-quota/agentQuotaAPI', () => ({ listAgentProfiles: () => Promise.resolve([]), scanAgentProfiles: () => Promise.resolve([]) }))

const folder = (id: string, path: string) => ({ id, name: id, path })
const work: Workspace = {
  id: 'w1',
  name: 'w1',
  order: 0,
  pins: [],
  folders: [folder('f1', 'D:\\work\\api'), folder('f2', 'D:\\work\\web'), folder('f3', 'D:\\work\\web\\docs')],
}
const agentsBefore = useAgents.getState()

/** Shows `input` as the active pane's tab and presses its "+". */
function pressPlus(input: { kind: string; key: string; data?: unknown } | null): void {
  act(() => {
    const state = useTabs.getState()
    const pane = state.panes[state.activePane]!
    const tabs = input ? [{ id: 't1', input: { title: 'tab', ...input } }] : []
    const shown = { ...pane, tabs, active: input ? 't1' : null } as unknown as typeof pane
    useTabs.setState({ ...state, panes: { ...state.panes, [state.activePane]: shown } }, true)
  })
  render(<PaneQuickStartHost />)
  act(() => { openPaneQuickStartForFolders() })
}

const chosen = () => screen.getByRole('option', { selected: true }).textContent

function terminal(cwd: string, connType = 'LOCAL') {
  useSessionBridge.setState({ sessions: [{ id: 's1', name: 'sh', connType, cwd } as unknown as SessionInfo] })
  return sessionInput('s1')
}

function chat(task: Partial<AgentTask>) {
  useAgents.setState({ tasks: new Map([['c1', { id: 'c1', ...task } as AgentTask]]) })
  return { kind: SESSION_KIND, key: sessionKey('c1'), data: { task: 'c1' } }
}

beforeEach(() => {
  useShellPanels.setState({ sessions: { workspaces: [work], onStart: vi.fn() } as unknown as SessionsPanelProps })
  useWorkspaceStore.setState({ workspaces: [work], selection: 'w1', scope: 'workspace' })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  usePaneQuickStart.setState({ target: null })
  useShellPanels.setState({ sessions: null })
  useSessionBridge.setState({ sessions: [] })
  useAgents.setState(agentsBefore, true)
  useProject.setState({ project: null })
  useProjectFilterStore.setState({ defaults: {} })
  useWorkspaceStore.setState({ workspaces: [], selection: null })
  useTabs.setState(initialTabsState(), true)
})

describe('the folder a pane\'s "+" chooses to begin with', () => {
  it('is the open terminal\'s, before the workspace\'s default project', () => {
    useProjectFilterStore.setState({ defaults: { w1: 'D:/work/api' } })
    pressPlus(terminal('d:/work/web/src'))
    expect(chosen()).toContain('D:\\work\\web')
    expect(chosen()).not.toContain('docs')
  })

  it('is the innermost project when one holds another', () => {
    pressPlus(terminal('D:\\work\\web\\docs'))
    expect(chosen()).toContain('D:\\work\\web\\docs')
  })

  it('is the open chat\'s project, also when the chat works in a worktree', () => {
    pressPlus(chat({ cwd: 'D:/trees/fix', projectRoot: 'D:/work/web' }))
    expect(chosen()).toContain('D:\\work\\web')
  })

  it('is the project the new-chat page shows', () => {
    const projects = ['D:/work/api', 'D:/work/web']
    useProject.setState({ project: { root: projects[0], workspace: { projects } } as unknown as ProjectInfo })
    useAgents.setState((state) => ({ draft: { ...state.draft, projectRoot: 'D:/work/web' } }))
    pressPlus({ kind: HOME_KIND, key: HOME_KEY })
    expect(chosen()).toContain('D:\\work\\web')
  })

  it('stays the default for an empty pane, a remote session, or a folder outside the workspace', () => {
    useProjectFilterStore.setState({ defaults: { w1: 'D:/work/web' } })
    for (const input of [() => null, () => terminal('/work/api', 'SSH'), () => terminal('D:/work/api-old')]) {
      pressPlus(input())
      expect(chosen()).toContain('D:\\work\\web')
      cleanup()
      usePaneQuickStart.setState({ target: null })
    }
  })
})
