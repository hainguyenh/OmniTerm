// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ state: vi.fn(), home: vi.fn(), notify: vi.fn(), start: vi.fn() }))
vi.mock('../../../ide/features/agents/store', () => ({ HOME: 'home', openHome: api.home, useAgents: { getState: api.state } }))
vi.mock('../../../ide/platform/project', () => ({
  useProject: { getState: () => ({ project: { workspace: { projects: ['D:/other', 'D:/My Project'] } } }) },
}))
vi.mock('../../../ide/workbench/contributions', () => ({ notifications: () => ({ notify: api.notify }) }))

import { launchAgent } from '../agentLauncher'
import { setAgentViewMode } from '../chatViewMode'

const project = { key: 'p', label: 'My Project', cwd: 'd:\\My Project\\', workspaceId: 'ws' }

beforeEach(() => {
  vi.clearAllMocks()
  api.state.mockReturnValue({ composers: new Map(), draft: {} })
  setAgentViewMode('new-session', 'terminal')
})

describe('independent agent launches', () => {
  it.each(['agy', 'codex', 'claude', 'opencode'])('opens %s chat in the selected folder without shell input', command => {
    launchAgent(project, command, api.start, 'chat')
    expect(api.home).toHaveBeenCalledWith(undefined, { provider: command, projectRoot: 'D:/My Project' })
    expect(api.start).not.toHaveBeenCalled()
  })

  it('allows explicit CLI, profile and shell launches with a chat default', () => {
    setAgentViewMode('new-session', 'chat')
    launchAgent(project, 'agy', api.start)
    launchAgent(project, 'codex', api.start, 'terminal')
    launchAgent(project, 'claude-work', api.start)
    launchAgent(project, null, api.start)
    expect(api.home).toHaveBeenCalledTimes(1)
    expect(api.start.mock.calls).toEqual([[project, 'codex'], [project, 'claude-work'], [project, null]])
  })

  it('does not reassign unsent attachments to a new agent', () => {
    api.state.mockReturnValue({
      composers: new Map([['home', { text: '', files: [{ path: '/private' }], images: [] }]]),
      draft: { provider: 'claude', projectRoot: 'D:/My Project' },
    })
    launchAgent(project, 'codex', api.start, 'chat')
    expect(api.home).not.toHaveBeenCalled()
    expect(api.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Unsent chat draft' }))
  })

  it.each([project.cwd, 'D:/My Project'])('preserves a pending worktree draft when reopening %s', projectRoot => {
    api.state.mockReturnValue({
      composers: new Map([['home', { text: 'Pending', files: [], images: [] }]]),
      draft: { provider: 'codex', projectRoot, config: { model: 'custom' }, isolation: 'worktree', base: 'feature' },
    })
    launchAgent(project, 'codex', api.start, 'chat')
    expect(api.home).toHaveBeenCalledWith(undefined, { provider: 'codex', projectRoot, preserveDraft: true })
    expect(api.notify).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('does not reassign an unsent image to another project', () => {
    api.state.mockReturnValue({
      composers: new Map([['home', { text: '', files: [], images: [{ name: 'private.png' }] }]]),
      draft: { provider: 'codex', projectRoot: 'D:/other' },
    })
    launchAgent(project, 'codex', api.start, 'chat')
    expect(api.home).not.toHaveBeenCalled()
    expect(api.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Unsent chat draft' }))
  })

  it('never redirects to the wrong workspace', () => {
    launchAgent({ ...project, cwd: 'D:/Gone' }, 'claude', api.start, 'chat')
    expect(api.notify).toHaveBeenCalledOnce()
    expect(api.home).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
  })
})

describe('wrapper profile identity', () => {
  const work = { profileId: 'claude-work', profileBindingKey: 'key-work' }

  it('opens the named profile without sending a shell launcher', () => {
    launchAgent(project, 'claude', api.start, 'chat', work)
    expect(api.home).toHaveBeenCalledWith(undefined, { provider: 'claude', projectRoot: 'D:/My Project', ...work })
    expect(api.start).not.toHaveBeenCalled()
  })

  it.each([undefined, 'claude-other'])('refuses to redirect an unsent attachment to profile %s', profileId => {
    api.state.mockReturnValue({
      composers: new Map([['home', { text: '', files: [{ path: '/private' }], images: [] }]]),
      draft: { provider: 'claude', projectRoot: project.cwd, ...work },
    })
    launchAgent(project, 'claude', api.start, 'chat', profileId ? { profileId, profileBindingKey: 'other-proof' } : undefined)
    expect(api.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Unsent chat draft' }))
    expect(api.home).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('preserves the pending draft for the same profile', () => {
    api.state.mockReturnValue({
      composers: new Map([['home', { text: 'Keep this', files: [], images: [] }]]),
      draft: { provider: 'claude', projectRoot: project.cwd, ...work },
    })
    launchAgent(project, 'claude', api.start, 'chat', work)
    expect(api.home).toHaveBeenCalledExactlyOnceWith(undefined, {
      provider: 'claude', projectRoot: project.cwd, ...work, preserveDraft: true,
    })
  })
})

it('does not redirect unsent drafts when the alias was rebound', () => {
  api.state.mockReturnValue({
    composers: new Map([['home', { text: 'Private draft', files: [], images: [] }]]),
    draft: { provider: 'claude', projectRoot: project.cwd, profileId: 'claude-work', profileBindingKey: 'old-binding' },
  })
  launchAgent(project, 'claude', api.start, 'chat', { profileId: 'claude-work', profileBindingKey: 'new-binding' })
  expect(api.home).not.toHaveBeenCalled()
  expect(api.start).not.toHaveBeenCalled()
  expect(api.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Unsent chat draft' }))
})
