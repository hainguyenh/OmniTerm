/** Chats are agent sessions for Agent Quota: listed beside the terminals, held by their own suspend. */
import { describe, expect, it, vi } from 'vitest'

import type { AgentTask } from '../../../ide/bindings'
import type { AgentQuotaAPI, SessionAgent } from '../agentQuotaAPI'
import type { DiscoveredProfile } from '../usage/types'

import { chatSessionAgent, chatTaskId, quotaChats, withChatSessions } from '../chatSessions'
import { profileKeyOf } from '../profileKey'

const chat = (id: string, patch: Partial<AgentTask> = {}) => ({
  id, provider: 'claude', status: 'ready', createdMs: 1_000, profileId: null, profileBindingKey: null, ...patch,
}) as AgentTask

const discovered: DiscoveredProfile[] = [
  { agent: 'claude', profileName: 'claude', profileDir: 'C:\\dummy\\.claude', launcher: null },
  { agent: 'claude', profileName: 'claude-work', profileDir: null, launcher: 'claude-work' },
]

const terminal: SessionAgent = {
  sessionId: 's1', agent: 'claude', pid: 10, startTime: 100, profileDir: 'C:\\dummy\\work',
  profileName: 'claude-work', subAgentCount: 0, launcher: 'claude-work',
}

const named = { profileId: 'claude-work', profileBindingKey: 'bound' }

function setup(tasks: AgentTask[]) {
  const api = {
    detect: vi.fn(async () => [terminal]),
    listProfiles: vi.fn(async () => discovered),
    suspend: vi.fn(async () => ({ frozen: [], newlyFrozen: 0, errors: [] })),
    resume: vi.fn(async () => 0),
    resumeAll: vi.fn(async () => 0),
    terminate: vi.fn(async () => 0),
    getHeld: vi.fn(async () => []),
    setUnguarded: vi.fn(async () => {}),
  }
  const state = new Map(tasks.map((task) => [task.id, task]))
  const host = {
    tasks: () => [...state.values()],
    shown: () => new Set(state.keys()),
    setPaused: vi.fn(async (id: string, paused: boolean) => {
      state.set(id, { ...state.get(id)!, paused })
    }),
    cancel: vi.fn(async () => {}),
  }
  const wrapped = withChatSessions(api as unknown as AgentQuotaAPI, host)
  const user = (id: string, patch: Partial<AgentTask>) => state.set(id, { ...state.get(id)!, ...patch })
  return { api, host, wrapped, user }
}

describe('quotaChats', () => {
  it('takes the chats that are open or at work, never archived ones', () => {
    const tasks = [
      chat('tab'), chat('closed'), chat('busy', { status: 'running' }), chat('delegating', { working: true }),
      chat('held', { paused: true }), chat('gone', { status: 'archived' }),
    ]
    expect(quotaChats(tasks, new Set(['tab', 'gone'])).map((task) => task.id))
      .toEqual(['tab', 'busy', 'delegating', 'held'])
  })
})

describe('chatSessionAgent', () => {
  it('spends the same profile as a terminal of the default account', () => {
    const row = chatSessionAgent(chat('k1'), [], discovered)!
    expect(row).toMatchObject({ sessionId: 'agent:k1', agent: 'claude', pid: 0, profileDir: 'C:\\dummy\\.claude', launcher: null })
    expect(profileKeyOf(row)).toBe(profileKeyOf({ ...terminal, profileDir: 'C:\\dummy\\.claude', launcher: null }))
  })

  it('follows a named profile to the terminal, else to the launcher of that name', () => {
    expect(profileKeyOf(chatSessionAgent(chat('k1', named), [terminal], discovered)!)).toBe(profileKeyOf(terminal))
    const alone = chatSessionAgent(chat('k1', named), [], discovered)!
    expect(alone).toMatchObject({ launcher: 'claude-work', profileDir: null, profileName: 'claude-work' })
  })

  it('leaves out a chat whose account is unknown, and providers without quota', () => {
    expect(chatSessionAgent(chat('k1', { profileId: undefined }), [], discovered)).toBeNull()
    expect(chatSessionAgent(chat('k1', { profileId: 'elsewhere', profileBindingKey: 'x' }), [], discovered)).toBeNull()
    expect(chatSessionAgent(chat('k1', { provider: 'opencode' }), [], discovered)).toBeNull()
  })
})

describe('withChatSessions', () => {
  it('detects chats beside terminals', async () => {
    const { wrapped } = setup([chat('k1')])
    expect((await wrapped.detect()).map((row) => row.sessionId)).toEqual(['s1', 'agent:k1'])
    expect(chatTaskId('agent:k1')).toBe('k1')
    expect(chatTaskId('s1')).toBeNull()
  })

  it('holds a chat with its own suspend, once, and lets go of it', async () => {
    const { api, host, wrapped } = setup([chat('k1', { status: 'running' })])
    const first = await wrapped.suspend('agent:k1', 0, 1_000)
    expect(first.frozen).toHaveLength(1)
    expect(first.newlyFrozen).toBe(1)
    expect((await wrapped.suspend('agent:k1', 0, 1_000)).newlyFrozen).toBe(0)
    expect(host.setPaused).toHaveBeenCalledTimes(1)
    expect(await wrapped.getHeld!('agent:k1')).toHaveLength(1)
    await wrapped.resume('agent:k1')
    expect(host.setPaused).toHaveBeenLastCalledWith('k1', false)
    expect(api.suspend).not.toHaveBeenCalled()
    expect(api.resume).not.toHaveBeenCalled()
  })

  it('leaves alone a chat the user suspended', async () => {
    const { host, wrapped } = setup([chat('k1', { paused: true })])
    const report = await wrapped.suspend('agent:k1', 0, 1_000)
    expect(report.frozen).toHaveLength(1)
    await wrapped.resume('agent:k1')
    await wrapped.resumeAll()
    expect(host.setPaused).not.toHaveBeenCalled()
  })

  it('does not suspend again what the user resumed, until the guard lets go', async () => {
    const { host, wrapped, user } = setup([chat('k1', { status: 'running' })])
    await wrapped.suspend('agent:k1', 0, 1_000)
    user('k1', { paused: false })
    await wrapped.suspend('agent:k1', 0, 1_000)
    await wrapped.suspend('agent:k1', 0, 1_000)
    expect(host.setPaused).toHaveBeenCalledTimes(1)
    await wrapped.resume('agent:k1')
    await wrapped.suspend('agent:k1', 0, 1_000)
    expect(host.setPaused).toHaveBeenLastCalledWith('k1', true)
  })

  it('resumes the chats it holds when everything is let go', async () => {
    const { api, host, wrapped } = setup([chat('k1', { status: 'running' })])
    await wrapped.suspend('agent:k1', 0, 1_000)
    await wrapped.resumeAll()
    expect(api.resumeAll).toHaveBeenCalled()
    expect(host.setPaused).toHaveBeenLastCalledWith('k1', false)
  })

  it('stops a chat instead of killing a process, and keeps chats out of the guard file', async () => {
    const { api, host, wrapped } = setup([chat('k1', { status: 'running' })])
    await wrapped.terminate('agent:k1', 0, 1_000)
    expect(host.cancel).toHaveBeenCalledWith('k1')
    await wrapped.setUnguarded!(null, [{ pid: 0, startTime: 1_000 }, { pid: 10, startTime: 100 }])
    expect(api.setUnguarded).toHaveBeenCalledWith(null, [{ pid: 10, startTime: 100 }])
    await wrapped.suspend('s1', 10, 100)
    expect(api.suspend).toHaveBeenCalledWith('s1', 10, 100)
    expect(api.terminate).not.toHaveBeenCalled()
  })

  it('tries again to resume a chat that refused, until it takes', async () => {
    const { host, wrapped } = setup([chat('k1', { status: 'running' })])
    await wrapped.suspend('agent:k1', 0, 1_000)
    host.setPaused.mockRejectedValueOnce(new Error('a message is being sent'))
    await expect(wrapped.resume('agent:k1')).rejects.toThrow('a message is being sent')
    await wrapped.detect()
    expect(host.setPaused).toHaveBeenCalledTimes(3)
    expect(host.setPaused).toHaveBeenLastCalledWith('k1', false)
    await wrapped.detect()
    expect(host.setPaused).toHaveBeenCalledTimes(3)
  })

  it('drops a chat that was archived while held', async () => {
    const { host, wrapped, user } = setup([chat('k1', { status: 'running' })])
    await wrapped.suspend('agent:k1', 0, 1_000)
    user('k1', { status: 'archived' })
    expect(await wrapped.resume('agent:k1')).toBe(0)
    expect(host.setPaused).toHaveBeenCalledTimes(1)
    expect(await wrapped.getHeld!()).toHaveLength(0)
  })
})
