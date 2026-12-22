/**
 * What the browser's terminal key bar does to a terminal: press keys through the same path as typed
 * input, hold Ctrl for one key, and keep a second viewer of a session from answering the program's
 * questions a second time.
 */
import type { Terminal } from '@xterm/xterm'
import { createStore } from 'zustand/vanilla'

export type BarKey = 'escape' | 'tab' | 'enter' | 'up' | 'down' | 'left' | 'right' | 'interrupt'

export interface TerminalHandle {
  term: Pick<Terminal, 'input' | 'modes'>
  /** The user is at this terminal: it sets the session's size again. */
  claim: () => void
}

const handles = new Map<string, TerminalHandle>()

export function registerTerminalHandle(id: string, handle: TerminalHandle): () => void {
  handles.set(id, handle)
  return () => {
    if (handles.get(id) === handle) handles.delete(id)
  }
}

export const stickyCtrl = createStore<{ armed: boolean }>()(() => ({ armed: false }))

const ARROWS = { up: 'A', down: 'B', right: 'C', left: 'D' } as const

export function keySequence(key: BarKey, applicationCursorKeys: boolean): string {
  if (key === 'escape') return '\x1b'
  if (key === 'tab') return '\t'
  if (key === 'enter') return '\r'
  if (key === 'interrupt') return '\x03'
  return `\x1b${applicationCursorKeys ? 'O' : '['}${ARROWS[key]}`
}

export function pressTerminalKey(id: string, key: BarKey): void {
  const handle = handles.get(id)
  if (!handle) return
  handle.claim()
  handle.term.input(keySequence(key, handle.term.modes.applicationCursorKeysMode))
}

/** `data` as typed with Ctrl held, when the key bar's Ctrl is armed; Ctrl is then released. */
export function applyStickyCtrl(data: string): string {
  if (!stickyCtrl.getState().armed) return data
  const arrow = /^\x1b[[O]([ABCD])$/.exec(data)
  // Anything else that is not one key (a focus report, a paste) leaves Ctrl armed.
  if (!arrow && data.length !== 1) return data
  stickyCtrl.setState({ armed: false })
  if (arrow) return `\x1b[1;5${arrow[1]}`
  if (/^[a-zA-Z@[\\\]^_ ]$/.test(data)) return String.fromCharCode(data.charCodeAt(0) & 0x1f)
  return data === '?' ? '\x7f' : data
}

/**
 * A program asks its terminal what it is, where the cursor is and what colors it has. The desktop
 * answers; an answer from a second viewer would reach the program as typed text.
 */
export function suppressTerminalReplies(term: Terminal): { dispose: () => void }[] {
  const parser = term.parser
  if (!parser) return []
  const swallow = () => true
  const isQuery = (data: string) => data.split(';').includes('?')
  return [
    parser.registerCsiHandler({ final: 'n' }, swallow),
    parser.registerCsiHandler({ prefix: '?', final: 'n' }, swallow),
    parser.registerCsiHandler({ final: 'c' }, swallow),
    parser.registerCsiHandler({ prefix: '>', final: 'c' }, swallow),
    parser.registerCsiHandler({ intermediates: '$', final: 'p' }, swallow),
    parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, swallow),
    parser.registerOscHandler(4, isQuery),
    parser.registerOscHandler(10, isQuery),
    parser.registerOscHandler(11, isQuery),
    parser.registerOscHandler(12, isQuery),
  ]
}
