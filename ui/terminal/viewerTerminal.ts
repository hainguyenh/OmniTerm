/**
 * What a pane does because its session can have another viewer: the desktop and a browser share the
 * grid (sizeSharing.ts), and a browser also has a key bar and leaves the program's questions to the
 * desktop (terminalHandles.ts).
 */
import type { Terminal } from '@xterm/xterm'

import { isWeb } from '../web/webMode'
import { createSizeSharing, type SizeSharingOptions } from './sizeSharing'
import { applyStickyCtrl, registerTerminalHandle, suppressTerminalReplies } from './terminalHandles'

export function createViewerTerminal(options: Omit<SizeSharingOptions, 'term'> & { term: Terminal }) {
  const { id, term } = options
  const web = isWeb()
  const sharing = createSizeSharing(options)
  const unregister = web ? registerTerminalHandle(id, { term, claim: sharing.claim }) : undefined
  const replies = web ? suppressTerminalReplies(term) : []
  return {
    sharing,
    /** The handler of typed input, with the key bar's Ctrl applied in a browser. */
    input: (handle: (data: string) => void) => (web ? (data: string) => handle(applyStickyCtrl(data)) : handle),
    dispose: () => {
      sharing.dispose()
      unregister?.()
      for (const reply of replies) reply.dispose()
    },
  }
}
