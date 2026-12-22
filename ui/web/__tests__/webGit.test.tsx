/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useProject } from '../../ide/platform/project'
import { changesOf, resetWebGit, useWebGit } from '../gitStore'
import { WebGit } from '../WebGit'
import { useWebState } from '../webState'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), openInput: vi.fn(async () => {}), saveAll: vi.fn(async () => {}) }))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
}))
vi.mock('../../ide/workbench/contributions', async (original) => ({
  ...(await original<typeof import('../../ide/workbench/contributions')>()),
  editorService: () => ({ openInput: mocks.openInput }),
  maybeEditorService: () => ({ saveAll: mocks.saveAll }),
}))

const file = (relPath: string, staged: string | null, unstaged: string | null, root = '/work/app') => ({
  path: `${root}/${relPath}`, relPath, staged, unstaged, renamedFrom: null,
})
const repository = (root: string) => ({
  root, operation: null, head: 'trunk', headCommit: 'abc', linkedWorktree: false,
})
const COMMIT = {
  id: 'a'.repeat(40), shortId: 'aaaaaaaa', parents: ['b'.repeat(40)], author: 'Demo', timeMs: 0, summary: 'Older work',
}

let answers: Record<string, unknown>
const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20))
})
const committed = () => mocks.invoke.mock.calls.find(([command]) => command === 'vcs_commit')?.[1]

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true })
  answers = {
    vcs_roots: [repository('/work/app')],
    vcs_status: [
      file('src/a.ts', null, 'modified'), file('new.txt', null, 'untracked'), file('kept.ts', 'modified', null),
    ],
    vcs_log: [COMMIT],
    vcs_commit_files: [{ path: 'src/a.ts', kind: 'modified', oldPath: null }],
    vcs_commit: 'c',
  }
  mocks.invoke.mockReset().mockImplementation(async (command: string) => {
    const answer = answers[command]
    if (answer instanceof Error) throw answer
    return answer ?? null
  })
  resetWebGit()
  useProject.setState({ project: { root: '/work/app', name: 'app' } as never })
  useWebState.setState({ screen: 'git' })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('the Git screen', () => {
  it('commits what is ticked, leaves out what is cleared and never a new file unasked', async () => {
    render(<WebGit />)
    await settle()
    expect((screen.getByRole('checkbox', { name: 'new.txt' }) as HTMLInputElement).checked).toBe(false)
    fireEvent.click(screen.getByRole('checkbox', { name: 'kept.ts' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Second' } })
    fireEvent.click(screen.getByRole('button', { name: 'Commit (1)' }))
    await settle()
    expect(mocks.saveAll).toHaveBeenCalled()
    expect(committed()).toEqual({
      repo: '/work/app',
      message: 'Second',
      options: {
        amend: false, signOff: false, author: null, runHooks: true,
        stage: ['/work/app/src/a.ts'], exclude: ['/work/app/kept.ts'],
      },
    })
    expect(useWebGit.getState().message).toBe('')
  })

  it('keeps the message when Git refuses, and says why', async () => {
    answers.vcs_commit = new Error('a hook failed')
    render(<WebGit />)
    await settle()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Second' } })
    fireEvent.click(screen.getByRole('button', { name: 'Commit (2)' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toContain('a hook failed')
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Second')
  })

  it('opens a changed file and a file of a commit as a diff on the Work screen', async () => {
    render(<WebGit />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /a\.ts/ }))
    expect(mocks.openInput).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'diff', path: '/work/app/src/a.ts',
        data: expect.objectContaining({ mode: 'unified', left: { type: 'rev', rev: 'HEAD' }, right: { type: 'worktree' } }),
      }),
      { focus: true },
    )
    expect(useWebState.getState().screen).toBe('work')

    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    fireEvent.click(screen.getByRole('button', { name: /Older work/ }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /a\.ts/ }))
    expect(mocks.openInput).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ right: { type: 'rev', rev: COMMIT.id, label: 'aaaaaaaa' } }) }),
      { focus: true },
    )
  })

  it('forgets the message and the ticks when the desktop opens another project', async () => {
    useWebGit.setState({ message: 'For the old one', picks: new Map([['/work/app/new.txt', true]]) })
    useProject.setState({ project: { root: '/work/other', name: 'other' } as never })
    expect(useWebGit.getState()).toMatchObject({ message: '', picks: new Map() })
  })

  it('says when there is no repository', async () => {
    answers.vcs_roots = []
    render(<WebGit />)
    await settle()
    expect(screen.getByText('This project has no Git repository.')).toBeTruthy()
  })

  it('gives a file to the innermost repository only', () => {
    const roots = [repository('/work/app'), repository('/work/app/lib')]
    const status = [file('a', null, 'modified'), file('b', null, 'modified', '/work/app/lib'), file('c', null, 'ignored')]
    expect(changesOf(status as never, roots, '/work/app').map((f) => f.relPath)).toEqual(['a'])
    expect(changesOf(status as never, roots, '/work/app/lib').map((f) => f.relPath)).toEqual(['b'])
  })
})
