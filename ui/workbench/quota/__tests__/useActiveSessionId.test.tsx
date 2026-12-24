/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useTabs } from '../../../ide/editor/core/controller'
import { initialTabsState, openTab } from '../../../ide/editor/core/model/tabs'
import type { EditorInput } from '../../../ide/workbench/contributions'
import { resetChatViewLinksForTests, setChatViewLink } from '../../sessions/chatViewLinks'
import { sessionInput } from '../../sessions/sessionInput'
import { useActiveSessionId } from '../useActiveSessionId'

const open = (input: EditorInput) => act(() => {
  const state = useTabs.getState()
  useTabs.setState(openTab(state, state.activePane, input).state, true)
})

beforeEach(() => {
  localStorage.clear()
  resetChatViewLinksForTests()
  useTabs.setState(initialTabsState(), true)
})
afterEach(cleanup)

describe('useActiveSessionId', () => {
  it('names the chat of an active chat tab', () => {
    const { result } = renderHook(useActiveSessionId)
    expect(result.current).toBeNull()
    open({ kind: 'agent-session', key: 'agent:k1', data: { task: 'k1' } })
    expect(result.current).toBe('agent:k1')
  })

  it('names the chat a terminal pane shows, and the terminal again once it returns', () => {
    const { result } = renderHook(useActiveSessionId)
    open(sessionInput('t1'))
    expect(result.current).toBe('t1')
    const link = { taskId: 'k1', sessionId: '11111111-1111-4111-8111-111111111111', profileDir: 'C:/dummy' }
    act(() => setChatViewLink('t1', { ...link, showing: 'chat' }))
    expect(result.current).toBe('agent:k1')
    act(() => setChatViewLink('t1', { ...link, showing: 'terminal' }))
    expect(result.current).toBe('t1')
  })
})
