import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { QuotaConfig } from '../quotaConfig'

import { parseProfileGuardrails } from '../profileGuardrails'
import { DEFAULT_QUOTA_CONFIG, parseQuotaConfig } from '../quotaConfig'
import { configFor, getQuotaState, loadQuotaConfig, registerQuotaCommands, resetQuotaStore, setProfileOverride } from '../quotaStore'

import { NOW, seed, sharedOverride, terminal, WORK_KEY } from './quotaFixtures'

const HOME = terminal({ sessionId: 's3', instanceKey: 's3:30:300', profileDir: 'C:\\p\\home', profileName: 'home', profileKey: 'claude:c:\\p\\home' })

/** What settings.json holds after a save, read back the way the app reads it on start. */
const roundTrip = (config: QuotaConfig): QuotaConfig => parseQuotaConfig(JSON.parse(JSON.stringify(config)))

beforeEach(() => {
  resetQuotaStore()
  vi.useFakeTimers()
})
afterEach(() => {
  resetQuotaStore()
  vi.useRealTimers()
})

describe('parseProfileGuardrails', () => {
  it('keeps valid sparse entries with their agent and profile directory', () => {
    const parsed = parseProfileGuardrails({
      [WORK_KEY]: {
        agent: 'claude', profileDir: 'C:\\p\\work', updatedAt: NOW,
        limits: { session: 80, weekly: 300, monthly: 'x' }, suspendAtLimit: false, showWeekly: true,
        wake: { mode: 'timeOfDay', time: '05:30', delayMinutes: 2, prompt: ' hello ' },
        resumeRecovery: { delaySeconds: 99 }, agyModelFamily: 'gemini',
      },
    })
    expect(parsed[WORK_KEY]).toEqual({
      agent: 'claude', profileDir: 'C:\\p\\work', updatedAt: NOW,
      limits: { session: 80, weekly: 100 }, suspendAtLimit: false, showWeekly: true,
      wake: { mode: 'timeOfDay', time: '05:30', delayMinutes: 2, prompt: 'hello' },
      resumeRecovery: { delaySeconds: 30 }, agyModelFamily: 'gemini',
    })
  })

  it('drops malformed, foreign, unsafe and empty entries', () => {
    expect(parseProfileGuardrails('nope')).toEqual({})
    expect(parseProfileGuardrails([{ agent: 'claude' }])).toEqual({})
    const parsed = parseProfileGuardrails({
      'claude:a': { agent: 'gpt', limits: { session: 50 } },
      'codex:b': { agent: 'claude', limits: { session: 50 } },
      'claude:c': { agent: 'claude', limits: {} },
      'claude:d': { agent: 'claude', wake: { mode: 'afterReset', time: '06:00', delayMinutes: 2, prompt: 'hi & $(rm -rf ~)' } },
      'claude:e': { agent: 'claude', profileDir: '  ', autoResume: false },
    })
    expect(Object.keys(parsed)).toEqual(['claude:e'])
    expect(parsed['claude:e']).toEqual({ agent: 'claude', profileDir: null, updatedAt: 0, autoResume: false })
  })
})

describe('per-profile guardrail persistence', () => {
  it('reads a settings file from before per-profile guardrails without losing anything', () => {
    const old = JSON.parse(JSON.stringify({ ...DEFAULT_QUOTA_CONFIG, profiles: undefined }))
    old.agents.claude.limits.session = 77
    const parsed = parseQuotaConfig(old)
    expect(parsed.profiles).toEqual({})
    expect(parsed.agents.claude.limits.session).toBe(77)
    expect(parsed).toEqual({ ...DEFAULT_QUOTA_CONFIG, agents: { ...DEFAULT_QUOTA_CONFIG.agents, claude: old.agents.claude } })
  })

  it('saves a pane change once the edits settle, and reads it back for that profile only', () => {
    seed()
    const saveConfig = vi.fn()
    registerQuotaCommands({ saveConfig })
    setProfileOverride(terminal(), { limits: { session: 88 } }, NOW)
    setProfileOverride(terminal(), { limits: { session: 85 } }, NOW)
    // In the store (every pane re-renders) at once; on disk only after the drag settles.
    expect(sharedOverride()).toEqual({ limits: { session: 85 } })
    expect(saveConfig).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(saveConfig).toHaveBeenCalledTimes(1)

    const restored = roundTrip(saveConfig.mock.calls[0][0])
    expect(restored.profiles[WORK_KEY]).toEqual({ agent: 'claude', profileDir: 'C:\\p\\work', updatedAt: NOW, limits: { session: 85 } })
    expect(configFor(restored, terminal()).limits).toEqual({ session: 85, weekly: 95, monthly: 95 })
    expect(configFor(restored, HOME).limits).toEqual(DEFAULT_QUOTA_CONFIG.agents.claude.limits)
  })

  it('removes the entry once a pane is back on the global values', () => {
    seed()
    const saveConfig = vi.fn()
    registerQuotaCommands({ saveConfig })
    setProfileOverride(terminal(), { limits: { session: 85 } }, NOW)
    setProfileOverride(terminal(), { limits: { session: 90 } }, NOW)
    vi.advanceTimersByTime(250)
    expect(saveConfig.mock.calls[0][0].profiles).toEqual({})
    setProfileOverride(terminal(), null, NOW)
    vi.advanceTimersByTime(250)
    expect(saveConfig).toHaveBeenCalledTimes(1)
  })

  it('keeps an unsaved pane edit when another window\'s save is loaded meanwhile', () => {
    seed()
    const saveConfig = vi.fn()
    registerQuotaCommands({ saveConfig })
    setProfileOverride(terminal(), { limits: { weekly: 70 } }, NOW)
    loadQuotaConfig(parseQuotaConfig({ ...DEFAULT_QUOTA_CONFIG, pinned: false }))
    expect(getQuotaState().config.pinned).toBe(false)
    expect(sharedOverride()).toEqual({ limits: { weekly: 70 } })
    vi.advanceTimersByTime(250)
    expect(saveConfig.mock.calls[0][0]).toMatchObject({ pinned: false, profiles: { [WORK_KEY]: { limits: { weekly: 70 } } } })
    // Saved: a later load is taken as it is.
    loadQuotaConfig(DEFAULT_QUOTA_CONFIG)
    expect(sharedOverride()).toBeUndefined()
  })
})
