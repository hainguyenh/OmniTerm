/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAgents } from '../../ide/features/agents/store'
import { useWebState } from '../webState'
import { WebSessions } from '../WebSessions'
import { useWebTerminals } from '../webTerminals'
import { asBrowser } from './asBrowser'

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(async (command: string) =>
    command === 'web_sessions_list' ? { sessions: [], chats: ['delegating', 'asking', 'idle'] } : [],
  ),
}))
vi.mock('../../features/outside-agents/RunningElsewhere', () => ({ RunningElsewhere: () => null }))

const task = (id: string, patch: object) =>
  [id, { id, title: `Chat ${id}`, provider: 'claude', status: 'ready', cwd: '/work/app', ...patch }] as const

let leave: () => void
beforeEach(() => {
  leave = asBrowser(['web_sessions_list'])
  useWebState.setState({ screen: 'sessions', sidebarOpen: true, generation: 0, following: false })
  useWebTerminals.setState({ sessions: [], chats: ['delegating', 'asking', 'idle'], loaded: true, error: null })
})
afterEach(() => {
  cleanup()
  leave()
})

describe('a chat row on the Sessions screen', () => {
  it('says Working while the chat waits for its subagents or commands', () => {
    useAgents.setState({
      tasks: new Map([
        task('delegating', { working: true }),
        task('asking', { status: 'needsInput' }),
        task('idle', {}),
      ]) as never,
      error: null,
    })
    render(<WebSessions />)
    const rows = within(screen.getByRole('region', { name: 'Chats' })).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Working'),
      expect.stringContaining('Waiting for you'),
      expect.stringContaining('Done'),
    ])
  })
})
