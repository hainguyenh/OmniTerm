/**
 * What the rest of the app may ask about Web Access: whether this page is served by it, the state of
 * the connection, and what the server lets this browser do. The connection itself is transport.ts.
 */
import { createStore } from 'zustand/vanilla'

import { diag } from '../diag'

export type WebConnectionState = 'connecting' | 'open' | 'closed' | 'signedOut' | 'off'

export interface WebConnection {
  state: WebConnectionState
  /** This browser's window label: `web-main` until the server's `hello` names it. */
  label: string
  commands: readonly string[]
}

export const WEB_DEFAULT_LABEL = 'web-main'

/** The Web Access server marks the page it serves; the desktop app's page has no such tag. */
export const isWeb = (): boolean =>
  typeof document !== 'undefined' && document.querySelector('meta[name="omniterm-web"]') !== null

export const webConnection = createStore<WebConnection>()(() => ({
  state: 'connecting',
  label: WEB_DEFAULT_LABEL,
  commands: [],
}))

/** False for a command the browser may not run, so its control can be hidden. */
export const webSupports = (command: string): boolean =>
  !isWeb() || webConnection.getState().commands.includes(command)

/** The connection to the server is gone, so the call has no answer. */
export class WebDisconnectedError extends Error {
  readonly kind = 'disconnected'
  override readonly name = 'WebDisconnectedError'
}

/** Something only the desktop app can do. */
export class WebUnsupportedError extends Error {
  readonly kind = 'unsupported'
  override readonly name = 'WebUnsupportedError'
}

const reconnectListeners = new Set<() => void>()

/**
 * Runs after every `hello` but the first. The server has forgotten this browser's subscriptions and
 * its old channels stay silent, so whatever streams has to ask again here.
 */
export function onReconnected(callback: () => void): () => void {
  reconnectListeners.add(callback)
  return () => {
    reconnectListeners.delete(callback)
  }
}

export function runReconnected(): void {
  for (const callback of [...reconnectListeners]) {
    try {
      callback()
    } catch (error) {
      diag.error('[web] a reconnect handler failed', error)
    }
  }
}

let unsavedCheck: (() => boolean) | null = null

/** Names what tells whether this page holds edits the desktop may not have. Resolves to its removal. */
export function setUnsavedCheck(check: () => boolean): () => void {
  unsavedCheck = check
  return () => {
    if (unsavedCheck === check) unsavedCheck = null
  }
}

export const holdsUnsavedEdits = (): boolean => unsavedCheck?.() ?? false

let signOutHandler: (() => Promise<void>) | null = null

export function setSignOutHandler(handler: (() => Promise<void>) | null): void {
  signOutHandler = handler
}

/** Ends this browser's session and goes to the sign-in page. Does nothing in the desktop app. */
export const signOut = (): Promise<void> => signOutHandler?.() ?? Promise.resolve()
