import React, { useEffect, useState } from 'react'

import { Toggle } from '../ide/ui'

import { ShortcutRow, ShortcutsHeader } from './ShortcutRow'
import {
  DEFAULT_EDITOR_SHORTCUTS,
  EDITOR_SHORTCUT_DESCRIPTIONS,
  FOLD_SHORTCUT_KEYS,
  NAV_SHORTCUT_KEYS,
  editorShortcutLabels,
  resolveDisabledEditorShortcuts,
  resolveEditorShortcuts,
  type EditorShortcutBindings,
} from './editor/editorShortcuts'

export interface EditorShortcutsSettingsProps {
  appSettings: AppSettings
  setAppSettings: (settings: AppSettings) => void
  showAlert?: (message: string, options?: { title?: string; tone?: 'warning' | 'error' | 'info' }) => void
}

export const EditorShortcutsSettings: React.FC<EditorShortcutsSettingsProps> = ({
  appSettings,
  setAppSettings,
  showAlert,
}) => {
  const [recordingKey, setRecordingKey] = useState<keyof EditorShortcutBindings | null>(null)

  const currentShortcuts = resolveEditorShortcuts(appSettings.editorShortcuts)
  const disabledShortcuts = resolveDisabledEditorShortcuts(appSettings.editorShortcutsDisabled)

  // Reset restores the default bindings and switches every shortcut back on.
  const handleReset = () => {
    const nextSettings = {
      ...appSettings,
      editorShortcuts: { ...DEFAULT_EDITOR_SHORTCUTS },
      editorShortcutsDisabled: [],
    }
    setAppSettings(nextSettings)
    void window.omnitermAPI.settings.save({
      editorShortcuts: { ...DEFAULT_EDITOR_SHORTCUTS },
      editorShortcutsDisabled: [],
    })
  }

  // Switching a shortcut off keeps its binding, so switching it back on restores the user's choice.
  const toggleShortcut = (key: keyof EditorShortcutBindings) => {
    const next = disabledShortcuts.has(key)
      ? [...disabledShortcuts].filter((k) => k !== key)
      : [...disabledShortcuts, key]
    setAppSettings({ ...appSettings, editorShortcutsDisabled: next })
    void window.omnitermAPI.settings.save({ editorShortcutsDisabled: next })
  }

  useEffect(() => {
    if (!recordingKey) return

    const handleRecordKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()

      if (e.key === 'Escape') {
        setRecordingKey(null)
        return
      }

      const lowerKey = e.key.toLowerCase()
      if (['control', 'shift', 'alt', 'meta'].includes(lowerKey)) {
        return
      }

      const parts: string[] = []
      if (e.ctrlKey || e.metaKey) parts.push('Ctrl')
      if (e.shiftKey) parts.push('Shift')
      if (e.altKey) parts.push('Alt')

      let keyName = e.key
      if (keyName === ' ') keyName = 'Space'
      if (keyName.length === 1) keyName = keyName.toUpperCase()
      parts.push(keyName)

      const combo = parts.join('+')
      const lowerCombo = combo.toLowerCase()

      if (lowerCombo === 'ctrl+r' || lowerCombo === 'ctrl+f5') {
        showAlert?.('Ctrl+R and Ctrl+F5 are native Chromium shortcuts and cannot be changed.', {
          title: 'Reserved Shortcut',
          tone: 'warning',
        })
        setRecordingKey(null)
        return
      }

      const updated = {
        ...currentShortcuts,
        [recordingKey]: combo,
      }
      const nextSettings = {
        ...appSettings,
        editorShortcuts: updated,
      }
      setAppSettings(nextSettings)
      void window.omnitermAPI.settings.save(nextSettings)
      setRecordingKey(null)
    }

    window.addEventListener('keydown', handleRecordKey, true)
    return () => {
      window.removeEventListener('keydown', handleRecordKey, true)
    }
  }, [recordingKey, appSettings, currentShortcuts, setAppSettings, showAlert])

  const renderShortcutRow = (key: keyof EditorShortcutBindings) => {
    const label = editorShortcutLabels[key]
    const binding = currentShortcuts[key] ?? DEFAULT_EDITOR_SHORTCUTS[key] ?? 'None'
    const isRecording = recordingKey === key
    const enabled = !disabledShortcuts.has(key)
    return (
      <ShortcutRow
        key={key}
        label={label}
        description={EDITOR_SHORTCUT_DESCRIPTIONS[key]}
        descriptionTestId={`editor-shortcut-description-${key}`}
        binding={binding}
        recording={isRecording}
        recordLabel={binding}
        recordTooltip={isRecording ? 'Press keys or Esc to cancel' : 'Click to record new shortcut'}
        dimmed={!enabled}
        onRecord={() => setRecordingKey(isRecording ? null : key)}
      >
        <Toggle aria-label={`${enabled ? 'Disable' : 'Enable'} ${label}`} checked={enabled} onChange={() => toggleShortcut(key)} />
      </ShortcutRow>
    )
  }

  const renderGroup = (title: string, keys: ReadonlyArray<keyof EditorShortcutBindings>) => (
    <section aria-label={title}>
      <h4 className="mb-1 border-b border-[var(--border)] pb-1 font-semibold text-[var(--fg-strong)]">{title}</h4>
      {keys.map(renderShortcutRow)}
    </section>
  )

  return (
    <div className="flex flex-col gap-4 p-4">
      <h3 className="font-semibold text-[var(--fg-strong)]">Editor Shortcuts</h3>
      <ShortcutsHeader resetTooltip="Reset editor shortcuts to defaults" onReset={handleReset}>
        Configure hotkeys for code folding, search, and navigation in the editor. Switch a hotkey off
        to stop it from firing.
      </ShortcutsHeader>
      {renderGroup('Code Folding', FOLD_SHORTCUT_KEYS)}
      {renderGroup('Search & Navigation', NAV_SHORTCUT_KEYS)}
    </div>
  )
}

export default EditorShortcutsSettings
