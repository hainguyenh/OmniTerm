import { useEffect, useState } from 'react'

import type { ClaudeSessionStats } from '../utils/claudeSessionStats'

/** How often the numbers refresh while the widget is only a label, and while its popover is open. */
export const IDLE_REFRESH_MS = 5_000
export const OPEN_REFRESH_MS = 2_000

/**
 * The live statistics of one Claude session, re-read on a timer. Each read is incremental on the
 * backend (only transcript bytes appended since the last one), so the timer is cheap. `null` until
 * the first answer, and whenever the pane has no Claude session id or profile yet.
 */
export function useClaudeSessionStats(
  profileDir: string | undefined,
  sessionId: string | undefined,
  open: boolean,
): ClaudeSessionStats | null {
  const [stats, setStats] = useState<ClaudeSessionStats | null>(null)
  useEffect(() => {
    const read = window.omnitermAPI?.agentSessions?.claudeSessionStats
    if (!read || !profileDir || !sessionId) {
      setStats(null)
      return
    }
    let cancelled = false
    let timer: number | undefined
    const tick = async () => {
      const next = await read(profileDir, sessionId)
      if (cancelled) return
      setStats(next)
      timer = window.setTimeout(() => void tick(), open ? OPEN_REFRESH_MS : IDLE_REFRESH_MS)
    }
    void tick()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [profileDir, sessionId, open])
  // A read for the session this pane used to show must not label the one it shows now.
  return stats?.sessionId === sessionId ? stats : null
}
