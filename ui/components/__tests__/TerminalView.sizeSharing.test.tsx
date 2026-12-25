/**
 * @vitest-environment jsdom
 */
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Connection } from '../../domain'
import { keySequence, pressTerminalKey, stickyCtrl } from '../../terminal/terminalHandles'
import { mockOmnitermAPI } from '../../testUtils'
import { holdSessionFocus, resetQuietSessions } from '../../workbench/sessions/quietSessions'
import TerminalView from '../TerminalView'

const xterm = vi.hoisted(() => {
  const terminals: FakeTerminal[] = []
  const csi: { final: string }[] = []
  class FakeTerminal {
    options: Record<string, unknown> = {}
    cols = 80
    rows = 24
    modes = { applicationCursorKeysMode: false }
    unicode = { activeVersion: '6' }
    buffer = { active: { viewportY: 0, baseY: 0, cursorY: 0, getLine: () => undefined } }
    textarea = document.createElement('textarea')
    dataHandler: ((data: string) => void) | null = null
    parser = {
      registerCsiHandler: vi.fn((id: { final: string }) => {
        csi.push(id)
        return { dispose: vi.fn() }
      }),
      registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })),
    }
    constructor() {
      terminals.push(this)
    }
    loadAddon = vi.fn()
    open = (element: HTMLElement) => {
      element.appendChild(this.textarea)
    }
    focus = vi.fn(() => this.textarea.focus())
    resize = vi.fn((cols: number, rows: number) => {
      this.cols = cols
      this.rows = rows
    })
    write = vi.fn()
    refresh = vi.fn()
    dispose = vi.fn()
    scrollToBottom = vi.fn()
    onData = vi.fn((handler: (data: string) => void) => {
      this.dataHandler = handler
    })
    input = vi.fn((data: string) => this.dataHandler?.(data))
    onSelectionChange = vi.fn(() => ({ dispose: vi.fn() }))
    getSelection = () => ''
    hasSelection = () => false
    attachCustomKeyEventHandler = vi.fn()
  }
  // What the pane would be if it fitted itself.
  const fit = { cols: 80, rows: 24 }
  class FakeFitAddon {
    fit = () => {
      const term = terminals[terminals.length - 1]
      term.cols = fit.cols
      term.rows = fit.rows
    }
  }
  return { FakeTerminal, FakeFitAddon, terminals, fit, csi }
})

const events = vi.hoisted(() => ({ size: null as null | ((event: { payload: unknown }) => void) }))

vi.mock('@xterm/xterm', () => ({ Terminal: xterm.FakeTerminal }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: xterm.FakeFitAddon }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    if (name === 'omniterm://session-size') events.size = handler
    return () => {}
  }),
  emit: vi.fn(async () => {}),
}))

const connection: Connection = {
  id: 'local', name: 'Shell', type: 'LOCAL', host: '', port: '', user: '', shell: 'bash',
}

const sizes: { cols: number; rows: number }[] = []
const typed: string[] = []
let observed: (() => void) | null = null

class Observer {
  constructor(callback: () => void) {
    observed = callback
  }
  observe() {}
  disconnect() {}
}

const frames = () => act(async () => {
  await vi.advanceTimersByTimeAsync(200)
})

const announce = async (id: string, cols: number, rows: number) => {
  events.size?.({ payload: { id, cols, rows } })
  await frames()
}

/** The window changed size: the pane observes it and fits after the drag settles. */
const resizeWindow = async (cols: number, rows: number) => {
  xterm.fit.cols = cols
  xterm.fit.rows = rows
  observed?.()
  await frames()
}

const mount = async (id: string, props: Partial<React.ComponentProps<typeof TerminalView>> = {}) => {
  const view = render(<TerminalView id={id} connection={connection} {...props} />)
  await frames()
  return { view, term: xterm.terminals[xterm.terminals.length - 1] }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', Observer)
  Object.assign(window, { __TAURI_INTERNALS__: {} })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  xterm.fit.cols = 80
  xterm.fit.rows = 24
  sizes.length = 0
  typed.length = 0
  mockOmnitermAPI({
    connect: {
      localResize: (_id: string, size: { cols: number; rows: number }) => sizes.push(size),
      localInput: (_id: string, data: string) => typed.push(data),
    },
  })
})

afterEach(() => {
  document.head.querySelector('meta[name="omniterm-web"]')?.remove()
  stickyCtrl.setState({ armed: false })
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

const asBrowser = () => {
  const meta = document.createElement('meta')
  meta.name = 'omniterm-web'
  document.head.appendChild(meta)
}

describe('a desktop with no other viewer', () => {
  it('sizes its session on every fit, also from a hidden pane, and leaves typing alone', async () => {
    const { term } = await mount('desk-1', { active: false })
    await resizeWindow(100, 30)
    await resizeWindow(120, 40)
    expect(sizes.slice(-2)).toEqual([{ cols: 100, rows: 30 }, { cols: 120, rows: 40 }])
    expect(term.resize).not.toHaveBeenCalled()
    expect(xterm.csi).toHaveLength(0)
    term.dataHandler?.('ls')
    await frames()
    expect(typed).toContain('ls')
  })

  it('ignores a size it already has, as a window hearing its own resize late', async () => {
    const { view, term } = await mount('desk-3')
    term.cols = 100
    term.rows = 30
    await announce('desk-3', 100, 30)
    expect(term.resize).not.toHaveBeenCalled()
    expect(view.container.querySelector('[data-size-follow]')).toBeNull()
  })

  it('does not mistake the echo of its own size for another viewer', async () => {
    const { term } = await mount('desk-2')
    await resizeWindow(100, 30)
    await resizeWindow(120, 40)
    await announce('desk-2', 100, 30)
    expect(term.resize).not.toHaveBeenCalled()
    await resizeWindow(90, 20)
    expect(sizes.at(-1)).toEqual({ cols: 90, rows: 20 })
  })
})

describe('size sharing', () => {
  it('shows another viewer\'s grid and keeps quiet until the user is back', async () => {
    const { view, term } = await mount('shared')
    const before = sizes.length
    await announce('shared', 45, 30)
    expect(term.resize).toHaveBeenCalledWith(45, 30)
    expect(view.container.querySelector('[data-size-follow]')).not.toBeNull()

    await resizeWindow(100, 30)
    expect(sizes).toHaveLength(before)
    expect(term.cols).toBe(45)

    await act(async () => {
      term.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    })
    await frames()
    expect(sizes.at(-1)).toEqual({ cols: 100, rows: 30 })
    expect(view.container.querySelector('[data-size-follow]')).toBeNull()
  })

  it('takes the size back on focus and on a click, not on a lone modifier', async () => {
    const { term } = await mount('focus')
    await announce('focus', 45, 30)
    term.textarea.blur()
    await act(async () => {
      term.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true }))
    })
    await frames()
    const before = sizes.length
    await act(async () => term.textarea.focus())
    await frames()
    expect(sizes.length).toBeGreaterThan(before)

    await announce('focus', 46, 30)
    const again = sizes.length
    await act(async () => term.textarea.click())
    await frames()
    expect(sizes.length).toBeGreaterThan(again)
  })

  it('ignores the sizes of other sessions', async () => {
    const { term } = await mount('mine')
    await announce('other', 45, 30)
    expect(term.resize).not.toHaveBeenCalled()
  })
})

describe('in a browser', () => {
  beforeEach(asBrowser)

  it('does not size the session from a hidden pane', async () => {
    await mount('web-hidden', { active: false, mode: 'attach' })
    await resizeWindow(40, 20)
    expect(sizes).toEqual([])
  })

  it('leaves the program\'s questions to the desktop', async () => {
    await mount('web-query')
    expect(xterm.csi.map((handler) => handler.final)).toContain('n')
    expect(xterm.csi.map((handler) => handler.final)).toContain('c')
  })

  it('presses bar keys as typed input, following the cursor key mode', async () => {
    const { term } = await mount('web-keys')
    await announce('web-keys', 200, 50)
    pressTerminalKey('web-keys', 'up')
    term.modes.applicationCursorKeysMode = true
    pressTerminalKey('web-keys', 'left')
    for (const key of ['escape', 'tab', 'enter', 'interrupt'] as const) pressTerminalKey('web-keys', key)
    await frames()
    expect(typed.join('')).toBe('\x1b[A\x1bOD\x1b\t\r\x03')
    // Pressing a key is being there: the size is this viewer's again.
    expect(sizes.at(-1)).toEqual({ cols: 80, rows: 24 })
  })

  it('holds Ctrl for one key', async () => {
    const { term } = await mount('web-ctrl')
    stickyCtrl.setState({ armed: true })
    term.dataHandler?.('r')
    term.dataHandler?.('r')
    stickyCtrl.setState({ armed: true })
    pressTerminalKey('web-ctrl', 'right')
    await frames()
    expect(typed.join('')).toBe('\x12r\x1b[1;5C')
  })
})

describe('keySequence', () => {
  it('sends arrows as the terminal asked for them', () => {
    expect(keySequence('down', false)).toBe('\x1b[B')
    expect(keySequence('down', true)).toBe('\x1bOB')
  })
})

describe('a terminal a browser started', () => {
  afterEach(resetQuietSessions)

  it('is shown without taking the keyboard from what the user types in', async () => {
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    holdSessionFocus('quiet')
    const { term } = await mount('quiet', { mode: 'attach', active: true })
    expect(term.focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
    field.remove()
  })
})
