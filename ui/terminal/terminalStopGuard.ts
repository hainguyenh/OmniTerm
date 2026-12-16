import type { Terminal } from '@xterm/xterm'
import { confirmProcessStop } from '../ide/platform/confirmProcessStop'
import { isStopCommand } from './stopCommand'

type StopGuardOptions = {
  term: Pick<Terminal, 'buffer'>
  isLocal: boolean
  getAgent: () => string | undefined | null
  name: string
  isCurrent: () => boolean
  sendData: (data: string) => void
}

/** Confirm user-entered stop commands and Ctrl+C without sending input to a replaced terminal. */
export function createTerminalStopGuard(options: StopGuardOptions) {
  const { term, isLocal, getAgent, name, isCurrent, sendData } = options
  let foregroundBusy: boolean | undefined
  let generation = 0
  const readLine = (active: Terminal['buffer']['active']) =>
    active.getLine(active.baseY + active.cursorY)?.translateToString(true)

  function handleInput(data: string) {
    if (data === '\r' && term.buffer.active.type !== 'alternate') {
      const active = term.buffer.active
      const line = readLine(active)
      if (line && isStopCommand(line)) {
        const at = generation
        void confirmProcessStop('terminal', name).then(ok => {
          if (ok && at === generation && isCurrent() &&
            active === term.buffer.active && readLine(active) === line) sendData(data)
        })
        return
      }
    }
    sendData(data)
  }

  return {
    handleInput,
    noteActivity(busy: boolean) {
      if (foregroundBusy !== busy) generation++
      foregroundBusy = busy
    },
    noteExit() { generation++ },
    interruptOptions: {
      shouldConfirmInterrupt: () => !isLocal || foregroundBusy !== false || !!getAgent(),
      confirmInterrupt: async () => {
        const at = generation
        return await confirmProcessStop('terminal', getAgent() || name, 'interrupt') && at === generation
      },
      confirmClose: async () => {
        const at = generation
        return await confirmProcessStop('terminal', name, 'close') && at === generation
      },
      isCurrent,
    },
  }
}
