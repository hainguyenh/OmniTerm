import { useTx } from '../ide/platform/i18n'
import { IconButton, tooltipAttrs } from '../ide/ui'
import { folderName } from '../workbench/sessions/sessionTabTitle'

import styles from './SessionRow.module.css'

export type RowStatus = 'working' | 'waiting' | 'done'

const STATUS_TEXT: Record<RowStatus, string> = { working: 'Working', waiting: 'Waiting for you', done: 'Done' }

/** A chat or terminal of the Sessions screen: what it is, the folder it works in, and its status. */
export function SessionRow({ title, folder, detail, status, open, rename }: {
  title: string
  /** The whole path; the row shows its last part. */
  folder: string | null | undefined
  detail: string
  status: RowStatus
  open: () => void
  /** Absent when this browser may not rename it. */
  rename?: () => void
}) {
  const tx = useTx()
  return (
    <li className={styles.item}>
      <button type="button" className={`web-row ${styles.open}`} onClick={open}>
        <span className="web-row-text">
          <span className="web-row-title">{title}</span>
          <span className="web-row-detail">
            {folder && <span {...tooltipAttrs(folder, undefined, true)}>{folderName(folder) ?? folder}</span>}
            {folder && ' · '}
            {detail}
          </span>
        </span>
        <span className="web-status" data-status={status}>
          {tx(STATUS_TEXT[status])}
        </span>
      </button>
      {rename && <IconButton icon="edit" title="Rename…" className={styles.rename} onClick={rename} />}
    </li>
  )
}
