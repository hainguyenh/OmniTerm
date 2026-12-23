import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { diag } from '../../diag'
import { tx } from '../../ide/platform/i18n'
import { notifications } from '../../ide/workbench/contributions'

const LOCKED_EVENT = 'omniterm://web-access-locked'
/** Guesses from many addresses must not flood the desktop. */
const NOTIFY_INTERVAL_MS = 60_000

let lastNotifiedAt = Number.NEGATIVE_INFINITY

/** Tells the owner that wrong passwords locked a client out of signing in. */
export function notifySignInLocked(payload: unknown, now = Date.now()): void {
  if (typeof payload !== 'object' || payload === null) return
  const { address, seconds } = payload as Record<string, unknown>
  if (typeof address !== 'string' || typeof seconds !== 'number' || !Number.isFinite(seconds)) return
  if (now - lastNotifiedAt < NOTIFY_INTERVAL_MS) return
  lastNotifiedAt = now
  const minutes = Math.ceil(seconds / 60)
  notifications().notify({
    level: 'warning',
    title: tx('Web Access sign-in locked'),
    body: tx`Too many wrong passwords from ${address}. Locked for ${minutes} min.`,
  })
}

/** Listens in the main window only, so one lock gives one notification. */
export function listenForLockedSignIns(): () => void {
  if (getCurrentWindow().label !== 'main') return () => {}
  const listening = listen<unknown>(LOCKED_EVENT, (event) => notifySignInLocked(event.payload)).catch((error: unknown) => {
    diag.error('[web-access] could not listen for locked sign-ins', error)
    return () => {}
  })
  return () => void listening.then((unlisten) => unlisten())
}
