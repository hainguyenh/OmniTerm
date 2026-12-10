import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentQuotaAPI, SessionAgent } from './agentQuotaAPI'
import type { TerminalAgent } from './quotaStore'

import { getQuotaState, resetQuotaStore, updateQuota } from './quotaStore'
import { pausedClaudeAgents, UnguardedSync } from './unguardedSync'

const terminal = (sessionId: string, pid: number, extra: Partial<SessionAgent> = {}): TerminalAgent => ({
  sessionId, agent: 'claude', pid, startTime: 1_790_000_000 + pid, profileDir: 'C:\\p\\work', profileName: 'work',
  subAgentCount: 0, launcher: null, ...extra,
  instanceKey: `${sessionId}:${pid}`, profileKey: `claude:${extra.profileDir ?? 'C:\\p\\work'}`,
})

function seed(terminals: TerminalAgent[], paused: string[]) {
  updateQuota((state) => ({
    ...state,
    terminals: Object.fromEntries(terminals.map((t) => [t.sessionId, t])),
    overrides: Object.fromEntries(paused.map((key) => [key, { enabled: false }])),
  }))
}

function setup() {
  const setUnguarded = vi.fn(async (_dir: string | null, _list: { pid: number; startTime: number }[]) => {})
  const api = { setUnguarded } as unknown as AgentQuotaAPI
  const sync = new UnguardedSync()
  const pending: Promise<void>[] = []
  const run = async () => {
    sync.sync(api, getQuotaState(), (work) => void pending.push(work))
    await Promise.all(pending.splice(0))
  }
  return { setUnguarded, run }
}

beforeEach(() => resetQuotaStore())

describe('paused agents reach the sub-agent guard', () => {
  it('lists the paused Claude agents of each profile, leaving others and launcher profiles out', () => {
    seed([
      terminal('a', 10),
      terminal('b', 11),
      terminal('c', 12, { profileDir: null }),
      terminal('d', 13, { agent: 'codex' }),
      terminal('e', 14, { profileDir: null, launcher: 'claude-work' }),
    ], ['a:10', 'c:12', 'd:13', 'e:14'])
    expect(pausedClaudeAgents(getQuotaState())).toEqual(new Map([
      ['C:\\p\\work', [{ pid: 10, startTime: 1_790_000_010 }]],
      ['', [{ pid: 12, startTime: 1_790_000_012 }]],
    ]))
  })

  it('writes a profile only when its list changes, and clears it once its agent resumes', async () => {
    const { setUnguarded, run } = setup()
    seed([terminal('a', 10)], [])
    await run()
    expect(setUnguarded).not.toHaveBeenCalled()

    seed([terminal('a', 10)], ['a:10'])
    await run()
    await run()
    expect(setUnguarded).toHaveBeenCalledTimes(1)
    expect(setUnguarded).toHaveBeenLastCalledWith('C:\\p\\work', [{ pid: 10, startTime: 1_790_000_010 }])

    seed([terminal('a', 10)], [])
    await run()
    expect(setUnguarded).toHaveBeenLastCalledWith('C:\\p\\work', [])
    await run()
    expect(setUnguarded).toHaveBeenCalledTimes(2)
  })

  it('clears a profile whose paused agent exited, and names the default profile as null', async () => {
    const { setUnguarded, run } = setup()
    seed([terminal('c', 12, { profileDir: null })], ['c:12'])
    await run()
    expect(setUnguarded).toHaveBeenLastCalledWith(null, [{ pid: 12, startTime: 1_790_000_012 }])
    seed([], [])
    await run()
    expect(setUnguarded).toHaveBeenLastCalledWith(null, [])
  })

  it('tries again on the next tick when a write fails', async () => {
    const { setUnguarded, run } = setup()
    setUnguarded.mockRejectedValueOnce(new Error('disk full'))
    seed([terminal('a', 10)], ['a:10'])
    await run().catch(() => {})
    await run()
    expect(setUnguarded).toHaveBeenCalledTimes(2)
  })
})
