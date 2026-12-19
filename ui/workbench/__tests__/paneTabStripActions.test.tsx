/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryBackend } from '../../ide/editor/core/backend'
import { EditorController, fileInput, useTabs } from '../../ide/editor/core/controller'
import { initialTabsState } from '../../ide/editor/core/model/tabs'
import { useAgents } from '../../ide/features/agents/store'
import { HOME_KIND, HOME_KEY, SESSION_KIND, sessionKey } from '../../ide/features/agents/model'
import type { AgentTask, ProjectInfo } from '../../ide/bindings'
import { useRemote } from '../../ide/platform/remote'
import { useProject } from '../../ide/platform/project'
import { resetSessionBridge, useSessionBridge, type SessionInfo } from '../sessions/sessionBridge'
import { sessionInput } from '../sessions/sessionInput'
import { registerAction } from '../../ide/platform/actions'
import { EditorAreaView } from '../../ide/editor/core/view/EditorArea'
import { ChatSidebarToggle } from '../../ide/features/agents/ChatSidebar'
import { registerEditorKind } from '../../ide/workbench/contributions'
import { omnitermActionId } from '../../platform/omnitermActions'
import type { SessionsPanelProps } from '../../components/SessionsPanel'
import { applyPreset } from '../layout/layoutPresets'
import { registerPaneTitleActions } from '../layout/paneTitleActions'
import { usePaneQuickStart } from '../sessions/paneQuickStartStore'
import { SessionsHeaderActions } from '../ShellToolWindows'
import { useSessionsView } from '../sessionsViewStore'
import { useShellPanels } from '../shellPanelsStore'

vi.mock('../../features/agent-quota/agentQuotaAPI', () => ({ listAgentProfiles: () => Promise.resolve([]), scanAgentProfiles: () => Promise.resolve([]) }))

const workspace = { id: 'w1', name: 'Work', folders: [{ id: 'f1', name: 'app', path: 'D:/app' }] }

const holder = vi.hoisted(() => ({ controller: null as unknown }))
vi.mock('../../ide/editor/core/controller', async (original) => ({
  ...(await original<object>()),
  editorController: () => holder.controller,
}))

const { resolvePath } = vi.hoisted(() => ({
  resolvePath: vi.fn(),
}))
vi.mock('../../ide/platform/ipc', async (original) => {
  const ipc = await original<typeof import('../../ide/platform/ipc')>()
  return { ...ipc, commands: {
    ...ipc.commands, fsResolveAgentPath: resolvePath,
  } }
})

const newSession = vi.fn()
let controller: EditorController
const disposers: Array<() => void> = []

beforeEach(() => {
  // jsdom has no ResizeObserver; the split layout of two panes measures itself with one.
  globalThis.ResizeObserver ??= class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
  controller = new EditorController(createMemoryBackend({}))
  holder.controller = controller
  controller.start()
  disposers.push(
    registerEditorKind({ kind: 'test-doc', title: () => 'Doc', component: () => <div data-testid="doc" /> }),
    registerPaneTitleActions(),
    registerAction({ id: omnitermActionId('newSession'), title: 'New Session', run: newSession }),
  )
})

afterEach(() => {
  cleanup()
  newSession.mockClear()
  resolvePath.mockReset()
  useRemote.setState({ session: null })
  resetSessionBridge()
  useAgents.setState({ tasks: new Map() })
  disposers.splice(0).forEach((dispose) => dispose())
  controller.stop()
  useTabs.setState(initialTabsState(), true)
  usePaneQuickStart.setState({ target: null })
  useShellPanels.setState({ sessions: null })
  localStorage.clear()
})

describe('pane actions', () => {
  it('keep tab and pane actions in the strip and float the editor actions over the content', async () => {
    await act(() => controller.openInput({ kind: 'test-doc', key: 'test-doc:1' }))
    render(<EditorAreaView />)
    const maximize = screen.getByRole('button', { name: 'Maximize this pane' })
    const newSession = screen.getByRole('button', { name: 'New terminal or agent session in this pane' })
    const split = screen.getByRole('button', { name: 'Split Right' })
    const more = screen.getByRole('button', { name: 'Tab Actions' })
    const content = screen.getByTestId('doc').closest('[role="tabpanel"]')
    const strip = screen.getByRole('tablist').parentElement
    // The strip ends with what acts on tabs and the pane: Tab Actions, then the new session.
    for (const button of [more, newSession]) {
      expect(button.closest('[role="tablist"]')).toBeNull()
      expect(strip?.contains(button)).toBe(true)
    }
    expect(more.compareDocumentPosition(newSession) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The editor's actions float at its top-right corner, as one toolbar.
    const editorActions = screen.getByRole('toolbar', { name: 'Editor actions' })
    for (const button of [split, maximize]) {
      expect(content?.contains(button)).toBe(true)
      expect(editorActions.contains(button)).toBe(true)
    }
  })

  it('drop the tab and editor actions when no tab is open', async () => {
    await act(() => controller.openInput({ kind: 'test-doc', key: 'test-doc:1' }))
    render(<EditorAreaView />)
    expect(screen.getByRole('button', { name: 'Split Right' })).toBeTruthy()
    await act(() => controller.closeEverything())
    expect(screen.queryByRole('button', { name: 'Split Right' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tab Actions' })).toBeNull()
  })

  it('places a chat action in the active editor toolbar and removes it when the chat is hidden', async () => {
    const toggle = vi.fn()
    disposers.push(registerEditorKind({
      kind: 'test-chat',
      title: () => 'Chat',
      component: () => (
        <ChatSidebarToggle
          id="chat-sidebar"
          open={false}
          onToggle={toggle}
          actions={<button type="button">Open Terminal Here</button>}
        />
      ),
      keepAlive: true,
    }))
    await act(() => controller.openInput({ kind: 'test-chat', key: 'chat:1' }))
    render(<EditorAreaView />)
    const button = screen.getByRole('button', { name: 'Toggle Chat Sidebar' })
    expect(button.closest('[role="toolbar"]')).toBe(screen.getByRole('toolbar', { name: 'Editor actions' }))
    expect(screen.getByRole('button', { name: 'Open Terminal Here' }).nextElementSibling).toBe(button)
    fireEvent.click(button)
    expect(toggle).toHaveBeenCalledOnce()
    await act(() => controller.openInput({ kind: 'test-doc', key: 'test-doc:1' }))
    expect(screen.queryByRole('button', { name: 'Toggle Chat Sidebar' })).toBeNull()
  })

  it('make their own pane the active one when pressed, and an empty pane starts a session in itself', async () => {
    const onStart = vi.fn()
    // The launcher reads only the workspaces and the start callback of the Sessions panel's props.
    useShellPanels.setState({ sessions: { workspaces: [workspace], onStart } as unknown as SessionsPanelProps })
    await act(() => controller.openInput({ kind: 'test-doc', key: 'test-doc:1' }))
    const first = useTabs.getState().activePane
    act(() => useTabs.setState(applyPreset(useTabs.getState(), '2'), true))
    render(<EditorAreaView />)
    const launcher = screen.getByRole('region', { name: 'Start a session in this pane' })
    const empty = launcher.closest('[data-pane-id]') as HTMLElement
    expect(empty.dataset.paneId).not.toBe(first)
    expect(screen.getByText('Drop a tab here to move it into this pane')).toBeTruthy()
    act(() => useTabs.setState((state) => ({ ...state, activePane: first }), true))
    const plus = empty.querySelector('button[aria-label="New terminal or agent session in this pane"], button[title="New terminal or agent session in this pane"]') as HTMLElement
    fireEvent.pointerDown(plus)
    expect(useTabs.getState().activePane).toBe(empty.dataset.paneId)
    // The launcher starts the default terminal in this pane's project, right away.
    act(() => useTabs.setState((state) => ({ ...state, activePane: first }), true))
    const terminal = screen.getByRole('button', { name: 'Terminal (default)' })
    fireEvent.pointerDown(terminal)
    fireEvent.click(terminal)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'D:/app' }), null)
    expect(useTabs.getState().activePane).toBe(empty.dataset.paneId)
  })
})

const plusName = 'New terminal or agent session in this pane'

it('Ctrl-clicks the pane + to open only the document folder; normal and modified clicks keep their action', async () => {
  await act(() => controller.openInput(fileInput('D:\\source files\\web\\index.ts')))
  render(<EditorAreaView />)
  const plus = screen.getByRole('button', { name: plusName })
  expect(plus).toHaveAttribute('data-tooltip', expect.stringContaining('Ctrl+click'))
  const start = vi.fn()
  window.addEventListener('omniterm:new-session', start)
  try {
    fireEvent.click(plus, { ctrlKey: true })
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0]![0].detail).toEqual({ cwd: 'D:/source files/web' })
    expect(newSession).not.toHaveBeenCalled()
    fireEvent.click(plus)
    fireEvent.click(plus, { ctrlKey: true, shiftKey: true })
    expect(newSession).toHaveBeenCalledTimes(2)
    expect(start).toHaveBeenCalledTimes(1)
  } finally {
    window.removeEventListener('omniterm:new-session', start)
  }
})

it('starts a fresh local shell, never the running command, and falls back on remote sessions', async () => {
  const newSessionLike = vi.fn()
  const duplicateAgent = vi.fn()
  const newLocalSessionLike = vi.fn().mockReturnValue(true)
  const session = { id: 's1', connType: 'LOCAL', cwd: '/work/app', hasCommand: true } as SessionInfo
  useSessionBridge.setState({ sessions: [session], api: {
    newSessionLike, newLocalSessionLike, duplicateAgent, killSession: vi.fn(), reconnect: vi.fn(), skipConfirm: () => false, setSkipConfirm: vi.fn(),
  } })
  disposers.push(registerEditorKind({ kind: sessionInput('s1').kind, title: () => 'Terminal', component: () => null }))
  await act(() => controller.openInput(sessionInput('s1')))
  render(<EditorAreaView />)
  const plus = screen.getByRole('button', { name: plusName })
  fireEvent.click(plus, { ctrlKey: true })
  expect(newLocalSessionLike).toHaveBeenCalledExactlyOnceWith('s1', session)
  expect(newSessionLike).not.toHaveBeenCalled()
  expect(duplicateAgent).not.toHaveBeenCalled()
  act(() => useSessionBridge.setState({ sessions: [{ ...session, connType: 'SSH' }] }))
  fireEvent.click(plus, { ctrlKey: true })
  expect(newLocalSessionLike).toHaveBeenCalledTimes(1)
  expect(newSession).toHaveBeenCalledTimes(1)
})

it('uses a wrapper task worktree without silently switching to another project', async () => {
  const { project } = useProject.getState()
  act(() => useProject.setState({ project: { root: '/repo', trusted: true } as ProjectInfo }))
  const task = { id: 'task', cwd: '/worktree/api', isolation: 'worktree' } as AgentTask
  resolvePath.mockResolvedValueOnce({ status: 'ok', data: [task.cwd, 'dir'] })
  useAgents.setState({ tasks: new Map([[task.id, task]]) })
  disposers.push(registerEditorKind({ kind: SESSION_KIND, title: () => 'Agent', component: () => null }))
  await act(() => controller.openInput({ kind: SESSION_KIND, key: sessionKey(task.id), data: { task: task.id } }))
  render(<EditorAreaView />)
  const start = vi.fn()
  window.addEventListener('omniterm:new-session', start)
  try {
    const plus = screen.getByRole('button', { name: plusName })
    fireEvent.click(plus, { ctrlKey: true })
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]![0].detail).toEqual({ cwd: task.cwd })
    resolvePath.mockResolvedValueOnce({ status: 'ok', data: null })
    fireEvent.click(plus, { ctrlKey: true })
    await waitFor(() => expect(usePaneQuickStart.getState().target).not.toBeNull())
    expect(start).toHaveBeenCalledTimes(1)
    act(() => usePaneQuickStart.setState({ target: null }))
    act(() => useAgents.setState({ tasks: new Map() }))
    fireEvent.click(plus, { ctrlKey: true })
    await waitFor(() => expect(usePaneQuickStart.getState().target).not.toBeNull())
    expect(start).toHaveBeenCalledTimes(1)
    expect(newSession).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('omniterm:new-session', start)
    act(() => useProject.setState({ project }))
  }
})

it('Ctrl-click on the Sessions header + uses the active document, including at drive root', async () => {
  await act(() => controller.openInput(fileInput('D:/index.ts')))
  render(<SessionsHeaderActions />)
  const start = vi.fn()
  window.addEventListener('omniterm:new-session', start)
  try {
    const add = screen.getByRole('button', { name: 'New Session…' })
    fireEvent.click(add)
    expect(add).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(add, { ctrlKey: true })
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0]![0].detail).toEqual({ cwd: 'D:/' })
    expect(add).toHaveAttribute('aria-expanded', 'false')
  } finally {
    window.removeEventListener('omniterm:new-session', start)
    useSessionsView.setState({ quickStartOpen: false })
  }
})

it('uses the current draft project and rejects a stale workspace selection', async () => {
  disposers.push(registerEditorKind({ kind: HOME_KIND, title: () => 'Draft', component: () => null }))
  const start = vi.fn()
  const { project } = useProject.getState()
  const { draft } = useAgents.getState()
  window.addEventListener('omniterm:new-session', start)
  try {
    act(() => {
      useProject.setState({ project: { name: 'Team', root: '/metadata', trusted: true, isGit: false, settings: {}, workspace: { version: 1, name: 'Team', projects: ['/project/a', '/project/b'] } } as ProjectInfo })
      useAgents.setState({ draft: { ...draft, projectRoot: '/project/b' } })
    })
    // Changing the workspace closes previously open tabs. Mount the draft in the new workspace.
    await act(() => controller.openInput({ kind: HOME_KIND, key: HOME_KEY }))
    render(<EditorAreaView />)
    resolvePath.mockImplementation(async (_id, cwd) => ({ status: 'ok', data: [cwd, 'dir'] }))
    const plus = screen.getByRole('button', { name: plusName })
    fireEvent.click(plus, { ctrlKey: true })
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]![0].detail).toEqual({ cwd: '/project/b' })
    act(() => useAgents.setState({ draft: { ...draft, projectRoot: '/other/workspace' } }))
    fireEvent.click(plus, { ctrlKey: true })
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
    expect(start.mock.calls[1]![0].detail).toEqual({ cwd: '/project/a' })
    // Native rejects a stale or relinked member still present in the renderer.
    resolvePath.mockResolvedValueOnce({ status: 'ok', data: null })
    fireEvent.click(plus, { ctrlKey: true })
    await waitFor(() => expect(usePaneQuickStart.getState().target).not.toBeNull())
    expect(resolvePath.mock.calls).toEqual([['', '/project/b', '/project/b'], ['', '/project/a', '/project/a'], ['', '/project/a', '/project/a']])
    expect(start).toHaveBeenCalledTimes(2)
  } finally {
    window.removeEventListener('omniterm:new-session', start)
    act(() => {
      useProject.setState({ project })
      useAgents.setState({ draft })
    })
  }
})

it('does not interpret an arbitrary contributed or virtual tab path as a local file', async () => {
  await act(() => controller.openInput({ kind: 'test-doc', key: 'fake', path: '/outside/project/rules.md' }))
  render(<EditorAreaView />)
  const start = vi.fn()
  window.addEventListener('omniterm:new-session', start)
  try {
    fireEvent.click(screen.getByRole('button', { name: plusName }), { ctrlKey: true })
    expect(newSession).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('omniterm:new-session', start)
  }
})

it('drops a verified worktree reply after focus moves away and back', async () => {
  const { project } = useProject.getState()
  act(() => useProject.setState({ project: { root: '/repo', trusted: true } as ProjectInfo }))
  const task = { id: 'task', cwd: '/worktree/api', isolation: 'worktree' } as AgentTask
  useAgents.setState({ tasks: new Map([[task.id, task]]) })
  disposers.push(registerEditorKind({ kind: SESSION_KIND, title: () => 'Agent', component: () => null }))
  await act(() => controller.openInput({ kind: SESSION_KIND, key: sessionKey(task.id), data: { task: task.id } }))
  const first = useTabs.getState().activePane
  act(() => useTabs.setState(applyPreset(useTabs.getState(), '2'), true))
  const second = Object.keys(useTabs.getState().panes).find(id => id !== first)!
  render(<EditorAreaView />)
  let complete: (result: unknown) => void = () => {}
  resolvePath.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  const start = vi.fn()
  window.addEventListener('omniterm:new-session', start)
  try {
    const pane = document.querySelector(`[data-pane-id="${first}"]`)!
    const plus = pane.querySelector(`[aria-label="${plusName}"]`)!
    fireEvent.click(plus, { ctrlKey: true })
    expect(resolvePath).toHaveBeenCalledOnce()
    act(() => {
      useTabs.setState({ activePane: second })
      useTabs.setState({ activePane: first })
    })
    await act(async () => complete({ status: 'ok', data: [task.cwd, 'dir'] }))
    expect(start).not.toHaveBeenCalled()
    expect(usePaneQuickStart.getState().target).toBeNull()
  } finally {
    window.removeEventListener('omniterm:new-session', start)
    act(() => useProject.setState({ project }))
  }
})

it('does not send remote absolute file paths to the local terminal launcher', async () => {
  await act(() => controller.openInput(fileInput('/repo/index.ts')))
  render(<EditorAreaView />)
  const start = vi.fn()
  window.addEventListener('omniterm:new-session', start)
  try {
    act(() => useRemote.setState({ session: { os: 'linux' } as never }))
    const plus = screen.getByRole('button', { name: plusName })
    fireEvent.click(plus, { ctrlKey: true })
    expect(newSession).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    fireEvent.click(plus)
    expect(newSession).toHaveBeenCalledTimes(1)
  } finally {
    window.removeEventListener('omniterm:new-session', start)
    act(() => useRemote.setState({ session: null }))
  }
})
