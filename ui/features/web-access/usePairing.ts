import { useCallback, useEffect, useState } from 'react'

import { diag } from '../../diag'

import { isPending, pairingAPI, type PairingOffer, type PairingStatus } from './pairingAPI'
import { errorText } from './webAccessModel'

const ASK_EVERY_MS = 1000

const cancel = (id: number) => {
  void pairingAPI.cancel(id).catch((error: unknown) => diag.warn('[web-access] could not cancel a sign-in', error))
}

/** One sign-in by QR code at `url`, cancelled when its user goes away. */
export function usePairing(url: string) {
  const [round, setRound] = useState(0)
  const [offer, setOffer] = useState<PairingOffer | null>(null)
  const [status, setStatus] = useState<PairingStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [wrong, setWrong] = useState(false)

  useEffect(() => {
    let live = true
    let made: number | null = null
    setOffer(null)
    setStatus(null)
    setError(null)
    setWrong(false)
    void pairingAPI.start(url).then((next) => {
      // Closed while the link was being made.
      if (!live) return cancel(next.id)
      made = next.id
      setOffer(next)
      setStatus({ state: 'waiting', expiresIn: next.expiresIn })
    }).catch((reason: unknown) => {
      if (live) setError(errorText(reason))
    })
    return () => {
      live = false
      if (made !== null) cancel(made)
    }
  }, [url, round])

  const pending = status !== null && isPending(status)
  useEffect(() => {
    if (!offer || !pending) return
    let live = true
    const timer = setInterval(() => {
      void pairingAPI.status(offer.id).then((next) => {
        if (!live) return
        setStatus(next)
        setError(null)
      }).catch((reason: unknown) => {
        if (live) setError(errorText(reason))
      })
    }, ASK_EVERY_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [offer, pending])

  const confirm = useCallback(async (code: string) => {
    if (!offer) return
    setWrong(false)
    try {
      const next = await pairingAPI.confirm(offer.id, code)
      setStatus(next)
      // Still waiting for a code: that was not it.
      setWrong(next.state === 'connected')
      setError(null)
    } catch (reason) {
      setError(errorText(reason))
    }
  }, [offer])

  const renew = useCallback(() => setRound((current) => current + 1), [])

  return { offer, status, error, wrong, confirm, renew }
}
