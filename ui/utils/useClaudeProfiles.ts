import { useEffect } from 'react'

import { create } from 'zustand'

import { scanAgentProfiles } from '../features/agent-quota/agentQuotaAPI'

import { claudeProfileChoices, DEFAULT_CLAUDE_CHOICE, type ClaudeProfileChoice } from './sessionQuickStart'

interface ClaudeProfileState {
  choices: ClaudeProfileChoice[]
  /** A scan has answered: `choices` is what is on this machine, not the placeholder default. */
  scanned: boolean
}

const useClaudeProfileStore = create<ClaudeProfileState>(() => ({ choices: [DEFAULT_CLAUDE_CHOICE], scanned: false }))

/** How long a menu opened before the first scan answered waits for it. */
const FIRST_SCAN_WAIT_MS = 600

let scanning: Promise<void> | null = null

/**
 * Scans the machine's Claude profiles and keeps the result for the menus that offer them. Calls
 * while a scan runs share it. A scan that fails keeps the last list: a hiccup must not take the
 * profiles out of the menus.
 */
export function refreshClaudeProfiles(): Promise<void> {
  scanning ??= scanAgentProfiles()
    .then(
      (profiles) => {
        useClaudeProfileStore.setState({ choices: claudeProfileChoices(profiles), scanned: true })
      },
      () => undefined,
    )
    .finally(() => {
      scanning = null
    })
  return scanning
}

/** The profiles found by the last scan. */
export const currentClaudeProfiles = (): ClaudeProfileChoice[] => useClaudeProfileStore.getState().choices

/**
 * The profiles for a menu about to open. Once a scan has answered, the menu opens at once with its
 * result and a fresh scan runs for next time; before that (just after start-up) it waits briefly for
 * the first scan, so the menu does not show the default alone.
 */
export async function claudeProfilesForMenu(waitMs = FIRST_SCAN_WAIT_MS): Promise<ClaudeProfileChoice[]> {
  const scan = refreshClaudeProfiles()
  if (!useClaudeProfileStore.getState().scanned) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([scan, new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs)
    })])
    clearTimeout(timer)
  }
  return currentClaudeProfiles()
}

/** The profiles as a hook; scans on mount or when a caller starts offering Claude choices. */
export function useClaudeProfiles(enabled = true): readonly ClaudeProfileChoice[] {
  const choices = useClaudeProfileStore((state) => state.choices)
  useEffect(() => {
    if (enabled) void refreshClaudeProfiles()
  }, [enabled])
  return choices
}

export function resetClaudeProfilesForTests(): void {
  scanning = null
  useClaudeProfileStore.setState({ choices: [DEFAULT_CLAUDE_CHOICE], scanned: false })
}
