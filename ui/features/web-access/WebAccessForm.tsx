import { useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'

import { SettingHelp } from '../../ide/features/settings/components/SettingHelp'
import { useTx } from '../../ide/platform/i18n'
import { Button, Checkbox, Input } from '../../ide/ui'

import { webAccessAPI, type WebAccessStatus } from './webAccessAPI'
import { WebAccessAlert } from './WebAccessAlert'
import { chosenPort, DEFAULT_PORT, errorText, invalidFields, type WebAccessField } from './webAccessModel'

/** What the user changed; anything absent follows the server's status. */
interface Draft {
  username?: string
  port?: string
  network?: boolean
}

export interface WebAccessFormHandle {
  /** Saves what was typed but not saved yet; false when that did not work, which the form shows. */
  saveEdits: () => Promise<boolean>
}

interface WebAccessFormProps {
  ref?: Ref<WebAccessFormHandle>
  status: WebAccessStatus
  onSaved: (next: WebAccessStatus) => void
}

const NOTE = 'text-[11px] text-theme-dim leading-relaxed'
const ERROR = 'text-[11px] text-theme-error'
const FIELD = 'flex min-w-0 flex-col gap-1'
const LABEL = 'flex h-4 items-center gap-1 text-xs text-theme-fg'

/**
 * Sign-in and network settings. The password lives only in this component's state: it is sent once
 * to the backend and dropped as soon as it is saved.
 */
export function WebAccessForm({ ref, status, onSaved }: WebAccessFormProps) {
  const tx = useTx()
  const id = useId()
  const [draft, setDraft] = useState<Draft>({})
  const [password, setPassword] = useState('')
  const [invalid, setInvalid] = useState<readonly WebAccessField[]>([])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const inputs = {
    username: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    port: useRef<HTMLInputElement>(null),
  }
  const username = draft.username ?? status.username
  const port = draft.port ?? String(status.port)
  const network = draft.network ?? status.network

  const edit = (change: Draft) => {
    setDraft((current) => ({ ...current, ...change }))
    setSaved(false)
  }

  const submit = async (): Promise<boolean> => {
    const wrong = invalidFields({ username, password, port }, status.configured)
    setInvalid(wrong)
    setSaved(false)
    setFailure(null)
    const first = wrong[0]
    if (first) {
      inputs[first].current?.focus()
      return false
    }
    setSaving(true)
    try {
      const next = await webAccessAPI.save({
        username: username.trim(),
        password: password === '' ? null : password,
        port: chosenPort(port),
        network,
      })
      setPassword('')
      setDraft({})
      setSaved(!next.error)
      onSaved(next)
      return true
    } catch (reason) {
      setFailure(errorText(reason))
      return false
    } finally {
      setSaving(false)
    }
  }

  const edited = password !== '' || Object.keys(draft).length > 0
  useImperativeHandle(ref, () => ({ saveEdits: () => (edited ? submit() : Promise.resolve(true)) }))

  const messages: Record<WebAccessField, string> = {
    username: tx('Enter a username of 1 to 64 characters.'),
    password: tx('Enter a password of 12 to 256 characters.'),
    port: tx('Enter a port number from 1 to 65535.'),
  }

  const field = (name: WebAccessField, hint?: string) => {
    const wrong = invalid.includes(name)
    const described = [hint && `${id}-${name}-hint`, wrong && `${id}-${name}-error`].filter(Boolean).join(' ')
    return {
      input: {
        id: `${id}-${name}`,
        ref: inputs[name],
        invalid: wrong,
        'aria-describedby': described || undefined,
      },
      notes: (
        <>
          {hint && <p id={`${id}-${name}-hint`} className="sr-only">{hint}</p>}
          {wrong && <p id={`${id}-${name}-error`} className={ERROR}>{messages[name]}</p>}
        </>
      ),
    }
  }

  const user = field('username')
  const passwordHint = status.configured
    ? tx('Leave blank to keep the current password. A new one needs 12 to 256 characters.')
    : tx('12 to 256 characters.')
  const portHint = tx`Leave blank to use the default port, ${DEFAULT_PORT}.`
  const secret = field('password', passwordHint)
  const listen = field('port', portHint)

  return (
    <form className="flex flex-col gap-2" noValidate onSubmit={(event: FormEvent) => {
      event.preventDefault()
      void submit()
    }}>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_96px] gap-3">
        <div className={FIELD}>
          <div className={LABEL}><label htmlFor={user.input.id}>{tx('Username')}</label></div>
          <Input {...user.input} value={username} autoComplete="off" onChange={(event) => edit({ username: event.target.value })} />
          {user.notes}
        </div>
        <div className={FIELD}>
          <div className={LABEL}>
            <label htmlFor={secret.input.id}>{tx('Password')}</label>
            <SettingHelp label="Password" description={passwordHint} />
          </div>
          <Input
            {...secret.input}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value)
              setSaved(false)
            }}
          />
          {secret.notes}
        </div>
        <div className={FIELD}>
          <div className={LABEL}>
            <label htmlFor={listen.input.id}>{tx('Port')}</label>
            <SettingHelp label="Port" description={portHint} />
          </div>
          <Input {...listen.input} inputMode="numeric" placeholder={String(DEFAULT_PORT)} value={port} onChange={(event) => edit({ port: event.target.value })} />
          {listen.notes}
        </div>
      </div>
      <div className="flex items-center gap-1">
        <Checkbox
          checked={network}
          onChange={(next) => edit({ network: next })}
          label={tx('Allow other devices on this network')}
        />
        <SettingHelp
          label="Allow other devices on this network"
          description={network
            ? tx('HTTPS only. The browser warns about the self-signed certificate the first time. Before you continue, compare the certificate fingerprint in the browser with the one shown on this page.')
            : tx('Only this computer can connect. This suits a private tunnel such as Tailscale.')}
        />
        <span role="status" className={`ml-auto mr-2 ${NOTE}`}>{saved ? tx('Saved.') : ''}</span>
        <Button type="submit" size="small" variant="primary" disabled={saving}>{saving ? tx('Saving…') : tx('Save')}</Button>
      </div>
      {failure && <WebAccessAlert message={failure} />}
    </form>
  )
}
