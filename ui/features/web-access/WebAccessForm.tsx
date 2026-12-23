import { useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'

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
          {hint && <p id={`${id}-${name}-hint`} className={NOTE}>{hint}</p>}
          {wrong && <p id={`${id}-${name}-error`} className={ERROR}>{messages[name]}</p>}
        </>
      ),
    }
  }

  const user = field('username')
  const secret = field('password', status.configured
    ? tx('Leave blank to keep the current password. A new one needs 12 to 256 characters.')
    : tx('12 to 256 characters.'))
  const listen = field('port', tx`Leave blank to use the default port, ${DEFAULT_PORT}.`)

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={(event: FormEvent) => {
      event.preventDefault()
      void submit()
    }}>
      <div className="flex flex-col gap-1">
        <label htmlFor={user.input.id} className="text-xs text-theme-fg">{tx('Username')}</label>
        <Input {...user.input} value={username} autoComplete="off" onChange={(event) => edit({ username: event.target.value })} />
        {user.notes}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={secret.input.id} className="text-xs text-theme-fg">{tx('Password')}</label>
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
      <div className="flex flex-col gap-1">
        <label htmlFor={listen.input.id} className="text-xs text-theme-fg">{tx('Port')}</label>
        <Input {...listen.input} inputMode="numeric" placeholder={String(DEFAULT_PORT)} value={port} onChange={(event) => edit({ port: event.target.value })} />
        {listen.notes}
      </div>
      <div className="flex flex-col gap-1">
        <Checkbox
          checked={network}
          onChange={(next) => edit({ network: next })}
          label={tx('Allow other devices on this network')}
        />
        <p className={NOTE}>
          {network
            ? tx('HTTPS only. The browser warns about the self-signed certificate the first time. Before you continue, compare the certificate fingerprint in the browser with the one shown on this page.')
            : tx('Only this computer can connect. This suits a private tunnel such as Tailscale.')}
        </p>
      </div>
      {failure && <WebAccessAlert message={failure} />}
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={saving}>{saving ? tx('Saving…') : tx('Save')}</Button>
        <span role="status" className={NOTE}>{saved ? tx('Saved.') : ''}</span>
      </div>
    </form>
  )
}
