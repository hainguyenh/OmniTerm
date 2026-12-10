import type { Terminal } from '@xterm/xterm'

/** Same 8-48 range as the app's font controls (App.tsx, TitleControls, useMainLayoutBase). */
const MIN_FONT_SIZE = 8
const MAX_FONT_SIZE = 48
/** Wheel distance (in pixels) that makes one step: a mouse notch reports 100. */
const PIXELS_PER_STEP = 100
/** Pixels a `deltaMode` of lines or pages stands for, so every device is measured the same way. */
const LINE_PIXELS = 40
const PAGE_PIXELS = 800
/** A pause this long (ms) drops a partial notch a trackpad left behind. */
const STALE_GESTURE_MS = 500

/**
 * Whether the pane that shows `termEl` has the keyboard focus. In the workbench every editor pane
 * is a `[data-pane-id]` section that takes the focus whenever something in it (its tab strip, the
 * terminal) does; a terminal outside a pane (the docked terminal, a popped-out window) is its own
 * scope. The wheel only resizes the focused pane, so passing over another one never changes it.
 */
export const isTerminalPaneFocused = (termEl: HTMLElement): boolean => {
  const scope = termEl.closest('[data-pane-id]') ?? termEl
  return scope.contains(termEl.ownerDocument.activeElement)
}

const wheelPixels = (e: WheelEvent): number => {
  if (e.deltaMode === 1) return e.deltaY * LINE_PIXELS
  if (e.deltaMode === 2) return e.deltaY * PAGE_PIXELS
  return e.deltaY
}

/**
 * Ctrl+wheel over a terminal changes only that pane's font size, never the app chrome's zoom (and
 * never the scrollback or the program's mouse reporting) — the event must not reach xterm or the
 * app-level Ctrl+wheel zoom handler (useAppShortcuts.ts), hence preventDefault + stopPropagation;
 * register it as a capture listener so it runs before xterm's own wheel handlers, which swallow the
 * event in the alternate screen and while a program reports the mouse. Wheel up grows the font,
 * wheel down shrinks it, one step per notch: `deltaY` accumulates so a trackpad's stream of small
 * deltas does not jump. A pane that is not focused ignores it (the event is still consumed, so
 * the page does not zoom either). Plain wheel is left alone.
 */
export const createCtrlWheelFontResizer = (
  term: Terminal,
  refit: () => void,
  onFontSizeChange: (size: number) => void,
  isFocused: () => boolean = () => true,
): ((e: WheelEvent) => void) => {
  let pending = 0
  let lastAt = 0
  return (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    e.stopPropagation()
    if (!isFocused()) return
    const pixels = wheelPixels(e)
    if (pixels === 0) return
    // A change of direction or a long pause starts a new gesture.
    if (Math.sign(pixels) !== Math.sign(pending) || e.timeStamp - lastAt > STALE_GESTURE_MS) pending = 0
    lastAt = e.timeStamp
    pending += pixels
    const notches = Math.trunc(pending / PIXELS_PER_STEP)
    if (notches === 0) return
    pending -= notches * PIXELS_PER_STEP
    const currentSize = term.options.fontSize ?? 14
    const newSize = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, currentSize - notches))
    if (newSize === currentSize) return
    term.options.fontSize = newSize
    // The new size is reported up so the owner can persist the override (the change stays visible
    // in the footer/title bar, and survives remounts). safeFit, not a bare fitAddon.fit():
    // without the follow-up api.resize() the PTY kept the pre-zoom cols/rows, and a full-screen
    // TUI drew frames for a grid that no longer existed.
    refit()
    onFontSizeChange(newSize)
  }
}
