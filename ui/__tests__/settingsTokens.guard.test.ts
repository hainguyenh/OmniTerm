/**
 * OmniTerm's settings page bodies are painted on the Settings dialog, which follows the IDE design
 * tokens (`ide/styles/tokens.css`). The `--theme-*` terminal palette variables, literal colours and
 * the theme-scaled Tailwind utilities (`rounded-lg`, `p-4`, `text-xs`, ...) make a page look unlike
 * the IDE's pages beside it, as do unstyled native controls.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const UI_ROOT = join(__dirname, '..')
const PAGES_DIR = 'ide/features/settings/pages'

const COMPONENTS = [
  'components/AttachmentsSettings.tsx',
  'components/CustomArtSettings.tsx',
  'components/EditorShortcutsSettings.tsx',
  'components/ExcludedExtsSettings.tsx',
  'components/GeneralSettings.tsx',
  'components/PluginCard.tsx',
  'components/PluginManager.tsx',
  'components/SettingsBackupSection.tsx',
  'components/ShortcutRow.tsx',
  'components/UpdateSettings.tsx',
  'workbench/settings/OmniTermPages.tsx',
  'workbench/settings/ShortcutsPage.tsx',
  'workbench/settings/TerminalAppearanceForm.tsx',
  'workbench/settings/TerminalCtrlCForm.tsx',
  'features/agent-quota/AgentQuotaSettings.tsx',
  'features/agent-quota/AgentSettingsCard.tsx',
  'features/agent-quota/ClaudeBridgeSettings.tsx',
  'features/agent-quota/LoadingArtSettings.tsx',
  'features/agent-quota/QuotaLinesSettings.tsx',
  'features/agent-quota/QuotaMasterSwitch.tsx',
  'features/agent-quota/QuotaSummaryForm.tsx',
  'features/agent-quota/settingsControls.tsx',
]

const STYLESHEETS = readdirSync(join(UI_ROOT, PAGES_DIR))
  .filter((name) => name.endsWith('.module.css'))
  .map((name) => `${PAGES_DIR}/${name}`)

/** IDE page components set some of their stylesheets' properties at runtime. */
const PAGE_COMPONENTS = readdirSync(join(UI_ROOT, PAGES_DIR))
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => `${PAGES_DIR}/${name}`)

const read = (path: string) => readFileSync(join(UI_ROOT, path), 'utf8')

/** `file:line: text` for every line of `files` that matches `pattern`. */
function offenders(files: readonly string[], pattern: RegExp): string[] {
  return files.flatMap((file) =>
    read(file)
      .split('\n')
      .flatMap((line, index) => (pattern.test(line) ? [`${file}:${index + 1}: ${line.trim()}`] : [])),
  )
}

const ALL = [...COMPONENTS, ...STYLESHEETS]

describe('settings page tokens', () => {
  it('uses no terminal palette variable or theme-* utility', () => {
    expect(offenders(ALL, /--theme-|(?<![\w-])(?:bg|text|border|accent|ring|divide|from|to)-theme-/)).toEqual([])
  })

  it('has no literal or fixed Tailwind colour', () => {
    const literal = /(?<![\w&-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\brgba?\(|\bhsla?\(/i
    const utility = /(?<![\w-])(?:bg|text|border|ring)-(?:white|black|(?:red|green|blue|yellow|gray|slate|amber|zinc)-\d+)/
    const hits = offenders(ALL, new RegExp(`${literal.source}|${utility.source}`, 'i'))
    expect(hits).toEqual([])
  })

  it('declares every custom property it reads in the IDE tokens', () => {
    const declared = new Set<string>()
    for (const file of ['ide/styles/tokens.css', ...PAGE_COMPONENTS, ...ALL]) {
      for (const match of read(file).matchAll(/(--[a-zA-Z0-9-]+)['"]?\]?\s*:/g)) declared.add(match[1])
    }
    const missing = ALL.flatMap((file) =>
      [...read(file).matchAll(/var\((--[a-zA-Z0-9-]+)/g)]
        .filter((match) => !declared.has(match[1]))
        .map((match) => `${match[1]} (${file})`),
    )
    expect(missing).toEqual([])
  })

  it('leaves radii, spacing and fonts to the stylesheets, not theme-scaled utilities', () => {
    const scaled =
      /(?<![\w-])(?:rounded(?:-(?:sm|md|lg|xl|2xl|3xl))?|[pm]-(?:2|2\.5|3|3\.5|4|5|6|8)|gap-(?:2|4|6)|text-(?:xs|sm|base|lg)|text-\[\d+(?:\.\d+)?px\]|shadow-(?:sm|md|lg|xl)|font-mono)(?![\w[(-])/
    expect(offenders(COMPONENTS.filter((file) => file.endsWith('.tsx')), new RegExp(`className.*${scaled.source}|^\\s*['"\`].*${scaled.source}`))).toEqual([])
  })

  it('draws selects, checkboxes, switches and fields with the shared controls', () => {
    const components = COMPONENTS.filter((file) => file.endsWith('.tsx'))
    expect(offenders(components, /<(?:select|textarea)\b|role="switch"/)).toEqual([])
    const nativeInputs = components.flatMap((file) =>
      [...read(file).matchAll(/<input\b[^>]*?type="([a-z-]+)"/g)]
        // A hidden file picker and the themed slider have no shared control.
        .filter((match) => match[1] !== 'file' && match[1] !== 'range')
        .map((match) => `${file}: <input type="${match[1]}">`),
    )
    expect(nativeInputs).toEqual([])
  })
})
