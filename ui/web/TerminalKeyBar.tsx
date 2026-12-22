/** The keys a phone's keyboard does not have, for the terminal above. */
import type { SyntheticEvent } from 'react'
import { useStore } from 'zustand'

import { useTx } from '../ide/platform/i18n'
import { pressTerminalKey, stickyCtrl, type BarKey } from '../terminal/terminalHandles'

const KEYS: { key: BarKey; text: string; label: string }[] = [
  { key: 'escape', text: 'Esc', label: 'Escape' },
  { key: 'tab', text: 'Tab', label: 'Tab' },
  { key: 'left', text: '←', label: 'Left arrow' },
  { key: 'up', text: '↑', label: 'Up arrow' },
  { key: 'down', text: '↓', label: 'Down arrow' },
  { key: 'right', text: '→', label: 'Right arrow' },
  { key: 'enter', text: '⏎', label: 'Enter' },
  { key: 'interrupt', text: '^C', label: 'Ctrl+C' },
]

// Pressing a key must leave the focus, and with it the on-screen keyboard, where it is.
const keepFocus = (event: SyntheticEvent) => event.preventDefault()

export function TerminalKeyBar({ id }: { id: string }) {
  const tx = useTx()
  const ctrl = useStore(stickyCtrl, (state) => state.armed)
  return (
    <div className="web-keys" role="toolbar" aria-label={tx('Terminal keys')} onPointerDown={keepFocus} onMouseDown={keepFocus}>
      <button type="button" aria-pressed={ctrl} onClick={() => stickyCtrl.setState({ armed: !ctrl })}>
        Ctrl
      </button>
      {KEYS.map(({ key, text, label }) => (
        <button key={key} type="button" aria-label={tx(label)} onClick={() => pressTerminalKey(id, key)}>
          {text}
        </button>
      ))}
    </div>
  )
}
