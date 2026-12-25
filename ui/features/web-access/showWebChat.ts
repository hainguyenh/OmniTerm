/**
 * A chat a browser started gets a tab in this window too: the same chat, in the background, so it
 * takes neither the pane in use nor the keyboard.
 */
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { diag } from '../../diag'
import { useTabs } from '../../ide/editor/core/controller'
import { openTab } from '../../ide/editor/core/model/tabs'
import { SESSION_KIND, sessionKey } from '../../ide/features/agents/model'
import { useAgents } from '../../ide/features/agents/store'

const WEB_CHAT_EVENT = 'omniterm://web-chat-created'
const ID_MAX = 200
/** The chat reaches this window on its own stream, a moment after or before the event. */
export const TASK_WAIT_MS = 5_000

function waitForTask(id: string): Promise<string | null> {
  return new Promise((resolve) => {
    const title = () => useAgents.getState().tasks.get(id)?.title
    const found = title()
    if (found !== undefined) return resolve(found)
    const finish = (value: string | null) => {
      clearTimeout(timer)
      stop()
      resolve(value)
    }
    const timer = setTimeout(() => finish(null), TASK_WAIT_MS)
    const stop = useAgents.subscribe(() => {
      const arrived = title()
      if (arrived !== undefined) finish(arrived)
    })
  })
}

export async function showWebChat(payload: unknown): Promise<boolean> {
  const task = typeof payload === 'object' && payload !== null ? (payload as { task?: unknown }).task : null
  if (typeof task !== 'string' || !task || task.length > ID_MAX) return false
  const title = await waitForTask(task)
  // Not a chat of the project shown here.
  if (title === null) return false
  const state = useTabs.getState()
  const key = sessionKey(task)
  if (Object.values(state.panes).some((pane) => pane.tabs.some((tab) => tab.input.key === key))) return true
  const input = { kind: SESSION_KIND, key, data: { task, title } }
  useTabs.setState(openTab(state, state.activePane, input, { activate: false, preservePreview: true }).state, true)
  return true
}

/** Listens in the main window only, so one chat gets one tab. */
export function listenForWebChats(): () => void {
  if (getCurrentWindow().label !== 'main') return () => {}
  const listening = listen<unknown>(WEB_CHAT_EVENT, (event) => {
    showWebChat(event.payload).catch((error: unknown) => diag.error('[web-access] could not show a chat', error))
  }).catch((error: unknown) => {
    diag.error('[web-access] could not listen for chats', error)
    return () => {}
  })
  return () => void listening.then((unlisten) => unlisten())
}
