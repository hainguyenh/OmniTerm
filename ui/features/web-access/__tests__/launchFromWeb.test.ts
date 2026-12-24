/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionsPanelProps } from '../../../components/SessionsPanel'
import type { Workspace } from '../../../domain'
import { useProject } from '../../../ide/platform/project'
import { useWorkspaceStore } from '../../../platform/workspaceStore'
import { resetClaudeProfilesForTests } from '../../../utils/useClaudeProfiles'
import { useShellPanels } from '../../../workbench/shellPanelsStore'
import { launchFromWeb, listenForWebLaunches } from '../launchFromWeb'

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  listen: vi.fn(),
  unlisten: vi.fn(),
  windowLabel: 'main',
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: mocks.windowLabel }) }))
vi.mock('../../../ide/workbench/contributions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ide/workbench/contributions')>()),
  notifications: () => ({ notify: mocks.notify }),
}))
vi.mock('../../agent-quota/agentQuotaAPI', () => ({
  scanAgentProfiles: () => Promise.resolve([{ agent: 'claude', launcher: 'claude-demo', profileName: 'demo' }]),
}))

const folder = (id: string, path: string) => ({ id, name: id, path })
const workspace: Workspace = { id: 'w1', name: 'w1', folders: [folder('f1', 'D:\\work\\api')], order: 0, pins: [] }
const onStart = vi.fn()

beforeEach(() => {
  mocks.windowLabel = 'main'
  mocks.listen.mockReset().mockResolvedValue(mocks.unlisten)
  mocks.notify.mockClear()
  mocks.unlisten.mockClear()
  onStart.mockClear()
  resetClaudeProfilesForTests()
  useShellPanels.setState({ sessions: { onStart } as unknown as SessionsPanelProps })
  useWorkspaceStore.setState({ workspaces: [workspace], loaded: true, selection: 'w1' })
})
afterEach(() => {
  useShellPanels.setState({ sessions: null })
  useWorkspaceStore.setState({ workspaces: [], loaded: false, selection: null })
  useProject.setState({ project: null })
})

const project = { label: 'api', cwd: 'D:\\work\\api', workspaceId: 'w1' }

describe('launchFromWeb', () => {
  it.each([
    [null, null],
    ['terminal', null],
    ['codex', 'codex'],
    ['claude', 'claude'],
    ['claude-demo', 'claude-demo'],
  ])('opens profile %s in an open folder through the launcher', async (profileId, command) => {
    await expect(launchFromWeb({ folder: 'd:/work/api/', profileId })).resolves.toBe(true)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining(project), command, { background: true })
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('accepts a root of the project open in the desktop window', async () => {
    useProject.setState({ project: { root: 'D:/other/site' } as never })
    await expect(launchFromWeb({ folder: 'D:/other/site', profileId: null })).resolves.toBe(true)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'D:/other/site' }), null, { background: true })
  })

  it.each([
    ['a folder outside the workspaces', { folder: 'D:/work', profileId: null }],
    ['a folder below an open one', { folder: 'D:/work/api/src', profileId: null }],
    ['a path that climbs out', { folder: 'D:/work/api/../secret', profileId: null }],
    ['a command as the profile', { folder: 'D:/work/api', profileId: 'calc.exe' }],
    ['a missing folder', { profileId: null }],
    ['a folder that is not text', { folder: 5, profileId: null }],
    ['a profile that is not text', { folder: 'D:/work/api', profileId: 5 }],
    ['no payload', null],
  ])('refuses %s', async (_name, payload) => {
    await expect(launchFromWeb(payload)).resolves.toBe(false)
    expect(onStart).not.toHaveBeenCalled()
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ level: 'warning' }))
  })

  it('refuses a disabled folder', async () => {
    const disabled = { ...workspace, folders: [{ ...folder('f1', 'D:/work/api'), disabled: true }] }
    useWorkspaceStore.setState({ workspaces: [disabled] })
    await expect(launchFromWeb({ folder: 'D:/work/api', profileId: null })).resolves.toBe(false)
  })

  it('refuses while the window has no launcher yet', async () => {
    useShellPanels.setState({ sessions: null })
    await expect(launchFromWeb({ folder: 'D:/work/api', profileId: null })).resolves.toBe(false)
    expect(mocks.notify).toHaveBeenCalled()
  })

  it('reads the workspaces first when they are not loaded yet', async () => {
    const refresh = vi.fn(async () => useWorkspaceStore.setState({ workspaces: [workspace], loaded: true }))
    const original = useWorkspaceStore.getState().refresh
    useWorkspaceStore.setState({ workspaces: [], loaded: false, refresh })
    await expect(launchFromWeb({ folder: 'D:/work/api', profileId: null })).resolves.toBe(true)
    expect(refresh).toHaveBeenCalled()
    useWorkspaceStore.setState({ refresh: original })
  })
})

describe('listenForWebLaunches', () => {
  it('launches what the event asks for and stops listening', async () => {
    const stop = listenForWebLaunches()
    expect(mocks.listen).toHaveBeenCalledWith('omniterm://web-launch-terminal', expect.any(Function))
    mocks.listen.mock.calls[0][1]({ payload: { folder: 'D:/work/api', profileId: 'codex' } })
    await vi.waitFor(() => expect(onStart).toHaveBeenCalledWith(expect.objectContaining(project), 'codex', { background: true }))
    stop()
    await vi.waitFor(() => expect(mocks.unlisten).toHaveBeenCalled())
  })

  it('does not listen outside the main window', () => {
    mocks.windowLabel = 'term-1'
    listenForWebLaunches()()
    expect(mocks.listen).not.toHaveBeenCalled()
  })
})
