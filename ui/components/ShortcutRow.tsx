import type { ReactNode } from 'react'

import { Button } from '../ide/ui'

import { KeycapCombo } from './Keycap'

interface ShortcutRowProps {
  label: string
  description?: string
  descriptionTestId?: string
  binding: string
  recording: boolean
  /** The record button's text while it is not recording. */
  recordLabel: string
  recordTooltip?: string
  /** A switched-off shortcut is dimmed. */
  dimmed?: boolean
  onRecord: () => void
  /** Controls after the record button. */
  children?: ReactNode
}

/** One shortcut on a Settings page: its name, its keys and the button that records new ones. */
export function ShortcutRow({
  label,
  description,
  descriptionTestId,
  binding,
  recording,
  recordLabel,
  recordTooltip,
  dimmed = false,
  onRecord,
  children,
}: ShortcutRowProps) {
  const dim = dimmed ? 'opacity-50' : ''
  return (
    <div className="flex items-center justify-between gap-3 rounded-[var(--radius-row)] px-2 py-1.5 hover:bg-[var(--bg-hover)]">
      <div className={`flex min-w-0 flex-col gap-0.5 ${dim}`}>
        <span className="text-[var(--fg)]">{label}</span>
        {description && (
          <span className="text-[length:var(--fs-small)] leading-snug text-[var(--fg-subtle)]" data-testid={descriptionTestId}>
            {description}
          </span>
        )}
      </div>
      <div className="flex flex-shrink-0 items-center gap-2">
        {!recording && binding !== 'None' && <span className={dim}><KeycapCombo shortcut={binding} /></span>}
        <Button size="small" variant={recording ? 'primary' : 'secondary'} title={recordTooltip} onClick={onRecord}>
          {recording ? 'Recording…' : recordLabel}
        </Button>
        {children}
      </div>
    </div>
  )
}

/** The page's explanation with its Reset button. */
export function ShortcutsHeader({ children, resetTooltip, onReset }: {
  children: ReactNode
  resetTooltip: string
  onReset: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-[length:var(--fs-small)] leading-relaxed text-[var(--fg-subtle)]">{children}</p>
      <Button size="small" icon="revert" title={resetTooltip} onClick={onReset}>Reset</Button>
    </div>
  )
}
