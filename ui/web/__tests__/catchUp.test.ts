/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { connect, disconnect, reconnect, useAgents } from '../../ide/features/agents/store'
import { useProject } from '../../ide/platform/project'
import { catchUp, followDesktop, followProject, PROJECT_CHANGED } from '../webProject'
import { useWebState } from '../webState'
import { holdsUnsavedEdits, webConnection } from '../webMode'

const mocks = vi.hoisted(() => ({
  root: '/a' as string | null,
  subscribe: vi.fn(),
  rejoin: vi.fn(async () => {}),
  suspend: vi.fn(),
  notify: vi.fn(),
  byPath: new Map<string, unknown>(),
  listeners: new Map<string, () => void>(),
}))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  Channel: class {},
  invoke: vi.fn(async () => ({})),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: () => void) => {
    mocks.listeners.set(name, handler)
    return () => {}
  }),
  emit: vi.fn(async () => {}),
}))
vi.mock('../../ide/platform/ipc', async (original) => ({
  ...(await original<typeof import('../../ide/platform/ipc')>()),
  isTauri: () => true,
  call: async (value: unknown) => value,
  commands: {
    projectCurrent: vi.fn(async () => mocks.root && { root: mocks.root, settings: {}, trusted: true }),
    settingsGet: async () => ({}),
    agentSubscribe: mocks.subscribe,
    agentProviders: () => [],
    agentChanges: () => [],
  },
}))
vi.mock('../../ide/workbench/contributions', async (original) => ({
  ...(await original<typeof import('../../ide/workbench/contributions')>()),
  editorService: () => ({ closeInput: async () => true }),
}))
vi.mock('../../ide/editor/core/controller', () => ({
  editorController: () => ({ manager: mocks }),
}))
vi.mock('../../ide/features/plugins/store', () => ({ refreshPlugins: vi.fn(async () => {}) }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.root = '/a'
  mocks.byPath.clear()
  mocks.subscribe.mockResolvedValue([{ id: 't', title: 'chat', status: 'ready' }])
  useProject.setState({ project: { root: '/a' } as never, settings: {} as never })
  useWebState.setState({ generation: 0, following: false })
})

afterEach(() => disconnect())

describe('catching up after a reconnect', () => {
  it('subscribes to the chats again and drops the entries, to read them anew', async () => {
    await connect()
    useAgents.setState({ entries: new Map([['t', { entries: [] } as never]]) })
    const loaded: boolean[] = []
    const stop = useAgents.subscribe((state) => loaded.push(state.loaded))
    await reconnect()
    stop()
    expect(mocks.subscribe).toHaveBeenCalledTimes(2)
    expect(useAgents.getState().entries.size).toBe(0)
    expect(useAgents.getState().tasks.size).toBe(1)
    // Open conversations reload when `loaded` turns true again.
    expect(loaded[0]).toBe(false)
    expect(loaded.at(-1)).toBe(true)
  })

  it('reopens documents on the same project and rebuilds what streams', async () => {
    await catchUp()
    expect(mocks.rejoin).toHaveBeenCalled()
    expect(mocks.subscribe).toHaveBeenCalled()
    expect(useWebState.getState().generation).toBe(1)
  })

  it('follows a desktop that switched projects meanwhile', async () => {
    mocks.root = '/b'
    await catchUp()
    expect(useProject.getState().project?.root).toBe('/b')
    expect(mocks.rejoin).not.toHaveBeenCalled()
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('counts unsent and unsaved edits as a reason to keep the page after a sign-out', () => {
    const stop = followDesktop()
    const model = (idle: boolean, dirty: boolean) => ({ sync: { idle }, getMeta: () => ({ dirty }) })
    mocks.byPath.set('/a/one.txt', model(true, false))
    expect(holdsUnsavedEdits()).toBe(false)
    mocks.byPath.set('/a/one.txt', model(false, false))
    expect(holdsUnsavedEdits()).toBe(true)
    mocks.byPath.set('/a/one.txt', model(true, true))
    expect(holdsUnsavedEdits()).toBe(true)
    stop()
    expect(holdsUnsavedEdits()).toBe(false)
  })

  it('names the files whose offline edits went with the old project', async () => {
    mocks.byPath.set('/a/sent.txt', { path: '/a/sent.txt', sync: { idle: true } })
    mocks.byPath.set('/a/typed.txt', { path: '/a/typed.txt', sync: { idle: false } })
    mocks.root = '/b'
    await catchUp()
    expect(mocks.notify).toHaveBeenCalledTimes(1)
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'error', body: expect.stringContaining('/a/typed.txt') }),
    )
  })
})

describe('following the desktop', () => {
  it('lets go of the old project before showing the new one', async () => {
    mocks.root = '/b'
    const roots: (string | null)[] = []
    const stop = useProject.subscribe((state) => roots.push(state.project?.root ?? null))
    await followProject()
    stop()
    expect(roots).toEqual([null, '/b'])
    expect(useWebState.getState().following).toBe(false)
  })

  it('says so when the desktop has no project', async () => {
    mocks.root = null
    await followProject()
    expect(useProject.getState().project).toBeNull()
  })

  it('listens for project changes and holds edits while disconnected', async () => {
    const stop = followDesktop()
    mocks.root = '/c'
    mocks.listeners.get(PROJECT_CHANGED)?.()
    await vi.waitFor(() => expect(useProject.getState().project?.root).toBe('/c'))
    webConnection.setState({ state: 'open' })
    webConnection.setState({ state: 'closed' })
    expect(mocks.suspend).toHaveBeenCalledTimes(1)
    stop()
  })
})
