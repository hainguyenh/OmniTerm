/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerAction } from '../../ide/platform/actions'
import { installKeyboardDispatcher, useKeymap } from '../../ide/platform/keymap'
import { claimsNewPaneShortcut, installNewPaneKeyClaim } from '../layout/newPaneKeyClaim'

const newBranch = vi.fn()
const disposers: Array<() => void> = []

function focusable(className: string, tag: 'textarea' | 'button' = 'textarea'): HTMLElement {
  const host = document.createElement('div')
  host.className = className
  const input = document.createElement(tag)
  host.appendChild(input)
  document.body.appendChild(host)
  return input
}

function press(target: Element, init: KeyboardEventInit = { ctrlKey: true, altKey: true }): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

beforeEach(() => {
  newBranch.mockClear()
  // IntelliJ keymap: Ctrl+Alt+N is New Branch whenever a repository is open, terminal focus or not.
  useKeymap.setState({ overrides: { 'vcs.newBranch': ['Ctrl+Alt+N'] } })
  disposers.push(
    registerAction({ id: 'vcs.newBranch', title: 'New Branch…', category: 'Git', run: newBranch }),
    installKeyboardDispatcher(window),
  )
})

afterEach(() => {
  disposers.splice(0).reverse().forEach((dispose) => dispose())
  useKeymap.setState({ overrides: {} })
  document.body.innerHTML = ''
})

describe('Ctrl+Alt+N in a terminal pane', () => {
  it('is taken by the IDE keymap when nothing claims it (the bug)', async () => {
    press(focusable('xterm'))
    await Promise.resolve()
    expect(newBranch).toHaveBeenCalledTimes(1)
  })

  it('is left to the window handler, so it opens a pane instead of running New Branch', async () => {
    disposers.push(installNewPaneKeyClaim())
    const event = press(focusable('xterm'))
    await Promise.resolve()
    expect(newBranch).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('also covers a focused pane header', async () => {
    disposers.push(installNewPaneKeyClaim())
    const header = document.createElement('div')
    header.setAttribute('data-pane-header', '')
    const button = document.createElement('button')
    header.appendChild(button)
    document.body.appendChild(header)
    press(button)
    await Promise.resolve()
    expect(newBranch).not.toHaveBeenCalled()
  })

  it('stays the code editor\'s (New Branch / Inline) outside a pane', async () => {
    disposers.push(installNewPaneKeyClaim())
    press(focusable('cm-editor'))
    await Promise.resolve()
    expect(newBranch).toHaveBeenCalledTimes(1)
  })
})

describe('claimsNewPaneShortcut', () => {
  it('claims Ctrl+Alt+N and Ctrl+Shift+N inside a pane only, and only for the letter n', () => {
    const terminal = focusable('xterm')
    const editor = focusable('cm-editor')
    const claim = (target: Element | null, init: KeyboardEventInit) =>
      claimsNewPaneShortcut({ target, key: 'n', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...init })
    expect(claim(terminal, { ctrlKey: true, altKey: true })).toBe(true)
    expect(claim(terminal, { ctrlKey: true, shiftKey: true })).toBe(true)
    expect(claim(terminal, { ctrlKey: true })).toBe(false)
    expect(claim(terminal, { ctrlKey: true, altKey: true, key: 'ń' })).toBe(false)
    expect(claim(terminal, { ctrlKey: true, altKey: true, shiftKey: true })).toBe(false)
    expect(claim(editor, { ctrlKey: true, altKey: true })).toBe(false)
    expect(claim(null, { ctrlKey: true, altKey: true })).toBe(false)
  })
})
