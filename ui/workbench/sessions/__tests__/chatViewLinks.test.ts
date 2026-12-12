/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  chatPanes,
  chatViewLink,
  paneShowingTask,
  paneViewMode,
  resetChatViewLinksForTests,
  setChatViewLink,
  subscribeChatViewLinks,
} from '../chatViewLinks'

const KEY = 'omniterm.agentChatLinks'
const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e'
const link = { taskId: 'task1', sessionId: SESSION, profileDir: 'C:/p', launcher: 'claude-th', profileName: 'th', showing: 'chat' as const }

beforeEach(() => {
  localStorage.clear()
  resetChatViewLinksForTests()
})

describe('chat view links', () => {
  it('keeps which task a pane hands over to, and which side it shows', () => {
    const listener = vi.fn()
    const stop = subscribeChatViewLinks(listener)
    expect(paneViewMode('tab1')).toBe('terminal')
    setChatViewLink('tab1', link)
    setChatViewLink('tab2', { ...link, taskId: 'task2', showing: 'terminal' })
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    expect(paneViewMode('tab1')).toBe('chat')
    expect(paneViewMode('tab2')).toBe('terminal')
    expect(paneShowingTask('task1')).toBe('tab1')
    expect(paneShowingTask('task2')).toBeUndefined()
    expect(chatPanes().map(([tabId]) => tabId)).toEqual(['tab1'])
  })

  it('reads the links back after a restart', () => {
    setChatViewLink('tab1', link)
    resetChatViewLinksForTests()
    expect(chatViewLink('tab1')).toEqual(link)
  })

  it('drops malformed or unsafe saved links', () => {
    localStorage.setItem(KEY, JSON.stringify({
      ok: { taskId: 't', sessionId: SESSION, profileDir: 'C:/p', showing: 'terminal', launcher: 7 },
      badId: { ...link, sessionId: '../../x' },
      badMode: { ...link, showing: 'browser' },
      noDir: { ...link, profileDir: '' },
      notObject: 'chat',
    }))
    resetChatViewLinksForTests()
    expect(chatViewLink('ok')).toEqual({ taskId: 't', sessionId: SESSION, profileDir: 'C:/p', showing: 'terminal' })
    for (const id of ['badId', 'badMode', 'noDir', 'notObject']) expect(chatViewLink(id)).toBeUndefined()
    localStorage.setItem(KEY, 'not json')
    resetChatViewLinksForTests()
    expect(chatViewLink('ok')).toBeUndefined()
    localStorage.setItem(KEY, '[]')
    resetChatViewLinksForTests()
    expect(chatPanes()).toEqual([])
  })
})
