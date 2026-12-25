/**
 * @vitest-environment jsdom
 */
import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentTask } from '../../../ide/bindings'
import type { AgentQuotaAPI } from '../agentQuotaAPI'

import { useAgents } from '../../../ide/features/agents/store'
import { mockOmnitermAPI } from '../../../testUtils'
import { AgentQuotaRoot } from '../AgentQuotaRoot'
import { getQuotaState, resetQuotaStore } from '../quotaStore'

const settings = { themeId: 't', fontSize: 12, smartColors: false, checkUpdatesOnStartup: false, darkMode: true } as AppSettings

const api = {
  info: vi.fn(async () => true),
  detect: vi.fn(async () => []),
  listProfiles: vi.fn(async () => [{ agent: 'claude' as const, profileName: 'claude', profileDir: 'C:\\dummy\\.claude', launcher: null }]),
  suspend: vi.fn(async () => ({ frozen: [], newlyFrozen: 0, errors: [] })),
  resume: vi.fn(async () => 0),
  resumeAll: vi.fn(async () => 0),
  terminate: vi.fn(async () => 0),
  fetchUsage: vi.fn(async () => ({ windows: [], fetchedAt: 0 })),
  wake: vi.fn(async () => ({ ok: true })),
}

const chat = {
  id: 'k1', provider: 'claude', status: 'running', createdMs: 1_000, profileId: null, profileBindingKey: null,
} as unknown as AgentTask

const initial = useAgents.getState()
beforeEach(() => {
  resetQuotaStore()
  mockOmnitermAPI()
})
afterEach(() => {
  resetQuotaStore()
  useAgents.setState(initial, true)
})

describe('AgentQuotaRoot and chats', () => {
  it('tracks a chat as an agent session, with no terminal open', async () => {
    useAgents.setState({ tasks: new Map([[chat.id, chat]]) })
    const { unmount } = render(
      <AgentQuotaRoot api={api as unknown as AgentQuotaAPI} appSettings={settings} setAppSettings={vi.fn()}
        sessionIds={[]} busy={{}} openSettings={vi.fn()} />,
    )
    await waitFor(() => expect(getQuotaState().terminals['agent:k1']).toMatchObject({
      agent: 'claude', profileKey: 'claude:c:\\dummy\\.claude',
    }), { timeout: 8_000 })
    unmount()
  })
})
