/** The names the user gave to terminals, shared with the browsers signed in to Web Access. */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { create } from 'zustand'

import { diag } from '../../diag'
import { tx } from '../../ide/platform/i18n'
import { promptInput } from '../../ide/workbench/inputDialogs'

export const SESSION_NAMES_EVENT = 'session-names:changed'

export const useSessionNames = create<{ names: Readonly<Record<string, string>> }>()(() => ({ names: {} }))

export const sessionNameOf = (id: string | null | undefined): string | null =>
  (id && useSessionNames.getState().names[id]) || null

function apply(value: unknown): void {
  if (typeof value !== 'object' || value === null) return
  const names = Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  useSessionNames.setState({ names })
}

/** Loads the names and follows changes, whoever makes them. */
export function followSessionNames(): () => void {
  let changed = false
  const listening = listen<unknown>(SESSION_NAMES_EVENT, (event) => {
    changed = true
    apply(event.payload)
  })
  listening
    .then(() => invoke<unknown>('session_names'))
    .then((names) => {
      // A change that came in meanwhile is newer.
      if (!changed) apply(names)
    })
    .catch((error: unknown) => diag.error('[sessions] could not read the session names', error))
  return () => void listening.then((unlisten) => unlisten()).catch(() => {})
}

/** Asks for a name; an empty one gives the terminal its own name back. True once it was changed. */
export async function renameSession(id: string, current: string): Promise<boolean> {
  const name = await promptInput({
    title: 'Rename Session',
    label: 'Name',
    initial: current,
    okLabel: 'Rename',
    hint: tx('Leave it empty to use the original name.'),
    validate: () => null,
    submit: async (value) => {
      // Saving a name the terminal gave itself would stop it from changing with the terminal.
      if (value === current) return null
      try {
        await invoke('session_rename', { id, name: value })
        return null
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    },
  })
  return name !== null
}
