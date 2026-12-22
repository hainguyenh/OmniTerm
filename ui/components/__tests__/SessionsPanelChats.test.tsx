/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Connection, Workspace } from '../../domain'

const menu = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock('../../ide/ui/Menu', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  showContextMenu: menu.show,
}))
const agents = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('../../ide/features/agents/store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openTask: agents.open,
}))
vi.mock('../BookmarksPanel', () => ({ default: () => null }))
vi.mock('../../features/agent-quota/agentQuotaAPI', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  scanAgentProfiles: async () => [],
}))

import type { AgentTask } from '../../ide/bindings'
import { useAgents } from '../../ide/features/agents/store'
import type { MenuItem } from '../../ide/ui/Menu'
import { useWorkspaceStore } from '../../platform/workspaceStore'
import { resetPanePresenceForTests } from '../../utils/agentPresenceStore'
import { clearStoredSessions } from '../../utils/agentSessionStorage'
import { resetChatViewLinksForTests } from '../../workbench/sessions/chatViewLinks'
import SessionsPanel from '../SessionsPanel'

const local = { id: 'c1', name: 'Local', type: 'LOCAL', host: '', port: '', user: '', localCwd: 'D:/work/app' } as Connection
const workspace = { id: 'w1', name: 'Work', folders: [{ path: 'D:/work/app' }] } as unknown as Workspace

const task = (id: string, patch: Partial<AgentTask> = {}): AgentTask => ({
  id, title: `Task ${id}`, provider: 'claude', status: 'running', cwd: 'D:/work/app', projectRoot: 'D:/work/app', ...patch,
}) as AgentTask

function setup() {
  render(
    <SessionsPanel
      tabs={[]}
      workspaces={[workspace]}
      connById={() => local}
      isEditor={() => false}
      sessionCwds={{}}
      activeTabId={null}
      onShowTab={vi.fn()}
      onStart={vi.fn()}
      onResume={vi.fn()}
    />,
  )
}

describe('SessionsPanel chats', () => {
  beforeEach(() => {
    localStorage.clear()
    clearStoredSessions()
    resetPanePresenceForTests()
    resetChatViewLinksForTests()
    menu.show.mockReset()
    agents.open.mockReset()
    useWorkspaceStore.setState({ workspaces: [workspace], selection: 'w1', scope: 'workspace' })
    useAgents.setState({ tasks: new Map([['k1', task('k1')], ['k2', task('k2', { status: 'archived' })]]), docked: null })
  })
  afterEach(cleanup)

  it('lists open chats and opens the task on click', () => {
    setup()
    expect(screen.queryByText('Task k2')).toBeNull()
    fireEvent.click(screen.getByText('Task k1'))
    expect(agents.open).toHaveBeenCalledWith('k1')
  })

  it('lists an idle chat only while it is open', () => {
    useAgents.setState({ tasks: new Map([['k1', task('k1', { status: 'ready' })]]) })
    setup()
    expect(screen.queryByText('Task k1')).toBeNull()
    act(() => useAgents.setState({ docked: 'k1' }))
    expect(screen.getByText('Task k1')).toBeTruthy()
  })

  it('offers the chat actions, not the terminal ones', () => {
    setup()
    fireEvent.contextMenu(screen.getByText('Task k1'))
    const items = menu.show.mock.calls[0]?.[1] as MenuItem[]
    const labels = items.map((item) => ('label' in item ? item.label : undefined))
    expect(labels).toContain('Open')
    expect(labels).toContain('Archive')
    expect(labels).not.toContain('Kill Session')
  })

  it('shows the logo of a provider that has no brand', () => {
    useAgents.setState({ tasks: new Map([['k1', task('k1', { provider: 'cursor' })]]) })
    setup()
    expect(screen.getByText('Task k1').closest('button')?.querySelector('svg, img')).toBeTruthy()
  })

  it('leaves chats out under Terminals and follows the project switch', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Terminals' }))
    expect(screen.queryByText('Task k1')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'AI agents' }))
    expect(screen.getByText('Task k1')).toBeTruthy()
    act(() => useAgents.setState({ tasks: new Map() }))
    expect(screen.queryByText('Task k1')).toBeNull()
  })
})
