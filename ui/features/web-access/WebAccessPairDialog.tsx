import { useState, type FormEvent } from 'react'

import { useTx } from '../../ide/platform/i18n'
import { Button, Dialog, Input } from '../../ide/ui'

import type { PairingStatus } from './pairingAPI'
import { QrCodeImage } from './QrCodeImage'
import { usePairing } from './usePairing'

const CODE_DIGITS = 6
const TEXT = 'text-xs text-theme-fg leading-relaxed'
const NOTE = 'text-[11px] text-theme-dim leading-relaxed'
const ERROR = 'text-[11px] text-theme-error'

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/**
 * Signs another device in without typing the password there: it scans the code, shows six digits,
 * and is let in once they are typed here. Closing the window cancels the link.
 */
export function WebAccessPairDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const tx = useTx()
  const { offer, status, error, wrong, confirm, renew } = usePairing(url)
  const [code, setCode] = useState('')

  const describe = (current: PairingStatus): string => {
    switch (current.state) {
      case 'waiting':
        return tx('Scan this code with the other device. It works once.')
      case 'connected': {
        const { address, browser, system } = current
        const device = browser && system ? tx`${browser} on ${system}` : (browser ?? system ?? tx('Unknown browser'))
        return tx`A device connected: ${device} at ${address}. Type the code it shows.`
      }
      case 'approved':
        return tx('Code confirmed. Signing the device in…')
      case 'signedIn':
        return tx('The device is signed in.')
      case 'expired':
        return tx('This code has expired.')
      case 'cancelled':
        return tx('This sign-in was cancelled.')
      case 'tooManyAttempts':
        return tx('Cancelled after too many wrong codes.')
    }
  }

  const over = status ? ['expired', 'cancelled', 'tooManyAttempts'].includes(status.state) : error !== null
  const message = status ? describe(status) : error ? '' : tx('Loading…')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (code.length !== CODE_DIGITS) return
    setCode('')
    void confirm(code)
  }

  return (
    <Dialog
      open
      title={tx('Sign in by QR code')}
      onClose={onClose}
      width={360}
      keepInside
      buttons={[{ label: tx('Close'), role: 'cancel' }]}
    >
      <div className="p-4 flex flex-col items-center gap-3 text-center">
        <code className="text-[11px] text-theme-dim break-all select-text">{url}</code>
        <p role="status" className={TEXT}>{message}</p>
        {status?.state === 'waiting' && offer && (
          <>
            <QrCodeImage rows={offer.qr} label={tx('QR code to sign in on another device')} />
            <p className={NOTE}>{tx`Expires in ${clock(status.expiresIn)}`}</p>
            <p className={NOTE}>{tx('The other device may warn about the certificate. Compare its fingerprint with the one in Web Access before you continue.')}</p>
          </>
        )}
        {status?.state === 'connected' && (
          <form className="flex flex-col items-center gap-2" noValidate onSubmit={submit}>
            <Input
              autoFocus
              mono
              aria-label={tx('Code shown on the other device')}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, CODE_DIGITS))}
              className="text-center"
            />
            {wrong && <p role="alert" className={ERROR}>{tx`Wrong code. Attempts left: ${status.attemptsLeft}`}</p>}
            <Button type="submit" variant="primary" disabled={code.length !== CODE_DIGITS}>{tx('Confirm')}</Button>
            <p className={NOTE}>{tx('Only confirm a device you have in front of you. Never type a code someone sent you.')}</p>
          </form>
        )}
        {error && <p role="alert" className={ERROR}>{error}</p>}
        {over && <Button variant="primary" onClick={renew}>{tx('New code')}</Button>}
      </div>
    </Dialog>
  )
}
