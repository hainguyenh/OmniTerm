// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ProjectInfo } from '../../../ide/bindings'
import { useTabs } from '../../../ide/editor/core/controller'
import { initialTabsState, openTab } from '../../../ide/editor/core/model/tabs'
import { useProject } from '../../../ide/platform/project'
import { resetPanePresenceForTests, setPanePresence } from '../../../utils/agentPresenceStore'
import { ChatWaitingEditor } from '../ChatWaitingEditor'
import { resetSessionBridge, useSessionBridge, type SessionInfo } from '../sessionBridge'

const calls = vi.hoisted(() => ({ launch: vi.fn(), show: vi.fn(), close: vi.fn() }))
vi.mock('../agentLauncher', () => ({ launchAgent: calls.launch }))
vi.mock('../sessionTabActions', () => ({ showSessionTab: calls.show }))
vi.mock('../../../ide/workbench/contributions', async (original) => ({
  ...(await original<object>()),
  editorService: () => ({ closeInput: calls.close }),
}))
vi.mock('../../../ide/features/agents/chatProfiles', () => ({
  useChatProfiles: () => [{ agent: 'claude', profileId: 'claude-config', profileBindingKey: 'verified-proof', displayName: 'Config' }],
}))
vi.mock('../../../utils/useClaudeProfiles', () => ({
  useClaudeProfiles: () => [{ label: 'Alternate', command: 'claude-alt' }],
}))

const appRoot = '/example/current'
const terminal: SessionInfo = {
  id: 'test-pane', connId: 'local-1', reconnectKey: 1, name: 'Claude',
  connType: 'LOCAL', workspaceId: 'example-workspace', status: 'connected', busy: false,
  cwd: '/another/folder', launchCwd: appRoot, hasCommand: true,
}
const project: ProjectInfo = { root: appRoot, name: 'Current', trusted: true, isGit: false, settings: {} }
const waiting = { kind: 'omniterm.claude-chat-waiting', key: 'claude-chat-waiting:test-pane', data: { sessionId: 'test-pane' } }

beforeEach(() => {
  vi.clearAllMocks()
  // Give the virtual profile list a measured viewport; jsdom has no layout.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(144)
  calls.close.mockResolvedValue(true)
  useProject.setState({ project })
  resetSessionBridge()
  useSessionBridge.setState({ sessions: [terminal] })
  setPanePresence({ 'test-pane': { agent: 'claude', profileName: 'claude-alt', pid: 42, startTime: 3, launchCwd: appRoot } })
  useTabs.setState(initialTabsState(), true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetPanePresenceForTests()
  resetSessionBridge()
  useProject.setState({ project: null })
  useTabs.setState(initialTabsState(), true)
})

describe('waiting to show a Claude terminal as chat', () => {
  it('is passive and returns to the existing terminal without writing or starting an agent', () => {
    useTabs.setState(openTab(useTabs.getState(), useTabs.getState().activePane, waiting, { preview: false }).state, true)
    render(<ChatWaitingEditor input={waiting} />)
    expect(screen.getByRole('region', { name: 'Claude chat waiting' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/first message there/)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(calls.launch).not.toHaveBeenCalled()
    expect(calls.show).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Back to terminal' }))
    expect(calls.show).toHaveBeenCalledExactlyOnceWith('test-pane')
    expect(calls.close).toHaveBeenCalledExactlyOnceWith(waiting.key)
    expect(calls.launch).not.toHaveBeenCalled()
  })

  it('opens a separate draft in the launch folder only after an explicit verified profile selection', () => {
    render(<ChatWaitingEditor input={waiting} />)
    const chooser = screen.getByRole('button', { name: 'Profile for a separate chat' })
    expect(chooser).toHaveTextContent('Choose a Claude profile')
    fireEvent.click(chooser)
    const marker = screen.getByRole('option', { name: 'claude-alt · Terminal only' })
    expect(marker).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(marker)
    expect(calls.launch).not.toHaveBeenCalled()
    const list = document.querySelector<HTMLElement>('[data-autofocus]')
    if (!list) throw new Error('Expected an open profile picker')
    fireEvent.keyDown(list, { key: 'End' })
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(calls.launch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cwd: appRoot, workspaceId: 'example-workspace' }),
      'claude', expect.any(Function), 'chat', { profileId: 'claude-config', profileBindingKey: 'verified-proof' },
    )
    expect(calls.show).not.toHaveBeenCalled()
    expect(calls.close).not.toHaveBeenCalled()
  })

  it('normalizes Windows drive and separators without matching separately cased folders', () => {
    useSessionBridge.setState({ sessions: [{ ...terminal, launchCwd: 'c:\\demo\\App\\' }] })
    useProject.setState({ project: { ...project, root: 'C:/demo/App' } })
    render(<ChatWaitingEditor input={waiting} />)
    expect(screen.getByRole('button', { name: 'Profile for a separate chat' })).toBeVisible()
    act(() => useProject.setState({ project: { ...project, root: 'C:/demo/app' } }))
    expect(screen.queryByRole('button', { name: 'Profile for a separate chat' })).toBeNull()
    expect(calls.launch).not.toHaveBeenCalled()
  })

  it('will not choose a different project or create a task if the original terminal is unavailable', () => {
    const view = render(<ChatWaitingEditor input={waiting} />)
    act(() => useProject.setState({ project: { ...project, root: '/different/project' } }))
    expect(screen.queryByRole('button', { name: 'Profile for a separate chat' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Back to terminal' })).toBeVisible()
    act(() => useSessionBridge.setState({ sessions: [] }))
    expect(screen.getByRole('status')).toHaveTextContent('The original terminal is no longer open.')
    expect(screen.queryByRole('button', { name: 'Back to terminal' })).toBeNull()
    view.rerender(<ChatWaitingEditor input={{ ...waiting, key: 'claude-chat-waiting:another-pane' }} />)
    expect(screen.queryByRole('button', { name: 'Profile for a separate chat' })).toBeNull()
    expect(calls.launch).not.toHaveBeenCalled()
  })
})
