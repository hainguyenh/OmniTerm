/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTabs } from '../../../ide/editor/core/controller'
import { initialTabsState, openTab } from '../../../ide/editor/core/model/tabs'
import { SESSION_KIND, sessionKey } from '../../../ide/features/agents/model'
import { useAgents } from '../../../ide/features/agents/store'
import { listenForWebChats, showWebChat, TASK_WAIT_MS } from '../showWebChat'

const mocks = vi.hoisted(() => ({ listen: vi.fn(), unlisten: vi.fn(), windowLabel: 'main' }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: mocks.windowLabel }) }))

const tasks = (...ids: string[]) =>
  new Map(ids.map((id) => [id, { id, title: `Chat ${id}`, provider: 'claude', status: 'ready' }])) as never
const file = { kind: 'file', key: 'file:/a.ts', path: '/a.ts', data: {} }
const pane = () => {
  const state = useTabs.getState()
  return state.panes[state.activePane]!
}
const shownKey = () => pane().tabs.find((tab) => tab.id === pane().active)?.input.key
const keys = () => pane().tabs.map((tab) => tab.input.key)
const openFile = (preview = false) => {
  const state = useTabs.getState()
  useTabs.setState(openTab(state, state.activePane, file, { preview }).state, true)
}

beforeEach(() => {
  mocks.windowLabel = 'main'
  mocks.listen.mockReset().mockResolvedValue(mocks.unlisten)
  useTabs.setState(initialTabsState(), true)
  useAgents.setState({ tasks: tasks() })
})

afterEach(() => vi.useRealTimers())

describe('showWebChat', () => {
  it('opens a tab for the chat without taking the pane from what is shown', async () => {
    openFile(true)
    useAgents.setState({ tasks: tasks('a') })
    await expect(showWebChat({ task: 'a' })).resolves.toBe(true)
    expect(keys()).toEqual(['file:/a.ts', sessionKey('a')])
    expect(shownKey()).toBe('file:/a.ts')
    const added = pane().tabs.at(-1)!
    expect(added.input).toEqual({ kind: SESSION_KIND, key: sessionKey('a'), data: { task: 'a', title: 'Chat a' } })
  })

  it('waits for the chat to reach this window', async () => {
    const shown = showWebChat({ task: 'late' })
    expect(keys()).toEqual([])
    useAgents.setState({ tasks: tasks('late') })
    await expect(shown).resolves.toBe(true)
    expect(keys()).toEqual([sessionKey('late')])
  })

  it('gives up on a chat that never arrives', async () => {
    vi.useFakeTimers()
    const shown = showWebChat({ task: 'gone' })
    await vi.advanceTimersByTimeAsync(TASK_WAIT_MS)
    await expect(shown).resolves.toBe(false)
    useAgents.setState({ tasks: tasks('gone') })
    expect(keys()).toEqual([])
  })

  it('opens one tab however often it is told', async () => {
    useAgents.setState({ tasks: tasks('a') })
    await showWebChat({ task: 'a' })
    await showWebChat({ task: 'a' })
    expect(keys()).toEqual([sessionKey('a')])
  })

  it.each([[null], [{}], [{ task: 5 }], [{ task: '' }], [{ task: 'x'.repeat(201) }]])(
    'ignores %j',
    async (payload) => {
      await expect(showWebChat(payload)).resolves.toBe(false)
      expect(keys()).toEqual([])
    },
  )
})

describe('listenForWebChats', () => {
  it('shows what the event names, in the main window only', async () => {
    useAgents.setState({ tasks: tasks('a') })
    const stop = listenForWebChats()
    expect(mocks.listen).toHaveBeenCalledWith('omniterm://web-chat-created', expect.any(Function))
    mocks.listen.mock.calls[0][1]({ payload: { task: 'a' } })
    await vi.waitFor(() => expect(keys()).toEqual([sessionKey('a')]))
    stop()
    await vi.waitFor(() => expect(mocks.unlisten).toHaveBeenCalled())

    mocks.listen.mockClear()
    mocks.windowLabel = 'term-1'
    listenForWebChats()()
    expect(mocks.listen).not.toHaveBeenCalled()
  })
})
