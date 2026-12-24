import { useEffect, useState } from 'react'

import { DEFAULT_SHORTCUTS, shortcutLabels } from '../../components/mainLayoutShared'
import { ShortcutRow, ShortcutsHeader } from '../../components/ShortcutRow'
import { Section } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { SHORTCUT_DESCRIPTIONS } from '../../shortcutHelp'

import { comboFromKeyEvent } from './keyCombo'
import { useAppSettings } from './useAppSettings'
import { useDialogHost } from './useDialogHost'

const isReserved = (combo: string) => ['ctrl+r', 'ctrl+f5'].includes(combo.toLowerCase())

/** Settings › Keymap › OmniTerm Shortcuts: record a binding for each OmniTerm command. */
export function ShortcutsPage() {
  const { appSettings, patch } = useAppSettings()
  const { showAlert, host } = useDialogHost()
  const [recording, setRecording] = useState<keyof ShortcutBindings | null>(null)
  const shortcuts = appSettings?.shortcuts

  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const combo = comboFromKeyEvent(e)
      if (!combo) return
      if (isReserved(combo)) {
        void showAlert('Ctrl+R and Ctrl+F5 are native Chromium shortcuts and cannot be changed.', { title: 'Reserved Shortcut', tone: 'warning' })
      } else {
        patch({ shortcuts: { ...DEFAULT_SHORTCUTS, ...shortcuts, [recording]: combo } })
      }
      setRecording(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, shortcuts, patch, showAlert])

  if (!appSettings) return null
  return (
    <div className={styles.page}>
      <ShortcutsHeader
        resetTooltip="Reset all shortcuts to default bindings"
        onReset={() => patch({ shortcuts: { ...DEFAULT_SHORTCUTS } })}
      >
        Click a binding to record a new shortcut. Modifiers combine automatically.
      </ShortcutsHeader>
      <Section title="Shortcuts">
        {(Object.keys(shortcutLabels) as Array<keyof ShortcutBindings>).map((key) => (
          <ShortcutRow
            key={key}
            label={shortcutLabels[key]}
            description={SHORTCUT_DESCRIPTIONS[key]}
            descriptionTestId={`shortcut-description-${key}`}
            binding={shortcuts?.[key] ?? DEFAULT_SHORTCUTS[key] ?? 'None'}
            recording={recording === key}
            recordLabel="Edit"
            onRecord={() => setRecording(recording === key ? null : key)}
          />
        ))}
      </Section>
      {host}
    </div>
  )
}
