/**
 * @vitest-environment jsdom
 */
import type { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Connection } from '../../components/MainLayout'
import type { TerminalClipboard } from '../../utils/terminalClipboard'
import { setCtrlCSettings } from '../ctrlCSettings'
import { createTerminalKeyHandler } from '../terminalKeyHandler'

const makeConnection = (type: Connection['type'] = 'LOCAL', shell: Connection['shell'] = 'powershell'): Connection => ({
  id: 'conn-1',
  name: 'Local PS',
  type,
  shell,
  host: 'localhost',
  port: '22',
  user: 'user',
})

const makeClipboard = (): TerminalClipboard => ({
  paste: vi.fn(async () => {}),
  pasteImage: vi.fn(async () => {}),
  pasteFiles: vi.fn(async () => {}),
  installDrop: vi.fn(),
  pasteScript: vi.fn(async () => {}),
  copySelection: vi.fn(async () => {}),
  dispose: vi.fn(),
})

describe('createTerminalKeyHandler', () => {
  beforeEach(() => {
    window.omnitermAPI = {
      ...window.omnitermAPI,
      app: { platform: 'win32' } as any,
    }
  })

  it('ignores non-keydown events', () => {
    const term = { input: vi.fn() } as unknown as Terminal
    const clipboard = makeClipboard()
    const handler = createTerminalKeyHandler({
      sessionId: 's1',
      term,
      clipboard,
      connection: makeConnection(),
      isMac: false,
      getAgentName: () => null,
      getShortcuts: () => undefined,
      getEnterModes: () => undefined,
    })

    const event = new KeyboardEvent('keyup', { key: 'a', code: 'KeyA' })
    expect(handler(event)).toBe(true)
  })

  it('handles Ctrl+V paste shortcut', () => {
    const term = { input: vi.fn() } as unknown as Terminal
    const clipboard = makeClipboard()
    const handler = createTerminalKeyHandler({
      sessionId: 's1',
      term,
      clipboard,
      connection: makeConnection(),
      isMac: false,
      getAgentName: () => null,
      getShortcuts: () => undefined,
      getEnterModes: () => undefined,
    })

    const event = new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', ctrlKey: true, cancelable: true })
    const result = handler(event)

    expect(result).toBe(false)
    expect(event.defaultPrevented).toBe(true)
    expect(clipboard.paste).toHaveBeenCalledOnce()
  })

  it('handles Alt+V paste image shortcut', () => {
    const term = { input: vi.fn() } as unknown as Terminal
    const clipboard = makeClipboard()
    const handler = createTerminalKeyHandler({
      sessionId: 's1',
      term,
      clipboard,
      connection: makeConnection(),
      isMac: false,
      getAgentName: () => 'Claude Code',
      getShortcuts: () => undefined,
      getEnterModes: () => undefined,
    })

    const event = new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', altKey: true, cancelable: true })
    const result = handler(event)

    expect(result).toBe(false)
    expect(event.defaultPrevented).toBe(true)
    expect(clipboard.pasteImage).toHaveBeenCalledOnce()
  })

  it('handles Shift+Enter when configured to emit ESC+CR sequence', () => {
    const term = { input: vi.fn() } as unknown as Terminal
    const clipboard = makeClipboard()
    const handler = createTerminalKeyHandler({
      sessionId: 's1',
      term,
      clipboard,
      connection: makeConnection(),
      isMac: false,
      getAgentName: () => null,
      getShortcuts: () => undefined,
      getEnterModes: () => ({ shiftEnter: 'esc-cr', ctrlEnter: 'lf' }),
    })

    const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', shiftKey: true, cancelable: true })
    const result = handler(event)

    expect(result).toBe(false)
    expect(event.defaultPrevented).toBe(true)
    expect(term.input).toHaveBeenCalledWith('\x1b\r')
  })

  it('bubbles app-level chrome shortcuts to window (e.g. F11 or Ctrl+Shift+N)', () => {
    const term = { input: vi.fn() } as unknown as Terminal
    const clipboard = makeClipboard()
    const handler = createTerminalKeyHandler({
      sessionId: 's1',
      term,
      clipboard,
      connection: makeConnection(),
      isMac: false,
      getAgentName: () => null,
      getShortcuts: () => ({ toggleAppFullscreen: 'F11' }),
      getEnterModes: () => undefined,
    })

    const event = new KeyboardEvent('keydown', { key: 'F11', code: 'F11' })
    const result = handler(event)

    expect(result).toBe(false) // returns false so xterm lets it bubble
  })

  it('lets Ctrl+Alt+N bubble to the window instead of sending it to the shell', () => {
    const term = { input: vi.fn() } as unknown as Terminal
    const handler = createTerminalKeyHandler({
      sessionId: 's1',
      term,
      clipboard: makeClipboard(),
      connection: makeConnection(),
      isMac: false,
      getAgentName: () => null,
      getShortcuts: () => undefined,
      getEnterModes: () => undefined,
    })

    expect(handler(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', ctrlKey: true, altKey: true }))).toBe(false)
    expect(handler(new KeyboardEvent('keydown', { key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true }))).toBe(false)
    // A bare Ctrl+N stays the shell's (next history entry).
    expect(handler(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', ctrlKey: true }))).toBe(true)
    expect(term.input).not.toHaveBeenCalled()
  })

  it('returns true for ordinary keystrokes for xterm to handle', () => {
    const term = { input: vi.fn() } as unknown as Terminal
    const clipboard = makeClipboard()
    const handler = createTerminalKeyHandler({
      sessionId: 's1',
      term,
      clipboard,
      connection: makeConnection(),
      isMac: false,
      getAgentName: () => null,
      getShortcuts: () => undefined,
      getEnterModes: () => undefined,
    })

    const event = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA' })
    expect(handler(event)).toBe(true)
  })

  describe('Ctrl+C', () => {
    beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(1000) })
    afterEach(() => { setCtrlCSettings(undefined); vi.restoreAllMocks() })

    const ctrlC = () => new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true, cancelable: true })
    const build = (sessionId: string, term: Partial<Terminal>, extra: Partial<Parameters<typeof createTerminalKeyHandler>[0]> = {}) => {
      const clipboard = makeClipboard()
      const handler = createTerminalKeyHandler({
        sessionId,
        term: term as Terminal,
        clipboard,
        connection: makeConnection(),
        isMac: false,
        getAgentName: () => null,
        getShortcuts: () => undefined,
        getEnterModes: () => undefined,
        ...extra,
      })
      return { handler, clipboard }
    }

    it('waits for consent and sends exactly one interrupt to the current process', async () => {
      const input = vi.fn()
      const confirmInterrupt = vi.fn(async () => false)
      const { handler } = build('cc-working', { input }, { shouldConfirmInterrupt: () => true, confirmInterrupt })
      expect(handler(ctrlC())).toBe(false)
      expect(handler(ctrlC())).toBe(false)
      expect(confirmInterrupt).toHaveBeenCalledTimes(1)
      await Promise.resolve()
      await Promise.resolve()
      expect(input).not.toHaveBeenCalled()
      confirmInterrupt.mockResolvedValueOnce(true)
      expect(handler(ctrlC())).toBe(false)
      expect(input).not.toHaveBeenCalled()
      await Promise.resolve()
      expect(input).toHaveBeenCalledExactlyOnceWith('\x03')
    })

    it('never interrupts a replacement session after consent', async () => {
      const input = vi.fn()
      const { handler } = build('cc-replaced', { input }, {
        shouldConfirmInterrupt: () => true, confirmInterrupt: async () => true, isCurrent: () => false,
      })
      expect(handler(ctrlC())).toBe(false)
      await Promise.resolve()
      expect(input).not.toHaveBeenCalled()
    })

    it('copies and clears the selection instead of interrupting when text is selected', () => {
      const clearSelection = vi.fn()
      const { handler, clipboard } = build('cc-sel', { hasSelection: () => true, clearSelection })
      expect(handler(ctrlC())).toBe(false)
      expect(clipboard.copySelection).toHaveBeenCalled()
      expect(clearSelection).toHaveBeenCalled()
    })

    it('lets a single press through to the PTY and does not close the session', () => {
      const listener = vi.fn()
      window.addEventListener('omniterm:close-tab', listener)
      const { handler } = build('cc-single', { hasSelection: () => false })
      expect(handler(ctrlC())).toBe(true)
      window.removeEventListener('omniterm:close-tab', listener)
      expect(listener).not.toHaveBeenCalled()
    })

    it('by default a quick second press only interrupts again and keeps the pane, without a close hint', () => {
      const listener = vi.fn()
      const onInterruptHint = vi.fn()
      window.addEventListener('omniterm:close-tab', listener)
      const { handler } = build('cc-default', { hasSelection: () => false }, { onInterruptHint })
      handler(ctrlC())
      expect(handler(ctrlC())).toBe(true)
      window.removeEventListener('omniterm:close-tab', listener)
      expect(listener).not.toHaveBeenCalled()
      expect(onInterruptHint).not.toHaveBeenCalled()
    })

    it('requires separate consent before a quick second press closes a live session', async () => {
      setCtrlCSettings({ doublePress: 'close' })
      const listener = vi.fn()
      const confirmClose = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
      window.addEventListener('omniterm:close-tab', listener)
      try {
        const { handler } = build('cc-double', { hasSelection: () => false }, { confirmClose })
        handler(ctrlC())
        expect(handler(ctrlC())).toBe(false)
        await Promise.resolve()
        await Promise.resolve()
        expect(listener).not.toHaveBeenCalled()
        handler(ctrlC())
        expect(handler(ctrlC())).toBe(false)
        expect(listener).not.toHaveBeenCalled()
        await Promise.resolve()
        expect(confirmClose).toHaveBeenCalledTimes(2)
        expect(listener).toHaveBeenCalledTimes(1)
        expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({ id: 'cc-double' })
      } finally {
        window.removeEventListener('omniterm:close-tab', listener)
      }
    })

    it('does not count a confirmed busy interrupt toward the idle close gesture', async () => {
      setCtrlCSettings({ doublePress: 'close' })
      let busy = true
      const input = vi.fn()
      const confirmClose = vi.fn(async () => false)
      const { handler } = build('cc-busy-to-idle', { input }, {
        shouldConfirmInterrupt: () => busy, confirmInterrupt: async () => true, confirmClose,
      })
      expect(handler(ctrlC())).toBe(false)
      await Promise.resolve()
      await Promise.resolve()
      expect(input).toHaveBeenCalledExactlyOnceWith('\x03')
      busy = false
      expect(handler(ctrlC())).toBe(true)
      expect(confirmClose).not.toHaveBeenCalled()
      expect(handler(ctrlC())).toBe(false)
      expect(confirmClose).toHaveBeenCalledTimes(1)
    })

    it('does not treat a held key (auto-repeat) as a second press', () => {
      const listener = vi.fn()
      window.addEventListener('omniterm:close-tab', listener)
      const { handler } = build('cc-repeat', { hasSelection: () => false })
      handler(ctrlC())
      const repeat = new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true, repeat: true, cancelable: true })
      expect(handler(repeat)).toBe(true)
      window.removeEventListener('omniterm:close-tab', listener)
      expect(listener).not.toHaveBeenCalled()
    })

    it('does not close an exited session on an auto-repeated Ctrl+C', () => {
      const listener = vi.fn()
      window.addEventListener('omniterm:close-tab', listener)
      const { handler } = build('cc-repeat-exited', { hasSelection: () => false }, { getExitedActions: () => ({ restart: vi.fn() }) })
      const repeat = new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true, repeat: true, cancelable: true })
      expect(handler(repeat)).toBe(true)
      window.removeEventListener('omniterm:close-tab', listener)
      expect(listener).not.toHaveBeenCalled()
    })

    it('hints that a second press closes only when a lone Ctrl+C was sent through', () => {
      const onInterruptHint = vi.fn()
      setCtrlCSettings({ doublePress: 'close' })
      const { handler } = build('cc-hint', { hasSelection: () => false }, { onInterruptHint })
      handler(ctrlC())
      expect(onInterruptHint).toHaveBeenCalledTimes(1)
      handler(ctrlC())
      expect(onInterruptHint).toHaveBeenCalledTimes(1)
    })

    it('does not hint when Ctrl+C only copies a selection', () => {
      const onInterruptHint = vi.fn()
      const { handler } = build('cc-hint-sel', { hasSelection: () => true, clearSelection: vi.fn() }, { onInterruptHint })
      handler(ctrlC())
      expect(onInterruptHint).not.toHaveBeenCalled()
    })

    it('restarts on Enter and closes on Ctrl+C once the process has exited', () => {
      const restart = vi.fn()
      const listener = vi.fn()
      window.addEventListener('omniterm:close-tab', listener)
      const { handler } = build('cc-exited', { hasSelection: () => false }, { getExitedActions: () => ({ restart }) })
      expect(handler(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', cancelable: true }))).toBe(false)
      expect(restart).toHaveBeenCalled()
      expect(handler(ctrlC())).toBe(false)
      window.removeEventListener('omniterm:close-tab', listener)
      expect(listener).toHaveBeenCalledTimes(1)
    })

    describe('with the Ctrl+C settings', () => {
      afterEach(() => setCtrlCSettings(undefined))

      it('sends the interrupt despite a selection when set to "always interrupt"', () => {
        setCtrlCSettings({ withSelection: 'interrupt' })
        const { handler, clipboard } = build('cc-set-sel', { hasSelection: () => true, clearSelection: vi.fn() })
        expect(handler(ctrlC())).toBe(true)
        expect(clipboard.copySelection).not.toHaveBeenCalled()
      })

      it('never closes on a double press when the double press does nothing', () => {
        setCtrlCSettings({ doublePress: 'none' })
        const listener = vi.fn()
        window.addEventListener('omniterm:close-tab', listener)
        const { handler } = build('cc-set-none', { hasSelection: () => false })
        handler(ctrlC())
        expect(handler(ctrlC())).toBe(true)
        window.removeEventListener('omniterm:close-tab', listener)
        expect(listener).not.toHaveBeenCalled()
      })

      it('does not hint when the hint is switched off', () => {
        setCtrlCSettings({ showHint: false })
        const onInterruptHint = vi.fn()
        const { handler } = build('cc-set-hint', { hasSelection: () => false }, { onInterruptHint })
        handler(ctrlC())
        expect(onInterruptHint).not.toHaveBeenCalled()
      })
    })
  })
})
