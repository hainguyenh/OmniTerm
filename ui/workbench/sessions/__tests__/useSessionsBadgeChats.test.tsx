/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { SessionsPanelProps } from '../../../components/SessionsPanel'
import type { Connection, Workspace } from '../../../domain'
import { useTabs } from '../../../ide/editor/core/controller'
import { closeTab, initialTabsState, openTab } from '../../../ide/editor/core/model/tabs'
import type { AgentTask } from '../../../ide/bindings'
import { useAgents } from '../../../ide/features/agents/store'
import { useWorkspaceStore } from '../../../platform/workspaceStore'
import { resetPanePresenceForTests } from '../../../utils/agentPresenceStore'
import { useShellPanels } from '../../shellPanelsStore'
import { resetChatViewLinksForTests, setChatViewLink } from '../chatViewLinks'
import { useSessionsBadge } from '../useSessionsBadge'

const local = { id: 'c1', name: 'Local', type: 'LOCAL', host: '', port: '', user: '', localCwd: 'D:/work/app' } as Connection
const workspace = { id: 'w1', name: 'Work', folders: [{ path: 'D:/work/app' }] } as unknown as Workspace
const panel: SessionsPanelProps = {
  tabs: [{ id: 't1', connId: 'c1', name: 'pwsh' }],
  workspaces: [workspace],
  connById: () => local,
  isEditor: () => false,
  sessionCwds: {},
  activeTabId: null,
  onShowTab: () => {},
  onStart: () => {},
  onResume: () => {},
}

const task = (id: string, patch: Partial<AgentTask> = {}): AgentTask => ({
  id, title: id, provider: 'claude', status: 'ready', cwd: 'D:/work/app', projectRoot: 'D:/work/app', ...patch,
}) as AgentTask

describe('useSessionsBadge with chats', () => {
  beforeEach(() => {
    localStorage.clear()
    resetChatViewLinksForTests()
    resetPanePresenceForTests()
    useWorkspaceStore.setState({ workspaces: [workspace], selection: 'w1', scope: 'workspace' })
    useShellPanels.setState({ sessions: panel })
    useAgents.setState({ tasks: new Map(), docked: null })
    useTabs.setState(initialTabsState(), true)
  })
  afterEach(() => {
    cleanup()
    useShellPanels.setState({ sessions: null })
  })

  it('counts working chats and open ones, not idle closed or archived ones', () => {
    const { result } = renderHook(() => useSessionsBadge())
    act(() => useAgents.setState({ tasks: new Map([
      ['k1', task('k1')], ['k2', task('k2', { status: 'archived' })], ['k3', task('k3', { status: 'running' })],
    ]) }))
    expect(result.current).toBe(1)
    act(() => {
      const state = useTabs.getState()
      useTabs.setState(openTab(state, state.activePane, { kind: 'agent-session', key: 'agent:k1', data: { task: 'k1' } }).state, true)
    })
    expect(result.current).toBe(2)
    act(() => {
      const state = useTabs.getState()
      const tab = state.panes[state.activePane]?.tabs[0]
      useTabs.setState(closeTab(state, state.activePane, tab?.id ?? ''), true)
    })
    expect(result.current).toBe(1)
  })

  it('counts a chat handed over from a pane once', () => {
    useAgents.setState({ tasks: new Map([['k1', task('k1')]]) })
    const { result } = renderHook(() => useSessionsBadge())
    expect(result.current).toBeNull()
    act(() => setChatViewLink('t1', {
      taskId: 'k1', sessionId: '11111111-1111-4111-8111-111111111111', profileDir: 'C:/profiles/a', showing: 'chat',
    }))
    expect(result.current).toBe(1)
  })
})
