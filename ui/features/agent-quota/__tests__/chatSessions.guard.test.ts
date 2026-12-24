/** The quota engine over chats: a limit holds one with its own suspend, the reset releases it. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentTask } from '../../../ide/bindings'
import type { AgentQuotaAPI } from '../agentQuotaAPI'
import type { QuotaSnapshot } from '../usage/types'

import { withChatSessions } from '../chatSessions'
import { DEFAULT_QUOTA_CONFIG, type QuotaConfig } from '../quotaConfig'
import { QuotaEngine } from '../quotaEngine'
import { getQuotaState, resetQuotaStore, updateQuota } from '../quotaStore'

const T0 = Date.UTC(2026, 8, 25, 3, 0)
const RESET = T0 + 3_600_000

const reading = (session: number, resetsAt = RESET, at = T0): QuotaSnapshot => ({
  windows: [{ kind: 'session', label: 's', usedPct: session, resetsAt }],
  fetchedAt: at,
})

function setup(config: QuotaConfig = DEFAULT_QUOTA_CONFIG) {
  let now = T0
  let usage = reading(99)
  let task = {
    id: 'k1', provider: 'claude', status: 'running', createdMs: 1_000, profileId: null, profileBindingKey: null,
  } as unknown as AgentTask
  const terminals = {
    info: vi.fn(async () => true),
    detect: vi.fn(async () => []),
    listProfiles: vi.fn(async () => [{ agent: 'claude' as const, profileName: 'claude', profileDir: 'C:\\dummy\\.claude', launcher: null }]),
    suspend: vi.fn(async () => ({ frozen: [], newlyFrozen: 0, errors: [] })),
    resume: vi.fn(async () => 0),
    resumeAll: vi.fn(async () => 0),
    terminate: vi.fn(async () => 0),
    fetchUsage: vi.fn(async () => usage),
    wake: vi.fn(async () => ({ ok: true })),
  }
  const host = {
    tasks: () => [task],
    shown: () => new Set(['k1']),
    setPaused: vi.fn(async (_id: string, paused: boolean) => { task = { ...task, paused } }),
    cancel: vi.fn(async () => {}),
  }
  const api: AgentQuotaAPI = withChatSessions(terminals as unknown as AgentQuotaAPI, host)
  const engine = new QuotaEngine({ api, now: () => now, random: () => 0, setTimer: () => 0, clearTimer: vi.fn() })
  updateQuota((state) => ({ ...state, config }))
  engine.setInputs({ sessionIds: ['agent:k1'], busy: { 'agent:k1': true } })
  const run = async (at: number, next?: QuotaSnapshot) => {
    now = at
    if (next) usage = next
    // The first tick finds the chat and reads its profile; the second applies what arrived.
    for (let i = 0; i < 2; i += 1) {
      await engine.tick()
      await engine.settle()
    }
  }
  return { engine, host, terminals, run, paused: () => !!task.paused }
}

beforeEach(() => resetQuotaStore())

describe('the quota guard over a chat', () => {
  it('suspends it at the limit and resumes it after the reset, freezing no process', async () => {
    const { host, terminals, run, paused } = setup()
    await run(T0)
    expect(Object.keys(getQuotaState().terminals)).toEqual(['agent:k1'])
    expect(paused()).toBe(true)
    await run(T0 + 600_000)
    const after = RESET + 3_600_000
    await run(after, reading(5, after + 3_600_000, after))
    await run(after + 600_000)
    expect(paused()).toBe(false)
    expect(host.setPaused.mock.calls).toEqual([['k1', true], ['k1', false]])
    expect(terminals.suspend).not.toHaveBeenCalled()
    expect(terminals.resume).not.toHaveBeenCalled()
  })

  it('only says so when suspend at the limit is off', async () => {
    const claude = { ...DEFAULT_QUOTA_CONFIG.agents.claude, suspendAtLimit: false }
    const { host, run } = setup({ ...DEFAULT_QUOTA_CONFIG, agents: { ...DEFAULT_QUOTA_CONFIG.agents, claude } })
    await run(T0)
    expect(host.setPaused).not.toHaveBeenCalled()
  })

  it('suspends by hand and says the chat was suspended, not frozen', async () => {
    const { engine, run, paused } = setup()
    await run(T0, reading(5))
    engine.suspend('agent:k1')
    await engine.settle()
    expect(paused()).toBe(true)
    expect(getQuotaState().notices.at(-1)?.message).toBe('Suspended the chat of Claude Code (claude).')
  })
})
