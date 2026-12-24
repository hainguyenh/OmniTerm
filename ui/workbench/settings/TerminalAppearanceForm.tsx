import { useRef, useState } from 'react'

import { Row, Section, Select } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Button, Checkbox } from '../../ide/ui'
import { CUSTOM_PREFIX, findColorScheme } from '../../terminal/colorSchemes'
import {
  importItermScheme,
  parseTerminalLook,
  removeCustomScheme,
  type TerminalLookSettings,
} from '../../terminal/terminalLook'
import type { TerminalTheme } from '../../themes'

import { contrastOptions, schemeOptions } from './terminalAppearanceOptions'

const SWATCH_KEYS = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
] as const

function Swatches({ colors }: { colors: TerminalTheme }) {
  return (
    <span
      className={styles.swatches}
      style={{ background: colors.background }}
      aria-hidden="true"
    >
      {SWATCH_KEYS.map(key => (
        <span key={key} className={styles.swatch} style={{ background: colors[key] }} />
      ))}
    </span>
  )
}

function SchemeRow({ label, value, look, onSelect, onRemove }: {
  label: string
  value: string
  look: TerminalLookSettings
  onSelect: (id: string) => void
  onRemove: (id: string) => void
}) {
  const scheme = findColorScheme(value, look.customSchemes)
  return (
    <Row label={label}>
      <Select aria-label={label} value={value} options={schemeOptions(look)} onChange={onSelect} />
      {scheme && <Swatches colors={scheme.colors} />}
      {value.startsWith(CUSTOM_PREFIX) && (
        <Button size="small" variant="ghost" onClick={() => onRemove(value)}>Remove</Button>
      )}
    </Row>
  )
}

/**
 * Settings › Terminal, Appearance: the color scheme per app mode (presets or imported `.itermcolors`
 * files, like iTerm2's color presets), minimum contrast, bold-as-bright, and output coloring. Saves
 * at once; open panes follow on the settings broadcast.
 */
export function TerminalAppearanceForm({ value, smartColors, onChange, onSmartColorsChange }: {
  value: unknown
  smartColors: boolean
  onChange: (next: TerminalLookSettings) => void
  onSmartColorsChange: (next: boolean) => void
}) {
  const look = parseTerminalLook(value)
  const set = (fields: Partial<TerminalLookSettings>) => onChange({ ...look, ...fields })
  const fileInput = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState<string | null>(null)

  const importFile = async (file: File) => {
    const next = importItermScheme(look, file.name, await file.text())
    setImportError(next ? null : `${file.name} is not an iTerm2 color preset.`)
    if (next) onChange(next)
  }

  return (
    <div className={styles.page}>
      <Section title="Color schemes">
        <SchemeRow
          label="Scheme (dark mode)"
          value={look.darkScheme}
          look={look}
          onSelect={(darkScheme) => set({ darkScheme })}
          onRemove={(id) => onChange(removeCustomScheme(look, id))}
        />
        <SchemeRow
          label="Scheme (light mode)"
          value={look.lightScheme}
          look={look}
          onSelect={(lightScheme) => set({ lightScheme })}
          onRemove={(id) => onChange(removeCustomScheme(look, id))}
        />
        <Row label="Import">
          <Button size="small" onClick={() => fileInput.current?.click()}>Import .itermcolors…</Button>
          <input
            ref={fileInput}
            type="file"
            accept=".itermcolors,application/xml,text/xml"
            className="hidden"
            aria-label="iTerm2 color preset file"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void importFile(file)
            }}
          />
          {importError && <span role="alert" className={styles.error}>{importError}</span>}
        </Row>
        <Row label="Minimum contrast">
          <Select
            aria-label="Minimum contrast"
            value={String(look.minContrast)}
            options={contrastOptions(look)}
            onChange={(v) => set({ minContrast: v === 'auto' ? 'auto' : Number(v) })}
          />
        </Row>
        <Row label="Text">
          <Checkbox
            checked={look.boldBright}
            onChange={(boldBright) => set({ boldBright })}
            label="Draw bold text in bright colors"
          />
        </Row>
        <Row label="Program colors">
          <Checkbox
            checked={look.themeColors}
            onChange={(themeColors) => set({ themeColors })}
            label="Draw agents' and programs' RGB colors with the scheme's colors"
          />
        </Row>
        <Row label="Links">
          <Checkbox
            checked={look.linkColors}
            onChange={(linkColors) => set({ linkColors })}
            label="Color URLs and file paths in output"
          />
        </Row>
        <Row label="Smart colors">
          <Checkbox
            checked={smartColors}
            onChange={onSmartColorsChange}
            label="Also color errors, warnings, numbers, quoted strings and IP addresses"
          />
        </Row>
      </Section>
    </div>
  )
}
