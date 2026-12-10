/**
 * @vitest-environment jsdom
 */
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mockOmnitermAPI } from '../../testUtils'
import { useAppShortcuts } from '../useAppShortcuts'

vi.mock('../../platform/theme/unifiedTheme', () => ({ toggleThemeMode: vi.fn() }))
vi.mock('../../workbench/settings/openSettingsWindow', () => ({ openSettingsWindow: vi.fn() }))

const appSettings: AppSettings = {
  themeId: 't', fontSize: 14, smartColors: true, checkUpdatesOnStartup: true, darkMode: true,
}

const EVENT = 'omniterm:new-pane-current-directory'
const onPane = vi.fn()
let host: HTMLElement
let unmount: () => void

/** Focuses a button inside `.xterm`, a pane header, or plain chrome. */
function focusIn(where: 'xterm' | 'pane-header' | 'chrome'): void {
  host = document.createElement('div')
  if (where === 'xterm') host.className = 'xterm'
  if (where === 'pane-header') host.setAttribute('data-pane-header', '')
  const button = document.createElement('button')
  host.appendChild(button)
  document.body.appendChild(host)
  button.focus()
  const view = renderHook(() => useAppShortcuts({
    appSettings, setAppSettings: vi.fn(), changeFontSize: vi.fn(), resetFontSize: vi.fn(),
    persistZoom: vi.fn(), isDetached: false, onToggleFullscreen: vi.fn(),
  }))
  unmount = view.unmount
}

const press = (key: string, extra: Partial<KeyboardEventInit>): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true, ...extra })
  window.dispatchEvent(event)
  return event
}

describe('new terminal in the next pane shortcuts', () => {
  beforeEach(() => {
    mockOmnitermAPI()
    onPane.mockClear()
    window.addEventListener(EVENT, onPane)
  })
  afterEach(() => {
    window.removeEventListener(EVENT, onPane)
    unmount()
    host.remove()
  })

  it('opens a pane on Ctrl+Alt+N in a terminal', () => {
    focusIn('xterm')
    const event = press('n', { altKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(onPane).toHaveBeenCalledOnce()
    press('N', { altKey: true })
    expect(onPane).toHaveBeenCalledTimes(2)
  })

  it('opens a pane on Ctrl+Alt+N from a pane header', () => {
    focusIn('pane-header')
    press('n', { altKey: true })
    expect(onPane).toHaveBeenCalledOnce()
  })

  it('keeps Ctrl+Shift+N working in a pane', () => {
    focusIn('xterm')
    press('N', { shiftKey: true })
    expect(onPane).toHaveBeenCalledOnce()
  })

  it('leaves Ctrl+Alt+N to the code editor outside a pane', () => {
    focusIn('chrome')
    const event = press('n', { altKey: true })
    expect(onPane).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('ignores other Ctrl+Alt keys (AltGr types a character), Ctrl+Alt+Shift+N and Meta', () => {
    focusIn('xterm')
    press('ń', { altKey: true })
    press('m', { altKey: true })
    press('n', { altKey: true, shiftKey: true })
    press('n', { altKey: true, metaKey: true })
    expect(onPane).not.toHaveBeenCalled()
  })
})
