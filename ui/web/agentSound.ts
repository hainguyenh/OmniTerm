/**
 * The sound a browser plays when an agent finishes. It is this browser's own choice: it needs no
 * notification permission and does not follow the desktop's notification settings.
 */
import { create } from 'zustand'

import { onAgentFinished } from '../ide/features/agents/store'
import { playChime, unlockChime } from '../ide/workbench/chime'
import { webConnection } from './webMode'
import { refreshWebSessions, SESSION_POLL_MS, useWebTerminals, type WebSession } from './webTerminals'

const SOUND_KEY = 'omniterm.web.agentSound'

/** On unless this browser switched it off before. Storage may be refused, which is not an error. */
export function readAgentSound(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== 'off'
  } catch {
    return true
  }
}

export const useAgentSound = create<{ on: boolean }>(() => ({ on: readAgentSound() }))

export function toggleAgentSound(): void {
  const on = !useAgentSound.getState().on
  useAgentSound.setState({ on })
  // Heard at once, so that the user knows the sound and that this device is not muted.
  if (on) void playChime()
  try {
    window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off')
  } catch {
    // Without storage the choice lasts as long as the page.
  }
}

/** A terminal must work, and then rest, this long: typing to an agent makes it look idle briefly. */
export const STEADY_MS = 2500

/** A list younger than this was read for the Sessions screen and is not read again. */
const FRESH_MS = SESSION_POLL_MS - 1000

interface Watched {
  agent: string
  workingSince: number | null
  idleSince: number | null
}

/** Tells from successive session lists when an agent in a terminal has finished. */
export function createTerminalWatch() {
  let watched = new Map<string, Watched>()

  /** Whether an agent has finished since the last list. */
  return (sessions: WebSession[], now: number): boolean => {
    let finished = false
    const next = new Map<string, Watched>()
    for (const { id, agent, open, busy } of sessions) {
      if (!open || !agent) continue
      const before = watched.get(id)
      let { workingSince, idleSince }: Omit<Watched, 'agent'> =
        before?.agent === agent ? before : { workingSince: null, idleSince: null }
      if (busy) {
        workingSince ??= now
        idleSince = null
      } else if (workingSince !== null) {
        idleSince ??= now
        if (idleSince - workingSince < STEADY_MS) workingSince = null
        else if (now - idleSince >= STEADY_MS) {
          finished = true
          workingSince = null
        }
      }
      next.set(id, { agent, workingSince, idleSince })
    }
    watched = next
    return finished
  }
}

export function installAgentSound(): () => void {
  const chime = () => {
    if (useAgentSound.getState().on) void playChime()
  }
  const unlock = () => {
    if (useAgentSound.getState().on) void unlockChime()
  }
  // Another tab of this browser changed the choice; a null key means that storage was emptied.
  const follow = ({ key }: StorageEvent) => {
    if (key === SOUND_KEY || key === null) useAgentSound.setState({ on: readAgentSound() })
  }
  const watch = createTerminalWatch()
  let listedAt = 0
  const offSessions = useWebTerminals.subscribe(({ sessions }, previous) => {
    if (sessions === previous.sessions) return
    listedAt = Date.now()
    // While it is off nothing is followed, or old news would sound once it is on again.
    if (watch(useAgentSound.getState().on ? sessions : [], listedAt)) chime()
  })
  // The Sessions screen reads the list only while it is shown; the sound is for when it is not.
  const timer = setInterval(() => {
    if (!useAgentSound.getState().on || webConnection.getState().state !== 'open') return
    if (Date.now() - listedAt >= FRESH_MS) void refreshWebSessions()
  }, SESSION_POLL_MS)
  const offChats = onAgentFinished(chime)
  document.addEventListener('pointerup', unlock)
  document.addEventListener('keydown', unlock)
  window.addEventListener('storage', follow)
  return () => {
    offSessions()
    clearInterval(timer)
    offChats()
    document.removeEventListener('pointerup', unlock)
    document.removeEventListener('keydown', unlock)
    window.removeEventListener('storage', follow)
  }
}
