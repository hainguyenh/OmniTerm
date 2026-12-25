/**
 * Sessions the user of this window did not start (a browser did, see Web Access). Their tab must
 * not take the pane or the keyboard from what the user is doing, and one that never starts leaves
 * no tab behind.
 */
import type { SessionStatus } from '../../domain'

/** How long a quiet tab that fills an empty pane keeps the keyboard where it was. */
export const FOCUS_HOLD_MS = 1000

const quiet = new Set<string>()
/** Quiet sessions that have not connected yet. */
const starting = new Set<string>()
/** Session → when the hold began to run out; null until its terminal first asked. */
const holds = new Map<string, number | null>()

export function markQuietSession(id: string): void {
  quiet.add(id)
  starting.add(id)
}

export function isQuietSession(id: string): boolean {
  return quiet.has(id)
}

/** The session's tab is about to be shown without the user asking for it. */
export function holdSessionFocus(id: string): void {
  holds.set(id, null)
}

/**
 * Whether the session's terminal must leave the keyboard where it is. Showing a new tab moves its
 * terminal more than once, so the hold lasts a moment from the first question, not one call.
 */
export function focusHeld(id: string): boolean {
  if (!holds.has(id)) return false
  const since = holds.get(id) ?? Date.now()
  if (Date.now() - since >= FOCUS_HOLD_MS) {
    holds.delete(id)
    return false
  }
  holds.set(id, since)
  return true
}

/** The quiet sessions that failed before they ever connected; each is named once. */
export function takeFailedQuietStarts(statuses: Readonly<Record<string, SessionStatus>>): string[] {
  const failed: string[] = []
  for (const id of starting) {
    const status = statuses[id]
    if (status === 'error') failed.push(id)
    if (status === 'error' || status === 'connected' || status === 'closed') starting.delete(id)
  }
  return failed
}

/** Test hook: forgets every session. */
export function resetQuietSessions(): void {
  quiet.clear()
  starting.clear()
  holds.clear()
}
