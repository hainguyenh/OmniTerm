import { useEffect, useRef, useState } from 'react'

import { applyChunk, EMPTY_TAIL, TAIL_REFRESH_MS, type TailView } from '../../workbench/useSubAgentTranscript'

import { outsideAgentsAPI, type OutsideAgent } from './outsideAgentsAPI'

/** Follows the agent's conversation; a new session (`/clear`, `/resume`) replaces what was shown. */
export function useOutsideTranscript(agent: OutsideAgent, active: boolean): TailView & { missing: boolean } {
  const [view, setView] = useState<TailView>(EMPTY_TAIL)
  const [missing, setMissing] = useState(false)
  // Where reading stopped, kept while the tab is in the background.
  const at = useRef<{ session: string | null; offset: number; speaker: string | null }>({ session: null, offset: 0, speaker: null })
  useEffect(() => {
    if (!active) return
    let stopped = false
    let timer: number | undefined
    const tick = async () => {
      let more = false
      try {
        const { session, offset, speaker } = at.current
        const next = await outsideAgentsAPI.transcript(agent, session, offset, speaker)
        if (stopped) return
        setMissing(next === null)
        if (next) {
          at.current = { session: next.sessionId, offset: next.chunk.nextOffset, speaker: next.chunk.speaker }
          more = next.chunk.more
          setView((current) => applyChunk(current, next.chunk))
        }
      } catch {
        if (stopped) return
        setView((current) => ({ ...current, loading: false, failed: true }))
      }
      timer = window.setTimeout(() => void tick(), more ? 0 : TAIL_REFRESH_MS)
    }
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [active, agent.pid, agent.startedAt])
  return { ...view, missing }
}
