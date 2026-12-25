import type { ReactNode } from 'react'

import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { Button, Kbd } from '../ide/ui'
import { parseShortcutKeys } from '../utils/shortcutFormatting'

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
  const dim = dimmed ? styles.dimmed : ''
  return (
    <div className={styles.shortcut}>
      <div className={`${styles.shortcutText} ${dim}`}>
        <span>{label}</span>
        {description && (
          <span className={styles.note} data-testid={descriptionTestId}>
            {description}
          </span>
        )}
      </div>
      <div className={styles.inline}>
        {!recording && binding !== 'None' && (
          <span className={`${styles.keys} ${dim}`}>
            {parseShortcutKeys(binding).map((key, index) => <Kbd key={index}>{index > 0 ? `+ ${key}` : key}</Kbd>)}
          </span>
        )}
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
    <div className={styles.inline}>
      <p className={`${styles.note} ${styles.grow}`}>{children}</p>
      <Button size="small" icon="revert" title={resetTooltip} onClick={onReset}>Reset</Button>
    </div>
  )
}
