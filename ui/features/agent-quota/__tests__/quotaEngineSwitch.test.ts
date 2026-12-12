import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { QuotaSnapshot } from '../usage/types'
import type { AgentQuotaAPI, SessionAgent } from '../agentQuotaAPI'

import { DEFAULT_QUOTA_CONFIG } from '../quotaConfig'
import { QuotaEngine } from '../quotaEngine'
import { getQuotaState, registerQuotaCommands, resetQuotaStore, updateQuota } from '../quotaStore'
import { setQuotaEnabled } from '../quotaToggle'

const T0 = Date.UTC(2026, 8, 25, 3, 0)
const KEY = 'claude:c:\\p\\work'

const agent: SessionAgent = {
  sessionId: 's1', agent: 'claude', pid: 10, startTime: 100, profileDir: 'C:\\p\\work', profileName: 'work',
  subAgentCount: 0, launcher: null,
}

const reading = (session: number, at = T0): QuotaSnapshot => ({
  windows: [{ kind: 'session', label: 's', usedPct: session, resetsAt: T0 + 3_600_000 }],
  fetchedAt: at,
})

/** A promise settled by hand, to land an answer after the switch was flipped. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function setup() {
  const now = T0
  let rows: SessionAgent[] = [agent]
  const api = {
    info: vi.fn(async () => true),
    detect: vi.fn(async () => rows),
    suspend: vi.fn(async (_id: string, pid: number, startTime: number) => ({ frozen: [{ pid, startTime, image: 'claude.exe' }], newlyFrozen: 1, errors: [] as string[] })),
    resume: vi.fn(async () => 1),
    resumeAll: vi.fn(async () => 0),
    terminate: vi.fn(async () => 1),
    fetchUsage: vi.fn(async () => reading(40)),
    readBridge: vi.fn(async (): Promise<QuotaSnapshot | null> => null),
    wake: vi.fn(async () => ({ ok: true })),
  } satisfies AgentQuotaAPI
  const delays: number[] = []
  const engine = new QuotaEngine({
    api,
    now: () => now,
    random: () => 0,
    setTimer: (_run, ms) => { delays.push(ms); return delays.length },
    clearTimer: vi.fn(),
  })
  updateQuota((state) => ({ ...state, config: DEFAULT_QUOTA_CONFIG }))
  engine.setInputs({ sessionIds: ['s1'], busy: {} })
  const run = async () => {
    await engine.tick()
    await engine.settle()
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { api, engine, run, flush, delays, setRows: (next: SessionAgent[]) => { rows = next } }
}

const turn = (enabled: boolean) => updateQuota((state) => ({ ...state, config: { ...state.config, enabled } }))

beforeEach(() => resetQuotaStore())

describe('the Agent Quota switch and the engine', () => {
  it('defaults to on', () => {
    expect(getQuotaState().config.enabled).toBe(true)
  })

  it('stops detecting, reading, following bridges and waking while off, and picks up again when on', async () => {
    const { api, run } = setup()
    await run()
    expect(api.detect).toHaveBeenCalledTimes(1)
    expect(api.fetchUsage).toHaveBeenCalledTimes(1)
    expect(api.readBridge).toHaveBeenCalled()

    turn(false)
    api.detect.mockClear()
    api.fetchUsage.mockClear()
    api.readBridge.mockClear()
    updateQuota((state) => ({ ...state, profiles: { ...state.profiles, [KEY]: { ...state.profiles[KEY], nextFetchAt: 0 } } }))
    await run()
    await run()
    expect(api.detect).not.toHaveBeenCalled()
    expect(api.fetchUsage).not.toHaveBeenCalled()
    expect(api.readBridge).not.toHaveBeenCalled()
    expect(api.wake).not.toHaveBeenCalled()

    turn(true)
    await run()
    expect(api.detect).toHaveBeenCalledTimes(1)
    expect(api.fetchUsage).toHaveBeenCalledTimes(1)
  })

  it('thaws what it had frozen as soon as it is switched off, and freezes nothing afterwards', async () => {
    const { api, run, engine } = setup()
    await run()
    updateQuota((state) => ({ ...state, guards: { 's1:10:100': { phase: 'suspended', lastAttemptAt: T0, risingCount: 0 } } }))
    turn(false)
    engine.poke()
    await engine.settle()
    await run()
    expect(api.resume).toHaveBeenCalledWith('s1')
    expect(getQuotaState().guards['s1:10:100'].phase).toBe('active')
    expect(api.suspend).not.toHaveBeenCalled()
  })

  it('ignores a quota read that lands after it was switched off', async () => {
    const { api, engine, flush } = setup()
    const late = deferred<QuotaSnapshot>()
    api.fetchUsage.mockReturnValueOnce(late.promise)
    const tick = engine.tick()
    await flush()
    expect(api.fetchUsage).toHaveBeenCalledTimes(1)
    turn(false)
    // Above the limit: with the switch on this reading would freeze the agent.
    late.resolve(reading(99))
    await tick
    await engine.settle()
    expect(api.suspend).not.toHaveBeenCalled()
    const profile = getQuotaState().profiles[KEY]
    expect(profile.lastGood).toBeUndefined()
    expect(profile.fetching).toBe(false)
    expect(getQuotaState().notices).toEqual([])
  })

  it('ignores a process table and a bridge record that arrive after it was switched off', async () => {
    const { api, engine, run, flush } = setup()
    const rows = deferred<SessionAgent[]>()
    api.detect.mockReturnValueOnce(rows.promise)
    const tick = engine.tick()
    await flush()
    turn(false)
    rows.resolve([agent])
    await tick
    expect(getQuotaState().terminals).toEqual({})

    turn(true)
    await run()
    const record = deferred<QuotaSnapshot | null>()
    api.readBridge.mockReturnValueOnce(record.promise)
    updateQuota((state) => ({ ...state, profiles: { ...state.profiles, [KEY]: { ...state.profiles[KEY], bridgeAt: undefined } } }))
    const next = engine.tick()
    await flush()
    turn(false)
    record.resolve({ ...reading(97, T0 + 5_000), source: 'statusline' })
    await next
    await engine.settle()
    expect(getQuotaState().profiles[KEY].bridgeAt).toBeUndefined()
    expect(api.suspend).not.toHaveBeenCalled()
  })

  it('sends no wake-up while off, not even a manual one', async () => {
    const { api, engine, run } = setup()
    await run()
    turn(false)
    engine.wake('all')
    engine.wake({ sessionId: 's1' })
    await engine.settle()
    expect(api.wake).not.toHaveBeenCalled()
    turn(true)
    engine.wake({ sessionId: 's1' })
    await engine.settle()
    expect(api.wake).toHaveBeenCalledTimes(1)
  })

  it('drops a process scan that answers after the switch was flipped off', async () => {
    const { api, engine, flush } = setup()
    const rows = deferred<SessionAgent[]>()
    api.detect.mockReturnValueOnce(rows.promise)
    engine.start()
    await flush()
    turn(false)
    engine.poke()
    rows.resolve([agent])
    await flush()
    await engine.settle()
    expect(getQuotaState().terminals).toEqual({})
    expect(api.readBridge).not.toHaveBeenCalled()
    engine.stop()
  })

  it('setQuotaEnabled persists the switch and refreshes every profile only when turning on', async () => {
    const { run } = setup()
    await run()
    const saved: boolean[] = []
    const refreshed = vi.fn()
    registerQuotaCommands({ saveConfig: (config) => saved.push(config.enabled), refresh: refreshed })
    setQuotaEnabled(false)
    expect(getQuotaState().config.enabled).toBe(false)
    expect(refreshed).not.toHaveBeenCalled()
    setQuotaEnabled(false)
    setQuotaEnabled(true)
    expect(saved).toEqual([false, true])
    expect(refreshed).toHaveBeenCalledTimes(1)
  })
})
