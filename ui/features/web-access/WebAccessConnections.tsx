import { useId, useState } from 'react'

import { SettingHelp } from '../../ide/features/settings/components/SettingHelp'
import { useTx } from '../../ide/platform/i18n'
import { Button, IconButton } from '../../ide/ui'

import { webAccessAPI, type WebAccessStatus } from './webAccessAPI'
import { errorText, formatSince, isLoopbackUrl } from './webAccessModel'
import { WebAccessPairDialog } from './WebAccessPairDialog'

const HEADING = 'text-xs font-semibold text-theme-fg'
const NOTE = 'text-[11px] text-theme-dim leading-relaxed'
const LIST = 'flex flex-col rounded-lg border border-theme-border divide-y divide-theme-border'
const ROW = 'flex items-center justify-between gap-3 px-2 py-1'

/** Where to connect: each address with its Copy and QR buttons, and the certificate to expect. */
export function WebAccessAddresses({ urls, fingerprint }: Pick<WebAccessStatus, 'urls' | 'fingerprint'>) {
  const tx = useTx()
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [pairing, setPairing] = useState<string | null>(null)
  const hint = useId()
  // With a network address to scan, a loopback one needs neither the button nor the way out.
  const onlyLoopback = urls.every(isLoopbackUrl)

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
    <section className="flex flex-col gap-1">
      <h3 className={HEADING}>{tx('Addresses')}</h3>
      {urls.length > 0 && (
        <div className={LIST}>
          {urls.map((url) => (
            <div key={url} className={ROW}>
              <code className="text-xs text-theme-fg break-all select-text">{url}</code>
              <div className="flex flex-none items-center gap-1">
                {(onlyLoopback || !isLoopbackUrl(url)) && (
                  <IconButton
                    icon="qr-code"
                    title={tx('QR code')}
                    size="small"
                    aria-label={tx`Show QR code for ${url}`}
                    aria-describedby={onlyLoopback ? hint : undefined}
                    disabled={onlyLoopback}
                    onClick={() => setPairing(url)}
                  />
                )}
                <IconButton
                  icon={copied === url ? 'check' : 'copy'}
                  title={copied === url ? tx('Copied') : tx('Copy')}
                  size="small"
                  aria-label={tx`Copy address ${url}`}
                  onClick={() => void copy(url)}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      <span role="status" className="sr-only">{copied && tx('Copied')}</span>
      {urls.length > 0 && onlyLoopback && (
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
          <div className="mt-1 flex items-center gap-1">
            <h3 className={HEADING}>{tx('Certificate fingerprint')}</h3>
            <SettingHelp
              label="Certificate fingerprint"
              description={tx('Compare it with the fingerprint your browser shows for the certificate before you sign in.')}
            />
          </div>
          <code className="text-[11px] leading-snug text-theme-fg break-all select-text">{fingerprint}</code>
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
    <section className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3">
        <h3 className={HEADING}>{tx('Connected devices')}</h3>
        {/* Enabled with no device connected too: a sleeping phone is still signed in. */}
        <Button size="small" disabled={busy} onClick={() => void signOutAll()}>{tx('Sign Out All Devices')}</Button>
      </div>
      {clients.length === 0 ? (
        <p className={NOTE}>{tx('No devices are connected.')}</p>
      ) : (
        <ul className={LIST}>
          {clients.map((client) => (
            <li key={client.label} className={ROW}>
              <span className="text-xs text-theme-fg break-all">{client.address}</span>
              <span className={NOTE}>{tx`Connected since ${formatSince(client.since)}`}</span>
            </li>
          ))}
        </ul>
      )}
      {failure && <p role="alert" className="text-[11px] text-theme-error">{failure}</p>}
    </section>
  )
}
