/**
 * One session, one grid: the viewer last focused or typed in sets its size. Another viewer of the
 * session (a browser for the desktop, the desktop for a browser) announces its grid with
 * `omniterm://session-size`; this pane then shows that grid, scrollable, and sends its own size
 * again only when the user focuses or types here. With nobody else watching, no event arrives and
 * a pane sizes its session as it always has.
 */
import type { Terminal } from '@xterm/xterm'
import { listen } from '@tauri-apps/api/event'

import { diag } from '../diag'

export const SESSION_SIZE_EVENT = 'omniterm://session-size'

export interface SessionSize {
  id: string
  cols: number
  rows: number
}

/** How long a size this pane sent may still come back to it. */
const ECHO_MS = 3000

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta'])

const listeners = new Map<string, Set<(size: SessionSize) => void>>()
let listening = false

function subscribe(id: string, listener: (size: SessionSize) => void): () => void {
  if (!listening && '__TAURI_INTERNALS__' in window) {
    listening = true
    void listen<SessionSize>(SESSION_SIZE_EVENT, ({ payload }) => {
      for (const each of listeners.get(payload.id) ?? []) each(payload)
    }).catch((error) => {
      listening = false
      diag.warn('[terminal] cannot follow other viewers of a session', error)
    })
  }
  const set = listeners.get(id) ?? new Set()
  set.add(listener)
  listeners.set(id, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(id)
  }
}

export interface SizeSharing {
  /** Another viewer sets the grid: this pane neither fits itself nor resizes the session. */
  follows: () => boolean
  /** Records a size sent to the session, so that hearing it back is not taken for another viewer. */
  sent: (cols: number, rows: number) => void
  /** The user is at this pane: size the session to it again. */
  claim: () => void
  dispose: () => void
}

export interface SizeSharingOptions {
  id: string
  term: Pick<Terminal, 'resize' | 'cols' | 'rows'>
  /** The element `term` was opened in; it scrolls while the grid is another viewer's. */
  element: HTMLElement
  /** Fits the pane and sends its size, even when unchanged. */
  refit: () => void
}

export function createSizeSharing({ id, term, element, refit }: SizeSharingOptions): SizeSharing {
  let following = false
  let recent: { cols: number; rows: number; at: number }[] = []

  const follow = (cols: number, rows: number) => {
    if (!(cols > 0) || !(rows > 0)) return
    following = true
    recent = []
    element.dataset.sizeFollow = ''
    term.resize(cols, rows)
    // The last line, where the prompt is, stays in view.
    requestAnimationFrame(() => {
      if (following) element.scrollTop = element.scrollHeight
    })
  }

  const claim = () => {
    if (!following) return
    following = false
    delete element.dataset.sizeFollow
    element.scrollLeft = 0
    element.scrollTop = 0
    refit()
  }

  const unsubscribe = subscribe(id, ({ cols, rows }) => {
    // Nothing to do, and no other viewer: a desktop window also hears its own resizes.
    if (cols === term.cols && rows === term.rows) return
    const now = Date.now()
    if (!following && recent.some((size) => size.cols === cols && size.rows === rows && now - size.at < ECHO_MS)) return
    follow(cols, rows)
  })

  const onFocus = () => {
    if (document.hasFocus()) claim()
  }
  const onKey = (event: KeyboardEvent) => {
    if (!MODIFIER_KEYS.has(event.key)) claim()
  }
  // xterm cancels the browser's own touch scrolling, so sideways panning is done here.
  let touchX: number | null = null
  const onTouchStart = (event: TouchEvent) => {
    touchX = event.touches.length === 1 ? event.touches[0].clientX : null
  }
  const onTouchMove = (event: TouchEvent) => {
    if (!following || touchX === null) return
    const x = event.touches[0].clientX
    element.scrollLeft += touchX - x
    touchX = x
  }

  const passive = { capture: true, passive: true }
  element.addEventListener('focusin', onFocus)
  element.addEventListener('keydown', onKey, true)
  element.addEventListener('input', claim, true)
  element.addEventListener('click', claim)
  element.addEventListener('touchstart', onTouchStart, passive)
  element.addEventListener('touchmove', onTouchMove, passive)

  return {
    follows: () => following,
    sent: (cols, rows) => {
      const now = Date.now()
      recent = [...recent.filter((size) => now - size.at < ECHO_MS), { cols, rows, at: now }]
    },
    claim,
    dispose: () => {
      unsubscribe()
      element.removeEventListener('focusin', onFocus)
      element.removeEventListener('keydown', onKey, true)
      element.removeEventListener('input', claim, true)
      element.removeEventListener('click', claim)
      element.removeEventListener('touchstart', onTouchStart, true)
      element.removeEventListener('touchmove', onTouchMove, true)
    },
  }
}
