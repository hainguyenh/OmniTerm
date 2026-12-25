// @vitest-environment jsdom
/** A new name reaches the tab label and the Sessions list with the task's own event. */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentEvent, AgentTask } from '@/bindings'
import { useEditorTabTitles } from '@/workbench/contributions'
import { useSessionsChats } from '../useSessionsChats'
import { connect, disconnect } from '@/features/agents/store'

const { subscribe } = vi.hoisted(() => ({ subscribe: vi.fn() }))
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  Channel: class {},
}))
vi.mock('@/workbench/contributions', async (original) => ({
  ...(await original<typeof import('@/workbench/contributions')>()),
  editorService: () => ({}),
}))
vi.mock('@/platform/ipc', async (original) => ({
  ...(await original<typeof import('@/platform/ipc')>()),
  isTauri: () => true,
  call: async (value: unknown) => value,
  commands: { agentSubscribe: subscribe, agentChanges: () => [], agentProviders: () => [] },
}))

const task = {
  id: 'a', title: 'Fix the lexer', provider: 'claude', cwd: '/project', status: 'running',
  isolation: 'local', config: [], commands: [], queue: [],
} as unknown as AgentTask

afterEach(() => {
  cleanup()
  disconnect()
})

it('renames the tab and the listed chat of a running task at once', async () => {
  let emit: (event: AgentEvent) => void = () => {}
  subscribe.mockImplementation((channel: { onmessage: typeof emit }) => {
    emit = channel.onmessage
    return [task]
  })
  await connect()
  const list = renderHook(() => useSessionsChats({}, []))
  expect(list.result.current.map((chat) => chat.name)).toEqual(['Fix the lexer'])
  const revision = useEditorTabTitles.getState().revision
  act(() => emit({ type: 'task', task: { ...task, title: 'Lexer work', originalTitle: 'Fix the lexer' } }))
  expect(useEditorTabTitles.getState().revision).toBeGreaterThan(revision)
  expect(list.result.current.map((chat) => chat.name)).toEqual(['Lexer work'])
})
