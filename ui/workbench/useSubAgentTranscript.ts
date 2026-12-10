import { useEffect, useState } from 'react'

import type { SubAgentTranscriptChunk } from '../utils/claudeSessionStats'

/** How often the viewer asks whether the sub-agent wrote more. */
export const TAIL_REFRESH_MS = 1_500
/** The viewer keeps at most this much text; a very long run drops its oldest part. */
export const MAX_VIEW_CHARS = 2_000_000

export interface TailView {
  text: string
  offset: number
  speaker: string | null
  /** The first answer has not arrived yet. */
  loading: boolean
  /** The transcript could not be read (it was removed, or the backend refused). */
  failed: boolean
}

export const EMPTY_TAIL: TailView = { text: '', offset: 0, speaker: null, loading: true, failed: false }

/** Append one slice to what is shown; a `reset` slice replaces it. */
export function applyChunk(view: TailView, chunk: SubAgentTranscriptChunk): TailView {
  const joined = (chunk.reset ? '' : view.text) + chunk.text
  const text = joined.length > MAX_VIEW_CHARS ? joined.slice(joined.length - MAX_VIEW_CHARS) : joined
  return { text, offset: chunk.nextOffset, speaker: chunk.speaker, loading: false, failed: false }
}

/**
 * Follows one sub-agent's transcript read-only: it polls the backend for whatever the file gained
 * past the last offset and appends it. It only ever reads; nothing here reaches the agent itself.
 */
export function useSubAgentTranscript(profileDir: string, sessionId: string, agentId: string): TailView {
  const [view, setView] = useState<TailView>(EMPTY_TAIL)
  useEffect(() => {
    const read = window.omnitermAPI?.agentSessions?.claudeSubAgentTranscript
    setView(EMPTY_TAIL)
    if (!read) {
      setView({ ...EMPTY_TAIL, loading: false, failed: true })
      return
    }
    let cancelled = false
    let timer: number | undefined
    let offset = 0
    let speaker: string | null = null
    const tick = async () => {
      const chunk = await read(profileDir, sessionId, agentId, offset, speaker)
      if (cancelled) return
      if (!chunk) {
        setView((current) => ({ ...current, loading: false, failed: true }))
        timer = window.setTimeout(() => void tick(), TAIL_REFRESH_MS)
        return
      }
      offset = chunk.nextOffset
      speaker = chunk.speaker
      setView((current) => applyChunk(current, chunk))
      if (chunk.more) void tick()
      else timer = window.setTimeout(() => void tick(), TAIL_REFRESH_MS)
    }
    void tick()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [profileDir, sessionId, agentId])
  return view
}
