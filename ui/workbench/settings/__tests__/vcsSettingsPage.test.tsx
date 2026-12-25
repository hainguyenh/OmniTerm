/** @vitest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { activateSettingsPages as githubSettings } from '../../../ide/features/github/settingsPages'
import { SettingsDialog } from '../../../ide/features/settings/dialog/SettingsDialog'
import { buildPageTree, filterPageTree, flatten } from '../../../ide/features/settings/model/pages'
import { selectPage, useSettingsDialog } from '../../../ide/features/settings/model/staging'
import { pageLabels, registerBuiltinPages } from '../../../ide/features/settings/pages/registry'
import { settingsSearchEntries } from '../../../ide/features/settings/searchIndex'
import { activateSettingsPages as vcsSettings } from '../../../ide/features/vcs'
import { useLogOptions } from '../../../ide/features/vcs/logOptions'
import { useProject } from '../../../ide/platform/project'
import { useSettingsPages } from '../../../ide/workbench/contributions'
import { registerOmniTermSettingsPages } from '../registerOmniTermSettingsPages'

const SLOW = { timeout: 10_000 }
const PARTS = ['Git', 'Git Utilities', 'Log', 'Shelf', 'Issue Navigation', 'GitHub']
const save = vi.fn(() => Promise.resolve())
const disposers: Array<() => void> = []

beforeAll(async () => {
  // The section views load lazily; a first import on a busy machine outlasts `findBy`.
  await Promise.all([
    import('../OmniTermPages'),
    import('../../../ide/features/vcs/LogSettingsPage'),
    import('../../../ide/features/github/diff/GithubSettingsPage'),
  ])
  // jsdom has neither; the split between the list and the page measures itself.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView ??= () => {}
  vi.stubGlobal('omnitermAPI', {
    agentQuota: { info: () => Promise.resolve(false) },
    alwaysAwake: { info: () => Promise.resolve(false) },
    settings: { get: () => Promise.resolve({ gitUtilEnabled: true }), save, onChanged: () => () => {} },
  })
  ;(window as unknown as { omnitermAPI: unknown }).omnitermAPI = (globalThis as unknown as { omnitermAPI: unknown }).omnitermAPI
  disposers.push(registerBuiltinPages(), vcsSettings(), githubSettings(), registerOmniTermSettingsPages())
}, 60_000)
afterAll(() => {
  disposers.splice(0).reverse().forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

beforeEach(() => {
  useProject.setState({ project: { root: 'C:/dummy', isGit: true } as never })
  useSettingsDialog.setState({ open: true, pagesLoading: false, query: '', pageId: 'vcs.git', focus: null, staged: {}, scopes: {} })
})
afterEach(() => {
  act(() => useSettingsDialog.setState({ open: false, query: '', staged: {}, scopes: {} }))
  useProject.setState({ project: null })
  vi.restoreAllMocks()
})

const part = (title: string) => screen.getByRole('region', { name: title })
const open = async () => {
  render(<SettingsDialog />)
  await screen.findByRole('checkbox', { name: 'Enable Git utilities' }, SLOW)
  // The part's heading titles the Git Utilities body; it has no second title of its own.
  expect(screen.getAllByText('Git Utilities', { selector: '[data-section] *' })).toHaveLength(1)
  await screen.findByRole('checkbox', { name: 'Show tag names' }, SLOW)
  await screen.findByRole('checkbox', { name: 'Automatically mark opened files as viewed' }, SLOW)
}

describe('Version Control › Git', () => {
  it('replaces the six pages with one', () => {
    const vcs = flatten(buildPageTree(useSettingsPages.getState().pages.values())).find((n) => n.key === 'vcs')!
    expect(vcs.children.map((c) => c.key)).toEqual(['vcs.commit', 'vcs.confirmation', 'vcs.mappings', 'vcs.git'])
  })

  it('shows each former page as a titled part, in order', async () => {
    await open()
    const titles = [...document.querySelectorAll('[data-section] h3')].map((h) => h.textContent)
    expect(titles).toEqual(PARTS)
    expect(within(part('Git')).getByRole('checkbox', { name: 'Show inline blame for the current line' })).toBeTruthy()
    expect(within(part('Shelf')).getByRole('checkbox', { name: 'Remove successfully applied files from the shelf' })).toBeTruthy()
    expect(within(part('Issue Navigation')).getByRole('button', { name: 'Add JIRA Pattern' })).toBeTruthy()
  })

  it('indents the options of every part alike', async () => {
    await open()
    for (const title of PARTS) {
      const boxes = within(part(title)).queryAllByRole('checkbox')
      // Issue Navigation is a table of patterns, with no checkbox of its own.
      expect(boxes.length > 0, title).toBe(title !== 'Issue Navigation')
      for (const box of boxes) expect(box.closest('[class*="sectionBody"]'), title).toBeTruthy()
    }
  })

  it('offers Global / This project only on the parts that had it, each on its own', async () => {
    await open()
    for (const title of PARTS) {
      const scoped = ['Git', 'Shelf', 'Issue Navigation'].includes(title)
      expect(!!within(part(title)).queryByRole('radio', { name: 'This project' }), title).toBe(scoped)
    }
    // Nothing above the parts switches them all at once.
    expect(screen.getAllByRole('radio', { name: 'This project' })).toHaveLength(3)

    fireEvent.click(within(part('Shelf')).getByRole('radio', { name: 'This project' }))
    fireEvent.click(within(part('Shelf')).getByRole('checkbox', { name: 'Remove successfully applied files from the shelf' }))
    fireEvent.click(within(part('Git')).getByRole('checkbox', { name: 'Show inline blame for the current line' }))

    expect(useSettingsDialog.getState().staged).toMatchObject({
      'project|vcs.shelf.removeApplied': { page: 'vcs.git', scope: 'project' },
      'global|vcs.git.inlineBlame': { page: 'vcs.git', scope: 'global' },
    })
    expect(within(part('Git')).getByRole('radio', { name: 'Global' }).getAttribute('aria-checked')).toBe('true')
  })

  it('marks the one page and resets every part of it', async () => {
    await open()
    fireEvent.click(within(part('Shelf')).getByRole('checkbox', { name: 'Remove successfully applied files from the shelf' }))
    fireEvent.click(within(part('Git')).getByRole('checkbox', { name: 'Show inline blame for the current line' }))
    fireEvent.click(within(part('Issue Navigation')).getByRole('button', { name: 'Add JIRA Pattern' }))
    expect(Object.keys(useSettingsDialog.getState().staged)).toHaveLength(3)
    const row = document.querySelector('[role="treeitem"][data-key="vcs.git"]')!
    expect(row.className).toContain('dirty')
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(useSettingsDialog.getState().staged).toEqual({})
    expect(row.className).not.toContain('dirty')
  })

  it('keeps the immediate parts immediate', async () => {
    await open()
    const before = useLogOptions.getState().tagNames
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show tag names' }))
    expect(useLogOptions.getState().tagNames).toBe(!before)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Enable Git utilities' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ gitUtilEnabled: false }))
    expect(useSettingsDialog.getState().staged).toEqual({})
  })

  it.each([
    ['vcs.omnitermGit', 'Git Utilities'],
    ['vcs.log', 'Log'],
    ['vcs.shelf', 'Shelf'],
    ['vcs.issueNavigation', 'Issue Navigation'],
    ['vcs.github', 'GitHub'],
  ])('a link to %s lands on the Git page at %s', async (id, title) => {
    const scrolled: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this)
    })
    useSettingsDialog.setState({ pageId: 'appearance' })
    act(() => selectPage(id))
    expect(useSettingsDialog.getState().pageId).toBe('vcs.git')
    await open()
    expect(scrolled).toContain(part(title))
  })

  it('is found by the old names and option labels', () => {
    const tree = buildPageTree(useSettingsPages.getState().pages.values())
    const queries = [
      ...PARTS,
      'Show the first reference', 'columns', 'commit time', 'Remove successfully applied', 'unshelve',
      'jira', 'Issue Link', 'pull request', 'viewed', 'Enable Git utilities', 'branch indicator',
      'Protected branches', 'Path to Git executable', 'Passwords',
    ]
    for (const query of queries) {
      const found = flatten(filterPageTree(tree, query, pageLabels)).map((n) => n.key)
      expect(found, query).toContain('vcs.git')
    }
  })

  it.each([
    ['Show tag names', 'Log', 'Show tag names'],
    ['GitHub Commit Checks', 'Log', 'GitHub Commit Checks'],
    ['automatically mark', 'GitHub', 'Automatically mark opened files as viewed'],
    ['Remove successfully applied', 'Shelf', 'Remove successfully applied files from the shelf'],
    ['Enable Git utilities', 'Git Utilities', 'Enable Git utilities'],
    ['inline blame', 'Git', 'Show inline blame for the current line'],
    ['Shelf', 'Shelf', null],
    ['Add JIRA', 'Issue Navigation', null],
    ['GitHub', 'GitHub', null],
  ])('a dialog search for %s lands on and marks the %s part', async (query, title, option) => {
    const scrolled: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this)
    })
    useSettingsDialog.setState({ pageId: 'appearance' })
    render(<SettingsDialog />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search settings' }), { target: { value: query } })
    expect(useSettingsDialog.getState().pageId).toBe('vcs.git')
    await screen.findByRole('checkbox', { name: 'Show tag names' }, SLOW)
    await screen.findByRole('checkbox', { name: 'Automatically mark opened files as viewed' }, SLOW)
    await screen.findByRole('checkbox', { name: 'Enable Git utilities' }, SLOW)
    expect(scrolled.filter((el) => el.hasAttribute('data-section')).at(-1)).toBe(part(title))
    expect(part(title).querySelector('[data-search-target]')).toBeTruthy()
    expect(document.querySelectorAll('[data-search-target]')).toHaveLength(1)
    if (option) {
      const row = within(part(title)).getByRole('checkbox', { name: option }).closest('[data-search-match]')
      expect(row?.querySelector('mark')).toBeTruthy()
    }
  })

  it('moves to the matching part while already on the Git page', async () => {
    const scrolled: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this)
    })
    await open()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search settings' }), { target: { value: 'tag names' } })
    expect(scrolled.at(-1)).toBe(part('Log'))
  })

  it('keeps the option labels out of the part entries of Search Everywhere', async () => {
    const entries = await settingsSearchEntries()
    const keywords = (title: string) => entries.find((e) => e.title === title)?.keywords
    expect(keywords('Shelf')).toEqual(['shelve', 'unshelve'])
    expect(keywords('Issue Navigation')).toEqual(['issue', 'tracker', 'jira', 'youtrack', 'link'])
    expect(keywords('Log')).toEqual(['git log', 'references', 'tags', 'columns', 'commit time'])
  })

  it('gives Search Everywhere the old names and options, pointing at their part', async () => {
    const entries = await settingsSearchEntries()
    const target = (title: string) => entries.find((e) => e.title === title)?.pageId
    expect(target('Git Utilities')).toBe('vcs.omnitermGit')
    expect(target('Log')).toBe('vcs.log')
    expect(target('Shelf')).toBe('vcs.shelf')
    expect(target('Issue Navigation')).toBe('vcs.issueNavigation')
    expect(target('GitHub')).toBe('vcs.github')
    expect(target('Show tag names')).toBe('vcs.log')
    expect(target('Remove successfully applied files from the shelf')).toBe('vcs.shelf')
    expect(target('Enable Git utilities')).toBe('vcs.omnitermGit')
    expect(target('Show inline blame for the current line')).toBe('vcs.git')
    const keys = entries.filter((e) => e.pageId.startsWith('vcs')).map((e) => `${e.pageId}:${e.title}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})
