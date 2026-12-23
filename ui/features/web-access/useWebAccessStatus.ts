import { useCallback, useEffect, useRef, useState } from 'react'

import { webAccessAPI, type WebAccessStatus } from './webAccessAPI'
import { errorText } from './webAccessModel'

/** The server's status, read again whenever it or the feature switch changes. */
export function useWebAccessStatus() {
  const [status, setStatus] = useState<WebAccessStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Only the latest answer counts, so a slow read cannot undo a newer one.
  const generation = useRef(0)

  const apply = useCallback((next: WebAccessStatus) => {
    generation.current += 1
    setStatus(next)
    setError(null)
  }, [])

  const refresh = useCallback(async () => {
    const current = ++generation.current
    try {
      const next = await webAccessAPI.status()
      if (current === generation.current) apply(next)
    } catch (reason) {
      if (current === generation.current) setError(errorText(reason))
    }
  }, [apply])

  useEffect(() => {
    const stop = webAccessAPI.onChanged(() => void refresh())
    void refresh()
    return () => {
      generation.current += 1
      stop()
    }
  }, [refresh])

  return { status, error, refresh, apply }
}
