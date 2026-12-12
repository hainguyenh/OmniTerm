/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LaunchProfiles, RunConfig } from '../../ide/platform/ipc'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

const executed = vi.hoisted(() => [] as string[])
vi.mock('../../ide/platform/actions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  executeAction: vi.fn(async (id: string) => {
    executed.push(id)
  }),
}))

const run = vi.hoisted(() => ({ adopted: [] as string[] }))
vi.mock('../../ide/features/run/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../ide/features/run/store')>()
  return {
    ...actual,
    loadConfigs: vi.fn(async () => {}),
    adoptTemporary: vi.fn((config: RunConfig) => {
      run.adopted.push(config.id)
      return config
    }),
  }
})

const { useRun } = await import('../../ide/features/run/store')
const { useShellPanels } = await import('../shellPanelsStore')
const { useWorkspaceStore } = await import('../../platform/workspaceStore')
const { LaunchProfilePicker } = await import('../run/LaunchProfilePicker')
const { findLaunchProfile, launchProfileOptions } = await import('../run/launchProfiles')

function config(id: string, name: string, compound: string[] = []): RunConfig {
  return {
    id,
    name,
    kind: compound.length ? 'compound' : 'node',
    command: 'node',
    args: [],
    cwd: null,
    env: {},
    detected: false,
    isTest: false,
    debugAdapter: null,
    allowParallel: false,
    compound,
  } as unknown as RunConfig
}

const API: LaunchProfiles = {
  root: 'D:/work/api',
  name: 'api',
  configs: [config('user:server@1', 'Server'), config('user:all@1', 'All', ['user:server@1'])],
}
const WEB: LaunchProfiles = { root: 'D:/work/web', name: 'web', configs: [config('user:dev@2', 'Next dev')] }

function answer(groups: LaunchProfiles[]): void {
  invoke.mockImplementation(async (command: string) => {
    if (command === 'run_launch_profiles') return groups
    return null
  })
}

async function renderPicker(): Promise<void> {
  await act(async () => {
    render(<LaunchProfilePicker />)
  })
}

beforeEach(() => {
  executed.length = 0
  run.adopted.length = 0
  invoke.mockReset()
  useRun.setState({ loaded: true })
})

afterEach(() => {
  useShellPanels.setState({ sessions: null } as never)
  useWorkspaceStore.setState({ selection: null })
})

describe('launchProfileOptions', () => {
  it('lists a heading per project, then its profiles, searchable by project name', () => {
    const options = launchProfileOptions([API, WEB])
    expect(options.map((o) => [o.label, !!o.section])).toEqual([
      ['api', true],
      ['Server', false],
      ['All', false],
      ['web', true],
      ['Next dev', false],
    ])
    expect(options[4]?.keywords).toBe('web')
  })

  it('finds a compound with the members of its own folder', () => {
    expect(findLaunchProfile([API, WEB], 'user:all@1')).toEqual({ config: API.configs[1], members: [API.configs[0]] })
    expect(findLaunchProfile([API, WEB], 'nope')).toBeNull()
  })
})

describe('LaunchProfilePicker', () => {
  it('is not shown when no project has launch profiles', async () => {
    answer([])
    await renderPicker()
    expect(screen.queryByLabelText('Run a VS Code launch profile')).toBeNull()
  })

  it('appears once launch profiles were added and the window gets focus again', async () => {
    answer([])
    await renderPicker()
    expect(screen.queryByLabelText('Run a VS Code launch profile')).toBeNull()
    answer([WEB])
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(screen.getByLabelText('Run a VS Code launch profile')).toBeTruthy()
  })

  it("asks for the selected workspace's folders", async () => {
    useWorkspaceStore.setState({ selection: 'w1' })
    useShellPanels.setState({
      sessions: { workspaces: [{ id: 'w1', folders: [{ path: 'D:/work/api' }, { path: 'D:/work/web', disabled: true }] }] },
    } as never)
    answer([API])
    await renderPicker()
    expect(invoke).toHaveBeenCalledWith('run_launch_profiles', { roots: ['D:/work/api'] })
  })

  it('runs the chosen profile, its compound members first', async () => {
    answer([API, WEB])
    await renderPicker()
    fireEvent.click(screen.getByLabelText('Run a VS Code launch profile'))
    // Search narrows the list to the compound; Enter chooses it.
    const search = screen.getByRole('textbox')
    fireEvent.change(search, { target: { value: 'All' } })
    await act(async () => {
      fireEvent.keyDown(search, { key: 'Enter' })
    })
    expect(run.adopted).toEqual(['user:server@1', 'user:all@1'])
    expect(executed).toEqual(['run.run'])
  })
})
