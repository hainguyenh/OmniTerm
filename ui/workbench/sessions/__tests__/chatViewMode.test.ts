/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'omniterm.agentViewMode'

async function load() {
  vi.resetModules()
  return import('../chatViewMode')
}

beforeEach(() => {
  localStorage.clear()
})

describe('agent view mode', () => {
  it('defaults to the terminal', async () => {
    const { agentViewMode } = await load()
    expect(agentViewMode('claude')).toBe('terminal')
  })

  it('remembers the mode per agent', async () => {
    const { agentViewMode, setAgentViewMode } = await load()
    setAgentViewMode('claude', 'chat')
    expect(agentViewMode('claude')).toBe('chat')
    expect(agentViewMode('codex')).toBe('terminal')
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).toEqual({ claude: 'chat' })
  })

  it('survives a reload: the mode is read back from storage', async () => {
    const first = await load()
    first.setAgentViewMode('claude', 'chat')
    const second = await load()
    expect(second.agentViewMode('claude')).toBe('chat')
  })

  it('reads malformed storage as the terminal', async () => {
    localStorage.setItem(KEY, 'not json')
    expect((await load()).agentViewMode('claude')).toBe('terminal')
    localStorage.setItem(KEY, JSON.stringify({ claude: 'browser', codex: 'chat' }))
    const mod = await load()
    expect(mod.agentViewMode('claude')).toBe('terminal')
    expect(mod.agentViewMode('codex')).toBe('chat')
    localStorage.setItem(KEY, JSON.stringify(['chat']))
    expect((await load()).agentViewMode('claude')).toBe('terminal')
  })

  it('re-renders a hook when the mode changes', async () => {
    const { setAgentViewMode, useAgentViewMode } = await load()
    const { result } = renderHook(() => useAgentViewMode('claude'))
    expect(result.current).toBe('terminal')
    act(() => setAgentViewMode('claude', 'chat'))
    expect(result.current).toBe('chat')
  })
})
