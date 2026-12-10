/**
 * @vitest-environment jsdom
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppearanceMenu from '../components/AppearanceMenu'
import { useProject } from '../ide/platform/project'
import { themeGroups } from '../ide/platform/themes'
import { useThemeOverride } from '../ide/workbench/theme'
import { omniChoiceId } from '../platform/theme/choice'
import { installUnifiedTheme, setOmniThemes, useUnifiedTheme } from '../platform/theme/unifiedTheme'
import { TOKYO_NIGHT, type AppTheme } from '../themes'
import { isSquareTheme, themeCssVars } from '../utils/themeVars'

import terminalPaper from '../../src-tauri/builtinThemes/terminalPaper.json'

vi.mock('../ide/platform/ipc', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isTauri: () => false,
}))

const TLR = terminalPaper as AppTheme
const BUILTIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src-tauri/builtinThemes')

describe('TLR built-in theme', () => {
  it('ships as terminal-paper named TLR and resolves its accent in both modes', () => {
    expect(TLR.id).toBe('terminal-paper')
    expect(TLR.name).toBe('TLR')
    expect(themeCssVars(TLR, 'dark')['--theme-accent']).toBe('#D5A45F')
    expect(themeCssVars(TLR, 'light')['--theme-accent']).toBe('#A96F28')
  })

  it('paints a distinct graphite dark and paper light surface', () => {
    const dark = themeCssVars(TLR, 'dark')
    const light = themeCssVars(TLR, 'light')
    expect(dark['--theme-bg']).toBe('#242321')
    expect(dark['--theme-sidebar-bg']).toBe('#171716')
    expect(light['--theme-bg']).toBe('#E9E5DD')
    expect(light['--theme-fg']).toBe('#171716')
    expect(light['--theme-border']).toBe('rgba(23, 23, 22, 0.16)')
    expect(light['--theme-font-mono']).toContain('JetBrains Mono')
  })

  it('is a square theme', () => {
    expect(isSquareTheme(TLR)).toBe(true)
  })

  it('is one of the shipped theme files and the retired themes stay gone', () => {
    const entries = fs
      .readdirSync(BUILTIN_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => JSON.parse(fs.readFileSync(path.join(BUILTIN_DIR, name), 'utf8')) as { id: string; name: string })
    expect(entries.some((entry) => entry.id === 'terminal-paper')).toBe(true)
    expect(entries.some((entry) => /clickhouse|click.house|volt.agent|^compact$/i.test(`${entry.id} ${entry.name}`))).toBe(false)
  })
})

describe('TLR in the theme pickers', () => {
  let off: () => void
  beforeEach(() => {
    useThemeOverride.setState({ theme: null })
    off = installUnifiedTheme(() => 'dark')
    setOmniThemes([TOKYO_NIGHT, TLR])
  })
  afterEach(() => {
    off()
    useProject.setState({ settings: null })
    document.getElementById('omniterm-theme-palette')?.remove()
    document.documentElement.removeAttribute('data-color-theme')
    document.documentElement.removeAttribute('data-omni-theme-kind')
  })

  it('is offered in both modes under the TLR label', () => {
    const offered = themeGroups().flatMap((group) => group.themes)
    expect(offered.find((t) => t.id === omniChoiceId('terminal-paper', 'dark'))?.label).toBe('TLR (Dark)')
    expect(offered.find((t) => t.id === omniChoiceId('terminal-paper', 'light'))?.label).toBe('TLR (Light)')
  })

  it.each([
    ['dark', '#242321', '#D5A45F'],
    ['light', '#E9E5DD', '#A96F28'],
  ] as const)('applies in %s mode', (mode, background, accent) => {
    useProject.setState({ settings: { appearance: { theme: omniChoiceId('terminal-paper', mode) } } as never })
    const root = document.documentElement
    expect(root.dataset.theme).toBe(mode)
    expect(root.style.getPropertyValue('--theme-bg')).toBe(background)
    expect(root.style.getPropertyValue('--theme-accent')).toBe(accent)
    expect(root.classList.contains('theme-square')).toBe(true)
    expect(useUnifiedTheme.getState()).toMatchObject({ themeId: 'terminal-paper', mode })
  })
})

describe('TLR in the appearance menu', () => {
  it('lists TLR with the scroll icon', () => {
    render(
      <AppearanceMenu
        themes={[TOKYO_NIGHT, TLR]}
        themeId={TLR.id}
        fontSize={14}
        darkMode
        scopeLabel="active terminal"
        onThemeApply={vi.fn()}
        onFontSizeChange={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Appearance — theme & font size' }))
    const row = screen.getByText('TLR').closest('button')
    expect(row?.querySelector('svg.lucide-scroll-text')).not.toBeNull()
  })
})
