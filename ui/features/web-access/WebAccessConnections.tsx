import { useId, useState } from 'react'

import { useTx } from '../../ide/platform/i18n'
import { Button } from '../../ide/ui'

import { webAccessAPI, type WebAccessStatus } from './webAccessAPI'
import { errorText, formatSince, isLoopbackUrl } from './webAccessModel'
import { WebAccessPairDialog } from './WebAccessPairDialog'

const HEADING = 'text-xs font-semibold text-theme-fg'
const NOTE = 'text-[11px] text-theme-dim leading-relaxed'
const ROW = 'flex items-center justify-between gap-3 rounded-lg border border-theme-border/60 px-3 py-2'

/** Where to connect: each address with its Copy and QR buttons, and the certificate to expect. */
export function WebAccessAddresses({ urls, fingerprint }: Pick<WebAccessStatus, 'urls' | 'fingerprint'>) {
  const tx = useTx()
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [pairing, setPairing] = useState<string | null>(null)
  const hint = useId()

  const copy = async (url: string) => {
    setFailed(false)
    try {
      await window.omnitermAPI.clipboard.writeText(url)
      setCopied(url)
    } catch {
      setCopied(null)
      setFailed(true)
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <h3 className={HEADING}>{tx('Addresses')}</h3>
      {urls.map((url) => (
        <div key={url} className={ROW}>
          <code className="text-xs text-theme-fg break-all select-text">{url}</code>
          <div className="flex flex-none items-center gap-2">
            <Button size="small" aria-label={tx`Copy address ${url}`} onClick={() => void copy(url)}>
              {copied === url ? tx('Copied') : tx('Copy')}
            </Button>
            <Button
              size="small"
              aria-label={tx`Show QR code for ${url}`}
              aria-describedby={isLoopbackUrl(url) ? hint : undefined}
              disabled={isLoopbackUrl(url)}
              onClick={() => setPairing(url)}
            >
              {tx('QR code')}
            </Button>
          </div>
        </div>
      ))}
      {urls.some(isLoopbackUrl) && (
        <p id={hint} className={NOTE}>
          {tx('Only this computer can open this address. To sign in another device by QR code, allow other devices on this network.')}
        </p>
      )}
      {pairing && urls.includes(pairing) && <WebAccessPairDialog url={pairing} onClose={() => setPairing(null)} />}
      {failed && (
        <p role="alert" className="text-[11px] text-theme-error">
          {tx('Could not copy the address. Select it and copy it yourself.')}
        </p>
      )}
      {fingerprint && (
        <>
          <h3 className={HEADING}>{tx('Certificate fingerprint')}</h3>
          <code className="text-[11px] text-theme-fg break-all select-text">{fingerprint}</code>
          <p className={NOTE}>{tx('Compare it with the fingerprint your browser shows for the certificate before you sign in.')}</p>
        </>
      )}
    </section>
  )
}

/** The connected browsers, and the way to end every sign-in. */
export function WebAccessDevices({ clients, onSignedOut }: { clients: WebAccessStatus['clients']; onSignedOut: () => void }) {
  const tx = useTx()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const signOutAll = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await webAccessAPI.signOutAll()
      onSignedOut()
    } catch (reason) {
      setFailure(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <h3 className={HEADING}>{tx('Connected devices')}</h3>
      {clients.length === 0 ? (
        <p className={NOTE}>{tx('No devices are connected.')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {clients.map((client) => (
            <li key={client.label} className={ROW}>
              <span className="text-xs text-theme-fg break-all">{client.address}</span>
              <span className={NOTE}>{tx`Connected since ${formatSince(client.since)}`}</span>
            </li>
          ))}
        </ul>
      )}
      {failure && <p role="alert" className="text-[11px] text-theme-error">{failure}</p>}
      {/* Enabled with no device connected too: a sleeping phone is still signed in. */}
      <div>
        <Button disabled={busy} onClick={() => void signOutAll()}>{tx('Sign Out All Devices')}</Button>
      </div>
    </section>
  )
}
