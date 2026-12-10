import { beforeEach, describe, expect, it, vi } from 'vitest'

const scanMock = vi.hoisted(() => vi.fn())
vi.mock('../../features/agent-quota/agentQuotaAPI', () => ({ scanAgentProfiles: () => scanMock() }))

import { claudeProfilesForMenu, currentClaudeProfiles, refreshClaudeProfiles, resetClaudeProfilesForTests } from '../useClaudeProfiles'

const WORK = [{ agent: 'claude', profileName: 'claude-work', profileDir: null, launcher: 'claude-work' }]
const commandsOf = (choices: { command: string }[]) => choices.map((c) => c.command)

beforeEach(() => {
  resetClaudeProfilesForTests()
  scanMock.mockReset()
})

describe('the Claude profile list menus open with', () => {
  it('is the default alone until a scan answers, then the scanned profiles', async () => {
    expect(commandsOf(currentClaudeProfiles())).toEqual(['claude'])
    scanMock.mockResolvedValue(WORK)
    await refreshClaudeProfiles()
    expect(commandsOf(currentClaudeProfiles())).toEqual(['claude', 'claude-work'])
  })

  it('keeps the last profiles when a scan fails', async () => {
    scanMock.mockResolvedValueOnce(WORK)
    await refreshClaudeProfiles()
    scanMock.mockRejectedValueOnce(new Error('scan failed'))
    await refreshClaudeProfiles()
    expect(commandsOf(currentClaudeProfiles())).toEqual(['claude', 'claude-work'])
  })

  it('waits for the first scan before a menu opens, so it does not show the default alone', async () => {
    let answer: (value: unknown) => void = () => {}
    scanMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const menu = claudeProfilesForMenu(5_000)
    answer(WORK)
    expect(commandsOf(await menu)).toEqual(['claude', 'claude-work'])
  })

  it('opens with the default after a short wait when the first scan hangs', async () => {
    scanMock.mockReturnValueOnce(new Promise(() => {}))
    expect(commandsOf(await claudeProfilesForMenu(10))).toEqual(['claude'])
  })

  it('opens at once with the last result once a scan answered, and rescans for next time', async () => {
    scanMock.mockResolvedValueOnce(WORK)
    await refreshClaudeProfiles()
    scanMock.mockReturnValueOnce(new Promise(() => {}))
    expect(commandsOf(await claudeProfilesForMenu(5_000))).toEqual(['claude', 'claude-work'])
    expect(scanMock).toHaveBeenCalledTimes(2)
  })

  it('shares a running scan between callers', async () => {
    scanMock.mockResolvedValue(WORK)
    await Promise.all([refreshClaudeProfiles(), refreshClaudeProfiles()])
    expect(scanMock).toHaveBeenCalledTimes(1)
  })
})
