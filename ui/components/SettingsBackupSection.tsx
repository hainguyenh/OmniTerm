import { useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'

import { Section } from '../ide/features/settings/components/Form'
import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { Button } from '../ide/ui'
import type { UseDialogReturn } from '../hooks/useDialog'

interface SettingsBackupSectionProps {
  showAlert?: UseDialogReturn['showAlert']
}

export default function SettingsBackupSection({ showAlert }: SettingsBackupSectionProps) {
  const importInputRef = useRef<HTMLInputElement>(null)
  const [pendingImport, setPendingImport] = useState<SettingsTransferEnvelope | null>(null)

  const notify = async (message: string, options?: { title?: string; tone?: 'error' }) => {
    if (showAlert) await showAlert(message, options)
  }

  /** Backend builds the complete settings envelope. */
  const handleExport = async () => {
    try {
      const envelope = await window.omnitermAPI.settings.exportAll()
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `omniterm-settings-${new Date().toISOString().slice(0, 10)}.json`
      anchor.click()
      URL.revokeObjectURL(url)
      await notify('Settings exported.')
    } catch (error) {
      await notify(`Export failed: ${error instanceof Error ? error.message : String(error)}`, { tone: 'error' })
    }
  }

  /**
   * Validate client-side, then hand the envelope to the backend once the user picks a strategy.
   */
  const acceptImportFile = async (file: File | undefined) => {
    if (!file) return
    try {
      setPendingImport(JSON.parse(await file.text()) as SettingsTransferEnvelope)
    } catch {
      await notify('Import failed: not a valid JSON settings backup.', { tone: 'error' })
    }
  }

  const runImport = async (strategy: 'merge' | 'replace') => {
    if (!pendingImport) return
    try {
      const report = await window.omnitermAPI.settings.importAll(pendingImport, strategy)
      const counts = Object.entries(report.imported).map(([k, n]) => `${k}: ${n}`).join(', ') || 'nothing'
      await notify(`Settings imported (${strategy}) — ${counts}.`)
    } catch (error) {
      await notify(`Export failed: ${error instanceof Error ? error.message : String(error)}`, { tone: 'error' })
    } finally {
      setPendingImport(null)
    }
  }

  return (
    <Section title="Backup & restore">
      <div className={styles.stack}>
        <p className={styles.note}>
          Export or import app settings, connections, themes, and workspaces as one JSON file.
          Connection credentials are never stored, so none are ever exported.
        </p>
        <div className={styles.inline}>
          <Button size="small" onClick={() => void handleExport()}>
            <Download className={styles.icon} aria-hidden="true" /> Export settings
          </Button>
          <Button size="small" onClick={() => importInputRef.current?.click()}>
            <Upload className={styles.icon} aria-hidden="true" /> Import settings
          </Button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              void acceptImportFile(file)
            }}
          />
        </div>
        {pendingImport && (
          <div className={`${styles.box} ${styles.inline}`}>
            <span className={`${styles.grow} ${styles.ellipsis}`}>
              Import “{pendingImport.exportedAt || 'backup'}”?
            </span>
            <Button size="small" onClick={() => void runImport('merge')}>Merge</Button>
            <Button size="small" className={styles.danger} onClick={() => void runImport('replace')}>Replace all</Button>
            <Button size="small" onClick={() => setPendingImport(null)}>Cancel</Button>
          </div>
        )}
      </div>
    </Section>
  )
}
