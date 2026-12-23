import { useRef, useState } from 'react'

import { useTx } from '../../ide/platform/i18n'
import { Button, Toggle } from '../../ide/ui'

import { useWebAccessStatus } from './useWebAccessStatus'
import { webAccessAPI } from './webAccessAPI'
import { WebAccessAlert } from './WebAccessAlert'
import { WebAccessAddresses, WebAccessDevices } from './WebAccessConnections'
import { WebAccessForm, type WebAccessFormHandle } from './WebAccessForm'
import { errorText } from './webAccessModel'
import { OutsideAgentsSwitch } from './OutsideAgentsSwitch'

const NOTE = 'text-[11px] text-theme-dim leading-relaxed'

/** Settings › System Settings › Web Access. Reachable while the feature is off, to set it up first. */
export function WebAccessSettings() {
  const tx = useTx()
  const { status, error, refresh, apply } = useWebAccessStatus()
  const form = useRef<WebAccessFormHandle>(null)
  const [switching, setSwitching] = useState(false)
  const [switchFailure, setSwitchFailure] = useState<string | null>(null)

  if (!status) {
    if (!error) return <p className={`p-4 ${NOTE}`}>{tx('Loading…')}</p>
    return (
      <div className="p-4 flex flex-col gap-3 items-start">
        <WebAccessAlert message={error} />
        <Button onClick={() => void refresh()}>{tx('Try Again')}</Button>
      </div>
    )
  }

  const setEnabled = async (enabled: boolean) => {
    setSwitching(true)
    setSwitchFailure(null)
    try {
      // Hosting starts on the port shown in the form, saved or not.
      if (enabled && form.current && !(await form.current.saveEdits())) return
      await webAccessAPI.setEnabled(enabled)
    } catch (reason) {
      setSwitchFailure(errorText(reason))
    } finally {
      await refresh()
      setSwitching(false)
    }
  }

  const failure = switchFailure ?? status.error ?? error
  const state = status.running ? tx('Running') : status.enabled ? tx('On, but not running') : tx('Off')

  return (
    <div className="p-4 flex flex-col gap-4 max-w-[560px]">
      <p className={NOTE}>{tx('Use OmniTerm in a browser on this computer, or on a phone, tablet or another computer.')}</p>
      <p className="rounded-lg border border-theme-border p-3 text-[11px] text-theme-fg leading-relaxed">
        {tx('Anyone who signs in can use the terminals, chats and files on this computer, and these may show personal or company data. Whoever turns Web Access on is responsible for who gets the password.')}
      </p>
      <div className="flex items-center gap-3">
        <Toggle
          aria-label="Web Access"
          label="Web Access"
          checked={status.enabled}
          disabled={switching || (!status.enabled && !status.configured)}
          onChange={(enabled) => void setEnabled(enabled)}
        />
        <span className={NOTE}>{state}</span>
      </div>
      {!status.configured && <p className={NOTE}>{tx('Set a username and password below before you switch Web Access on.')}</p>}
      {failure && <WebAccessAlert message={failure} />}
      {status.running && <WebAccessAddresses urls={status.urls} fingerprint={status.fingerprint} />}
      <WebAccessForm ref={form} status={status} onSaved={apply} />
      <OutsideAgentsSwitch />
      {status.running && <WebAccessDevices clients={status.clients} onSignedOut={() => void refresh()} />}
    </div>
  )
}
