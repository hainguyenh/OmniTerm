/** `message`, `ask` and `confirm` of the dialog plugin, shown in the page with the app's dialog. */
import { createRoot } from 'react-dom/client'

import { Dialog, type DialogButton, type MessageIconKind } from '../ide/ui/Dialog'

interface Choice {
  /** What the dialog plugin's caller compares against. */
  value: string
  role: 'default' | 'cancel' | 'extra'
}

const choices = (...values: string[]): Choice[] =>
  values.map((value, index) => ({
    value,
    role: index === 0 ? 'default' : index === values.length - 1 ? 'cancel' : 'extra',
  }))

/** The `buttons` value the dialog plugin sends, as the answers it offers. */
function buttonsOf(value: unknown): Choice[] {
  if (value === 'OkCancel') return choices('Ok', 'Cancel')
  if (value === 'YesNo') return choices('Yes', 'No')
  if (value === 'YesNoCancel') return choices('Yes', 'No', 'Cancel')
  if (typeof value === 'object' && value !== null) {
    const custom: unknown = Object.values(value)[0]
    if (typeof custom === 'string') return choices(custom)
    if (Array.isArray(custom)) return choices(...custom.map(String))
  }
  return choices('Ok')
}

const ICONS: Record<string, MessageIconKind> = { info: 'info', warning: 'warning', error: 'error' }

let dialogCount = 0

/** Resolves with the value of the pressed button; Escape presses the last one. */
export function showMessageDialog(options: Record<string, unknown>): Promise<string> {
  const buttons = buttonsOf(options.buttons)
  const textId = `web-dialog-text-${++dialogCount}`
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  return new Promise((resolve) => {
    const answer = (value: string) => {
      // After React has finished with the event that asked.
      queueMicrotask(() => {
        root.unmount()
        host.remove()
        resolve(value)
      })
    }
    const actions: DialogButton[] = buttons.map(({ value, role }) => ({
      label: value === 'Ok' ? 'OK' : value,
      role,
      onClick: () => answer(value),
    }))
    root.render(
      <Dialog
        open
        icon={ICONS[String(options.kind)] ?? 'question'}
        title={typeof options.title === 'string' && options.title ? options.title : 'OmniTerm'}
        buttons={actions}
        onClose={() => answer(buttons[buttons.length - 1].value)}
      >
        <span
          id={textId}
          style={{ whiteSpace: 'pre-wrap' }}
          ref={(node) => node?.closest('[role="dialog"]')?.setAttribute('aria-describedby', textId)}
        >
          {String(options.message ?? '')}
        </span>
      </Dialog>,
    )
  })
}
