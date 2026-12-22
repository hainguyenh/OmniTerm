/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FileEntry } from '../../ide/platform/ipc'
import { useProject } from '../../ide/platform/project'
import { useProjectTree } from '../../ide/features/project-tree/store'
import { WebFiles } from '../WebFiles'
import { useSearchField } from '../webSearch'
import { useWebState } from '../webState'

const mocks = vi.hoisted(() => ({
  screensAtRowClick: [] as string[],
  invoke: vi.fn(),
  openFile: vi.fn(async () => {}),
}))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
  Channel: class {
    onmessage = () => {}
  },
}))
vi.mock('../../ide/workbench/contributions', async (original) => ({
  ...(await original<typeof import('../../ide/workbench/contributions')>()),
  maybeEditorService: () => ({ openFile: mocks.openFile }),
}))

vi.mock('../../ide/features/project-tree/ProjectView', async () => {
  const state = await import('../webState')
  const record = () => mocks.screensAtRowClick.push(state.useWebState.getState().screen)
  return {
    ProjectView: () => (
      <div role="tree">
        <div role="treeitem" aria-selected="false">
          <button type="button" onClick={record}>README.md</button>
        </div>
        <div role="treeitem" aria-selected="false" aria-expanded="false">
          <button type="button" onClick={record}>src</button>
        </div>
      </div>
    ),
  }
})

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true })
  mocks.screensAtRowClick.length = 0
  mocks.openFile.mockClear()
  mocks.invoke.mockReset().mockResolvedValue(null)
  useWebState.setState({ screen: 'files' })
  useSearchField.setState({ query: '', mode: 'files' })
  useProject.setState({ project: { root: '/work/app', name: 'app' } as never })
})

afterEach(cleanup)

describe('opening a file on a phone', () => {
  it('lets the row open the file before the screen changes', () => {
    render(<WebFiles />)
    fireEvent.click(screen.getByText('README.md'))
    // A browser re-renders between the capture and bubble listeners, which would unmount the row
    // before it handled its own click.
    expect(mocks.screensAtRowClick).toEqual(['files'])
    expect(useWebState.getState().screen).toBe('work')
  })

  it('stays on the files screen for a folder', () => {
    render(<WebFiles />)
    fireEvent.click(screen.getByText('src'))
    expect(useWebState.getState().screen).toBe('files')
  })
})

describe('finding', () => {
  const search = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: text } })

  it('finds a file by its name and opens it on the Work screen', async () => {
    mocks.invoke.mockImplementation(async (command: string) =>
      command === 'find_files' ? [{ path: '/work/app/src/main.ts', relPath: 'src/main.ts', score: 1, indices: [] }] : null)
    render(<WebFiles />)
    search('main')
    expect(screen.queryByRole('tree')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /main\.ts/ }))
    expect(mocks.openFile).toHaveBeenCalledWith('/work/app/src/main.ts', expect.objectContaining({ selection: undefined }))
    expect(useWebState.getState().screen).toBe('work')
    cleanup()
    render(<WebFiles />)
    // Back on the screen, the results are there for the next one.
    expect(await screen.findByRole('button', { name: /main\.ts/ })).toBeTruthy()
  })

  it('finds text and opens the file at the match', async () => {
    mocks.invoke.mockImplementation(async (command: string, args: { onEvent: { onmessage: (e: unknown) => void } }) => {
      if (command !== 'search_start') return null
      const matches = [{ line: 4, text: 'const needle = 1', ranges: [[6, 12]], textOffset: 10 }]
      args.onEvent.onmessage({ type: 'file', file: { path: '/work/app/a.ts', relPath: 'a.ts', matches } })
      args.onEvent.onmessage({ type: 'done', summary: {} })
      return null
    })
    render(<WebFiles />)
    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    search('needle')
    const row = await screen.findByRole('button', { name: /a\.ts:5/ })
    expect(row.querySelector('mark')?.textContent).toBe('needle')
    fireEvent.click(row)
    expect(mocks.openFile).toHaveBeenCalledWith(
      '/work/app/a.ts', expect.objectContaining({ selection: expect.objectContaining({ line: 4, col: 16 }) }),
    )
  })

  it('says when nothing was found', async () => {
    mocks.invoke.mockImplementation(async (command: string) => (command === 'find_files' ? [] : null))
    render(<WebFiles />)
    search('nothing')
    expect(await screen.findByText('No results')).toBeTruthy()
  })
})

describe('folding the tree', () => {
  it('expands every project of a workspace and collapses them again', async () => {
    const dir = (path: string): FileEntry => ({
      name: path.split('/').at(-1) ?? '', path, kind: 'dir', size: 0, mtimeMs: null, ignored: false, excluded: false, hidden: false,
    })
    const members = ['/work/one', '/work/two']
    const listings = new Map<string, FileEntry[]>(members.flatMap((path): [string, FileEntry[]][] => [
      [path, [dir(`${path}/src`), dir(`${path}/docs`)]],
      [`${path}/src`, []],
      [`${path}/docs`, []],
    ]))
    useProjectTree.setState({ root: '/work', members, listings, expanded: new Set() })
    render(<WebFiles />)
    fireEvent.click(screen.getByRole('button', { name: 'Expand All' }))
    await vi.waitFor(() =>
      expect([...useProjectTree.getState().expanded]).toEqual(
        expect.arrayContaining(['/work/one', '/work/one/src', '/work/two', '/work/two/src']),
      ))
    fireEvent.click(screen.getByRole('button', { name: 'Collapse All' }))
    expect(useProjectTree.getState().expanded.has('/work/one')).toBe(false)
  })
})
