/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { showScreen, useWebState } from '../webState'
import { WebShell } from '../WebShell'

vi.mock('../../ide/workbench/EditorArea', () => ({ EditorArea: () => <div data-testid="editor" /> }))
vi.mock('../../ide/workbench/OverlayHost', () => ({ OverlayHost: () => null }))
vi.mock('../WebSessions', () => ({ WebSessions: () => <div data-testid="sessions" /> }))
vi.mock('../WebFiles', () => ({ WebFiles: () => <div data-testid="files" /> }))
vi.mock('../WebGit', () => ({ WebGit: () => <div data-testid="git" /> }))
vi.mock('../WebPlugins', () => ({ WebPlugins: () => <div data-testid="plugins" /> }))

const setWidth = (width: number) => {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
}

const rail = (name: string) => screen.getByRole('button', { name })
const panel = () => screen.queryByRole('complementary')
const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20))
})

beforeEach(() => {
  useWebState.setState({ screen: 'sessions', sidebarOpen: true, generation: 0, following: false })
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe.each([820, 1440])('the side panel at %ipx', (width) => {
  beforeEach(() => setWidth(width))

  it('is hidden and shown again by its button in the rail, which says so', async () => {
    render(<WebShell />)
    await settle()
    expect(rail('Sessions').getAttribute('aria-expanded')).toBe('true')
    expect(rail('Sessions').getAttribute('aria-controls')).toBe(panel()!.id)
    expect(rail('Files').getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(rail('Sessions'))
    expect(panel()).toBeNull()
    expect(rail('Sessions').getAttribute('aria-expanded')).toBe('false')
    expect(rail('Sessions').hasAttribute('aria-controls')).toBe(false)
    expect(rail('Sessions').hasAttribute('aria-current')).toBe(false)

    fireEvent.click(rail('Sessions'))
    await settle()
    expect(panel()).not.toBeNull()
    expect(rail('Sessions').getAttribute('aria-current')).toBe('page')

    // Another button swaps what it shows without hiding it.
    fireEvent.click(rail('Git'))
    await settle()
    expect(panel()).not.toBeNull()
    expect(rail('Git').getAttribute('aria-expanded')).toBe('true')
    expect(rail('Sessions').getAttribute('aria-expanded')).toBe('false')
  })

  it('stays hidden when the editor takes over, and opens when a screen of its own is asked for', async () => {
    render(<WebShell />)
    await settle()
    fireEvent.click(rail('Sessions'))
    act(() => showScreen('work'))
    expect(panel()).toBeNull()
    act(() => showScreen('files'))
    await settle()
    expect(panel()).not.toBeNull()
  })

  it('has a rail of icons, each named for a screen reader and by a tooltip', async () => {
    render(<WebShell />)
    await settle()
    const buttons = [...screen.getByRole('navigation', { name: 'Screens' }).querySelectorAll('button')]
    const names = ['Sessions', 'Files', 'Git', 'Plugins']
    expect(buttons.map((button) => button.textContent)).toEqual(names.map(() => ''))
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(names)
    expect(buttons.map((button) => button.dataset.tooltip)).toEqual(names)
    expect(buttons.every((button) => button.querySelector('svg, img'))).toBe(true)
    // Plugins covers the editor; it opens no side panel.
    expect(rail('Plugins').hasAttribute('aria-expanded')).toBe(false)
  })

  it('opens the tooltip for keyboard focus, not for the focus a tap leaves behind', async () => {
    render(<WebShell />)
    await settle()
    const button = rail('Files')
    const keyboard = vi.spyOn(button, 'matches').mockReturnValue(true)
    fireEvent.focus(button)
    expect(button.hasAttribute('data-tooltip-focus')).toBe(true)
    fireEvent.blur(button)
    keyboard.mockReturnValue(false)
    fireEvent.focus(button)
    expect(button.hasAttribute('data-tooltip-focus')).toBe(false)
    keyboard.mockRestore()
  })
})

describe('the choice to hide the side panel', () => {
  /** The store as a page loaded again would build it. */
  const reloaded = async () => {
    vi.resetModules()
    return (await import('../webState')).useWebState.getState().sidebarOpen
  }

  it('is remembered by this browser', async () => {
    setWidth(1440)
    expect(await reloaded()).toBe(true)
    render(<WebShell />)
    await settle()
    fireEvent.click(rail('Sessions'))
    expect(await reloaded()).toBe(false)
    fireEvent.click(rail('Sessions'))
    expect(await reloaded()).toBe(true)
  })

  it('is left open by a browser that keeps no storage', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    try {
      expect(await reloaded()).toBe(true)
      setWidth(1440)
      render(<WebShell />)
      await settle()
      fireEvent.click(rail('Sessions'))
      expect(panel()).toBeNull()
    } finally {
      read.mockRestore()
      write.mockRestore()
    }
  })
})

describe('the bar at the bottom of a phone', () => {
  it('keeps its labels and opens no panel beside the screen', async () => {
    setWidth(390)
    render(<WebShell />)
    await settle()
    const buttons = [...screen.getByRole('navigation', { name: 'Screens' }).querySelectorAll('button')]
    expect(buttons.map((button) => button.textContent)).toEqual(['Sessions', 'Work', 'Files', 'Git', 'Plugins'])
    expect(buttons.some((button) => button.hasAttribute('aria-expanded'))).toBe(false)
  })

  it('still shows a screen while the panel is hidden on a wider window', async () => {
    useWebState.setState({ sidebarOpen: false })
    setWidth(390)
    render(<WebShell />)
    await settle()
    expect(screen.getByTestId('sessions')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page')
  })
})
