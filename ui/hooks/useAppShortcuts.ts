import { useEffect } from 'react'

import { stepFontZoomAt } from '../ide/editor/core/view/EditorZoom'
import { toggleThemeMode } from '../platform/theme/unifiedTheme'
import { openSettingsWindow } from '../workbench/settings/openSettingsWindow'
import { matchShortcut } from '../utils/keyboard'
import { isNewPaneShortcut, resolveShortcuts, survivesTerminalFocus } from '../utils/shortcuts'

const LAYOUT_KEYS = ['layout1', 'layout2', 'layout3', 'layout4', 'layout5', 'layout6', 'layout7', 'layout8'] as const

export interface UseAppShortcutsInput {
  appSettings: AppSettings
  setAppSettings: (s: AppSettings) => void
  /** Shift the focused terminal's font size (or the app-wide default with none focused). */
  changeFontSize: (delta: number) => void
  /** Clear the focused terminal's font-size override, falling back to its connection/app default. */
  resetFontSize: () => void
  /** Persist the app-wide zoom factor after a change, so it survives restart. */
  persistZoom: (factor: number) => void
  /** Toggle whole-app fullscreen (native OS window plus chrome hidden). */
  onToggleFullscreen: () => void
  /** True in a popped-out terminal window, which has no layout to switch. */
  isDetached: boolean
}

/**
 * The app's global keyboard + Ctrl-wheel shortcuts: zoom, layout switching, and the various
 * `omniterm:*` command events. Extracted out of App.tsx, which has near no headroom under its
 * line-limit baseline.
 *
 * Zoom is scoped by where the input landed: over a terminal, Ctrl+=/-/wheel change that terminal's
 * font size (xterm already owns that in TerminalView.tsx); everywhere else they zoom the app chrome.
 * The wheel goes by the pointer: inside an editor pane or the terminal dock it steps that region's
 * font instead (stepFontZoomAt), and a wheel a surface already claimed (preventDefault) is left
 * alone. The keyboard path has no such gate, hence the explicit `inTerminal` branch below.
 */
export function useAppShortcuts({
  appSettings, setAppSettings, changeFontSize, resetFontSize, persistZoom,
  onToggleFullscreen, isDetached,
}: UseAppShortcutsInput) {
  useEffect(() => {
    const MIN_ZOOM = 0.5
    const MAX_ZOOM = 2.0
    const ZOOM_STEP = 0.1

    const getZoom = (): number => window.omnitermAPI?.app?.getZoomFactor?.() ?? 1.0
    const setZoom = (factor: number) => {
      const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, factor))
      window.omnitermAPI?.app?.setZoomFactor?.(clamped)
      persistZoom(clamped)
    }

    const s = resolveShortcuts(appSettings.shortcuts)

    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement
      const inTerminal = active instanceof Element && !!active.closest('.xterm')
      const inPane = inTerminal || (active instanceof Element && !!active.closest('[data-pane-header]'))
      const isInput = (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && !inTerminal
      // The code editor claims a key by handling it (Ctrl+/ toggles a comment, Ctrl+D adds a cursor),
      // which it marks with preventDefault. Those stay the editor's; every key it leaves alone still
      // reaches the app shortcuts below, as in VS Code.
      if (active instanceof Element && active.closest('.cm-editor') && e.defaultPrevented) return

      // A focused terminal wins the shell/agent's own control keys (Ctrl+W, Ctrl+B, Ctrl+N, Ctrl+P,
      // Ctrl+/, Ctrl+,, …) back from the app chrome — only the zoom trio and any Ctrl+Shift/Alt combo
      // (which never collides with a bare-Ctrl shell default) still fire while a pane has focus.
      const matches = (key: keyof ShortcutBindings): boolean =>
        matchShortcut(e, s[key]) && (!inTerminal || survivesTerminalFocus(key, s[key]))

      if (matches('toggleThemeMode')) {
        e.preventDefault()
        void toggleThemeMode()
        return
      }

      if (matches('zoomIn')) {
        e.preventDefault()
        if (inTerminal) changeFontSize(1)
        else setZoom(getZoom() + ZOOM_STEP)
        return
      }

      if (matches('zoomOut')) {
        e.preventDefault()
        if (inTerminal) changeFontSize(-1)
        else setZoom(getZoom() - ZOOM_STEP)
        return
      }

      if (matches('zoomReset')) {
        e.preventDefault()
        setZoom(1.0)
        resetFontSize()
        return
      }

      // Whole-app fullscreen. Before the `isInput` gate: F-keys are never text entry, so a focused
      // field must not swallow the toggle. Detached windows own their whole surface already, and
      // the bare-Fn binding survives terminal focus via utils/shortcuts.ts.
      if (!isDetached && matches('toggleAppFullscreen')) {
        e.preventDefault()
        onToggleFullscreen()
        return
      }

      if (isInput) return

      if (matches('openSettings')) {
        e.preventDefault()
        openSettingsWindow()
        return
      }

      // Routed through the `omniterm:change-layout` event (MainLayout's `changeLayoutMode`) rather
      // than a direct `setLayoutMode`, so a hotkey gets the same focused-pane rescue, pane auto-fill,
      // and persisted mode that the layout picker's buttons already do. A detached window has no
      // layout to switch — the event would be silently meaningless there.
      if (!isDetached) {
        for (const key of LAYOUT_KEYS) {
          if (matches(key)) {
            e.preventDefault()
            window.dispatchEvent(new CustomEvent('omniterm:change-layout', { detail: { mode: Number(key.slice(6)) } }))
            return
          }
        }
      }

      if (matches('toggleSidebar')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:toggle-sidebar'))
        return
      }

      // This pane action has fixed shortcuts by design (Ctrl+Shift+N and Ctrl+Alt+N). They must keep
      // working even if the user customizes the unrelated New Folder binding in Settings. Outside a
      // pane Ctrl+Alt+N stays the code editor's (Inline / New Branch in the IntelliJ keymap).
      if (inPane && isNewPaneShortcut(e)) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:new-pane-current-directory'))
        return
      }

      if (matches('newSession')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:new-session'))
        return
      }

      if (matches('closeTab')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:close-tab'))
        return
      }

      if (matches('newFolder')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:new-folder'))
        return
      }

      if (matches('commandPalette')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:command-palette'))
        return
      }

      // Agent Quota quick settings; the plugin's root listens and ignores it when absent.
      if (matches('agentQuota')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:agent-quota'))
        return
      }

      if (matches('newTempNote')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('omniterm:new-temp-note'))
        return
      }
    }

    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented) return
      e.preventDefault()
      const delta = Math.sign(-e.deltaY)
      if (delta !== 0 && e.target instanceof Element && stepFontZoomAt(e.target, delta)) return
      if (e.deltaY < 0) setZoom(getZoom() + ZOOM_STEP)
      else if (e.deltaY > 0) setZoom(getZoom() - ZOOM_STEP)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('wheel', handleWheel)
    }
  }, [appSettings, setAppSettings, changeFontSize, resetFontSize, persistZoom, onToggleFullscreen, isDetached])
}
