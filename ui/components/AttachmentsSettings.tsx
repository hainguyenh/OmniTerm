import { useCallback, useEffect, useState } from 'react'
import { FolderOpen, Trash2 } from 'lucide-react'

import { FormGroup, Row, Section } from '../ide/features/settings/components/Form'
import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { Button, IconButton, Input } from '../ide/ui'
import { formatBytes, type AttachmentClearReport, type AttachmentListing } from '../utils/attachmentTypes'
import { LARGE_PASTE_MAX_CHARS, LARGE_PASTE_MIN_CHARS, resolveLargePaste, type LargePasteThresholds } from '../utils/largeTextPaste'

/**
 * One threshold as a number field. The draft is only committed on blur or Enter, so typing
 * "5000" does not save 5, 50 and 500 on the way — and a value out of range is clamped then.
 */
function ThresholdField({ id, label, value, onCommit }: { id: string; label: string; value: number; onCommit: (chars: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const chars = Number(draft)
    if (Number.isFinite(chars) && draft.trim() !== '') onCommit(chars)
    else setDraft(String(value))
  }
  return (
    <Row label={label} htmlFor={id} stacked className={styles.wrapLabel}>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={LARGE_PASTE_MIN_CHARS}
        max={LARGE_PASTE_MAX_CHARS}
        step={100}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') commit() }}
        className={styles.number}
      />
    </Row>
  )
}

const summaryOf = (listing: AttachmentListing) => ({
  count: listing.files.length,
  bytes: listing.files.reduce((total, file) => total + file.size, 0),
})

const resultText = ({ removed, bytes, failed }: AttachmentClearReport): string =>
  `Deleted ${removed} file${removed === 1 ? '' : 's'} (${formatBytes(bytes)}).${failed > 0 ? ` ${failed} still in use were kept.` : ''}`

export interface AttachmentsSettingsProps {
  /** The persisted `largePaste` setting, validated here before it is shown. */
  largePaste?: unknown
  onLargePasteChange: (largePaste: LargePasteThresholds) => void
}

/**
 * Settings → General → Attachments: when a large text paste into an agent pane becomes a document,
 * how much the images and files pasted or dropped into agent panes take on disk, a way to review
 * them in Explorer, and a confirmed "Clear all". Agents only read an attachment when it is sent, so
 * clearing never affects a running session's history.
 */
export default function AttachmentsSettings({ largePaste, onLargePasteChange }: AttachmentsSettingsProps) {
  const thresholds = resolveLargePaste(largePaste)
  const [listing, setListing] = useState<AttachmentListing | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setListing(await window.omnitermAPI.attachments.list())
    } catch {
      setListing({ dir: '', files: [] })
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const clearAll = async () => {
    setConfirming(false)
    try {
      setResult(resultText(await window.omnitermAPI.attachments.clear()))
    } catch {
      setResult('Could not clear the attachments folder.')
    }
    await refresh()
  }

  const summary = listing ? summaryOf(listing) : null
  return (
    <Section title="Attachments">
      <div className={styles.stack}>
        <p className={styles.note}>
          Images, files, and large text pasted or dropped into an AI agent pane are stored here so the agent can read them.
        </p>
        <div role="group" aria-label="Large text paste">
          <FormGroup>
            <ThresholdField
              id="large-paste-prompt"
              label="Ask to attach pasted text from (characters)"
              value={thresholds.promptChars}
              onCommit={(promptChars) => onLargePasteChange(resolveLargePaste({ ...thresholds, promptChars }))}
            />
            <ThresholdField
              id="large-paste-attach"
              label="Attach as a document without asking above (characters)"
              value={thresholds.attachChars}
              onCommit={(attachChars) => onLargePasteChange(resolveLargePaste({ ...thresholds, attachChars }))}
            />
            <p className={styles.note}>
              Shorter pastes go straight into the agent&apos;s prompt. Set both to the same number to never be asked.
            </p>
          </FormGroup>
        </div>
        <div className={styles.inline}>
          <span className={styles.grow} data-testid="attachments-summary">
            {summary ? `${summary.count} file${summary.count === 1 ? '' : 's'} · ${formatBytes(summary.bytes)} stored` : 'Checking…'}
          </span>
          <IconButton icon="refresh" title="Refresh attachments summary" onClick={() => void refresh()} />
          <Button size="small" disabled={!listing?.dir} onClick={() => listing?.dir && void window.omnitermAPI.app.openInSystem(listing.dir)}>
            <FolderOpen className={styles.icon} aria-hidden="true" /> Open folder
          </Button>
          <Button size="small" disabled={!summary || summary.count === 0} onClick={() => { setResult(null); setConfirming(true) }}>
            <Trash2 className={styles.icon} aria-hidden="true" /> Clear all…
          </Button>
        </div>
        {confirming && summary && (
          <div className={`${styles.box} ${styles.inline}`} role="alertdialog" aria-label="Confirm clearing attachments">
            <span className={styles.grow}>
              Delete {summary.count} file{summary.count === 1 ? '' : 's'} ({formatBytes(summary.bytes)})? Agents that still refer to them by path will not find them.
            </span>
            <Button size="small" className={styles.danger} onClick={() => void clearAll()}>Delete</Button>
            <Button size="small" onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        )}
        {result && <span role="status" className={styles.note}>{result}</span>}
      </div>
    </Section>
  )
}
