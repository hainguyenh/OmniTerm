/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { AgentTask } from '../../../ide/bindings'

import { useAgents } from '../../../ide/features/agents/store'
import { useWithChats } from '../chatHost'

const chat = (id: string, patch: Partial<AgentTask>) =>
  [id, { id, provider: 'claude', status: 'ready', ...patch } as AgentTask] as const

const initial = useAgents.getState()
afterEach(() => {
  cleanup()
  useAgents.setState(initial, true)
})

describe('useWithChats', () => {
  it('adds the chats to the terminals, active while they work', () => {
    const sessionIds = ['s1']
    const busy = { s1: true }
    const { result } = renderHook(() => useWithChats(sessionIds, busy))
    expect(result.current).toEqual({ sessionIds, busy })
    act(() => useAgents.setState({ tasks: new Map([chat('delegating', { working: true })]) }))
    expect(result.current).toEqual({
      sessionIds: ['s1', 'agent:delegating'],
      busy: { s1: true, 'agent:delegating': true },
    })
    // Still tracked while it only waits for the user, but not as active.
    act(() => useAgents.setState({ tasks: new Map([chat('delegating', { status: 'needsInput', working: true })]) }))
    expect(result.current.busy['agent:delegating']).toBe(false)
    act(() => useAgents.setState({ tasks: new Map() }))
    expect(result.current.sessionIds).toEqual(['s1'])
  })
})
