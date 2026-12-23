/** OmniTerm's settings as the browser may read them, and this browser's own theme choice. */
import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'

import { diag } from '../diag'
import { useThemeOverride } from '../ide/workbench/theme'
import { isThemeChoiceId } from '../ide/platform/themes'
import { toggleThemeMode, useUnifiedTheme } from '../platform/theme/unifiedTheme'

const THEME_KEY = 'omniterm.web.theme'

export interface WebSettings {
  fontSize?: number
  terminalLook?: unknown
  themeId?: string
  darkMode?: boolean
}

export const useWebSettings = create<{ settings: WebSettings | null }>(() => ({ settings: null }))

/** `value` with only the fields of the expected kind. */
export function parseWebSettings(value: unknown): WebSettings {
  if (typeof value !== 'object' || value === null) return {}
  const { fontSize, terminalLook, themeId, darkMode } = value as Record<string, unknown>
  return {
    fontSize: typeof fontSize === 'number' && fontSize >= 6 && fontSize <= 72 ? fontSize : undefined,
    terminalLook,
    themeId: typeof themeId === 'string' ? themeId : undefined,
    darkMode: typeof darkMode === 'boolean' ? darkMode : undefined,
  }
}

export async function loadWebSettings(): Promise<void> {
  try {
    useWebSettings.setState({ settings: parseWebSettings(await invoke('get_settings')) })
  } catch (error) {
    diag.warn('[web] could not read the settings', error)
  }
}

const storage = (): Storage | null => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** The theme this browser chose earlier stays its own. */
export function restoreWebTheme(): void {
  const saved = storage()?.getItem(THEME_KEY)
  if (isThemeChoiceId(saved)) useThemeOverride.setState({ theme: saved })
}

export async function toggleWebTheme(): Promise<void> {
  await toggleThemeMode()
  const { choice } = useUnifiedTheme.getState()
  storage()?.setItem(THEME_KEY, choice)
}
