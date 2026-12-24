/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTabs } from '../../../ide/editor/core/controller'
import { initialTabsState, openTab } from '../../../ide/editor/core/model/tabs'
import { SESSION_KIND, sessionKey } from '../../../ide/features/agents/model'
import { useAgents } from '../../../ide/features/agents/store'
import { useProject } from '../../../ide/platform/project'
import { resetPanePresenceForTests, setPanePresence, type PanePresence } from '../../../utils/agentPresenceStore'
import { resetChatViewLinksForTests, setChatViewLink } from '../../../workbench/sessions/chatViewLinks'
import { resetSessionBridge, useSessionBridge, type SessionInfo } from '../../../workbench/sessions/sessionBridge'
import { AGENT_SETTLE_MS, publishOpenSessions } from '../publishOpenSessions'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), windowLabel: 'main' }))
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: mocks.windowLabel }) }))

const terminal = (id: string) => ({ id, connId: id, name: id, connType: 'LOCAL' }) as SessionInfo
const presence = (agent: PanePresence['agent']) => ({ agent, profileName: agent, pid: 1, startTime: 1 })
const show = (...ids: string[]) => useSessionBridge.setState({ sessions: ids.map(terminal), restoreSettled: true })
const chat = (task: string) => {
  const state = useTabs.getState()
  const input = { kind: SESSION_KIND, key: sessionKey(task), data: { task } }
  useTabs.setState(openTab(state, state.activePane, input).state, true)
}
const link = (taskId: string, showing: 'chat' | 'terminal') =>
  ({ taskId, sessionId: '00000000-0000-4000-8000-000000000001', profileDir: '/demo/profile', showing })
const sent = () => mocks.invoke.mock.calls.map(([, args]) => args)
const tick = (ms = 10) => vi.advanceTimersByTimeAsync(ms)

let stop: () => void = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.windowLabel = 'main'
  mocks.invoke.mockReset().mockResolvedValue(null)
  resetSessionBridge()
  resetPanePresenceForTests()
  useTabs.setState(initialTabsState(), true)
  useAgents.setState({ docked: null, tasks: new Map() })
  localStorage.clear()
  resetChatViewLinksForTests()
  useProject.setState({ opening: false })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe('publishOpenSessions', () => {
  it('reports the open terminals with their agents and the open chats', async () => {
    show('t1', 't2')
    setPanePresence({ t1: presence('codex') })
    chat('a')
    useAgents.setState({ docked: 'b' })
    stop = publishOpenSessions()
    await tick()
    expect(mocks.invoke).toHaveBeenLastCalledWith('web_access_open_sessions', {
      terminals: [{ id: 't1', agent: 'codex' }, { id: 't2', agent: null }],
      chats: ['a', 'b'],
    })
  })

  it('counts a chat without a tab while it holds work, is suspended or shows in a pane', async () => {
    const task = (id: string, extra: object = {}) => [id, { id, status: 'ready', ...extra }] as const
    show('t1')
    setChatViewLink('t1', link('in-pane', 'chat'))
    setChatViewLink('gone', link('closed-pane', 'chat'))
    setChatViewLink('t2', link('terminal-side', 'terminal'))
    useAgents.setState({
      tasks: new Map([
        task('working', { working: true }),
        task('asking', { status: 'needsInput' }),
        task('suspended', { paused: true }),
        task('background', { background: [{}] }),
        task('idle'),
        task('over', { status: 'archived', working: true }),
      ]) as never,
    })
    stop = publishOpenSessions()
    await tick()
    expect(sent().at(-1)).toMatchObject({ chats: ['asking', 'background', 'in-pane', 'suspended', 'working'] })
  })

  it('waits for the restore and for a project that is opening', async () => {
    stop = publishOpenSessions()
    await tick()
    expect(mocks.invoke).not.toHaveBeenCalled()
    useProject.setState({ opening: true })
    show('t1')
    await tick()
    expect(mocks.invoke).not.toHaveBeenCalled()
    useProject.setState({ opening: false })
    await tick()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })

  it('reports a change once, and nothing when nothing changed', async () => {
    show('t1')
    stop = publishOpenSessions()
    await tick()
    show('t1')
    await tick()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    chat('a')
    await tick()
    expect(sent().at(-1)).toMatchObject({ chats: ['a'] })
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
  })

  it('keeps an agent that one scan missed, and drops it when it stays away', async () => {
    show('t1')
    setPanePresence({ t1: presence('claude') })
    stop = publishOpenSessions()
    await tick()
    setPanePresence({})
    await tick(AGENT_SETTLE_MS - 1000)
    setPanePresence({ t1: presence('claude') })
    await tick(AGENT_SETTLE_MS)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    setPanePresence({})
    await tick(AGENT_SETTLE_MS + 100)
    expect(sent().at(-1)).toMatchObject({ terminals: [{ id: 't1', agent: null }] })
  })

  it('drops a closed terminal at once', async () => {
    show('t1')
    setPanePresence({ t1: presence('claude') })
    stop = publishOpenSessions()
    await tick()
    show()
    await tick()
    expect(sent().at(-1)).toMatchObject({ terminals: [] })
  })

  it('tries again after a report that failed', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('not ready'))
    show('t1')
    stop = publishOpenSessions()
    await tick()
    show('t1')
    await tick()
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
  })

  it('says nothing from a window that is not the main one', async () => {
    mocks.windowLabel = 'term-1'
    show('t1')
    stop = publishOpenSessions()
    await tick()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
