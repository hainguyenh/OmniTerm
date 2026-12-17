import { diag } from '../../diag'
import { useTabs } from '../../ide/editor/core/controller'
import { editorService, type EditorInput } from '../../ide/workbench/contributions'

import { parseSessionInput, sessionInput } from './sessionInput'

export const WAITING_KIND = 'omniterm.claude-chat-waiting'
const WAITING_KEY = 'claude-chat-waiting:'

function waitingInput(sessionId: string): EditorInput {
  return { kind: WAITING_KIND, key: WAITING_KEY + sessionId, data: { sessionId } }
}

/** Only a terminal id crosses the editor boundary, never a profile directory or account proof. */
export function waitingSessionId(input: EditorInput): string | null {
  if (input.kind !== WAITING_KIND || !input.key.startsWith(WAITING_KEY)) return null
  const expected = sessionInput(input.key.slice(WAITING_KEY.length))
  return parseSessionInput({ ...expected, data: input.data })
}

export function openWaitingChat(sessionId: string, pane: string): Promise<void> {
  return editorService().openInput(waitingInput(sessionId), { pane, focus: true })
}

export async function closeWaitingChat(sessionId: string): Promise<void> {
  const { key } = waitingInput(sessionId)
  if (!Object.values(useTabs.getState().panes).some((pane) => pane.tabs.some((tab) => tab.input.key === key))) return
  try {
    await editorService().closeInput?.(key)
  } catch (error) {
    diag.warn('[sessions] could not close the waiting chat view', error)
  }
}
