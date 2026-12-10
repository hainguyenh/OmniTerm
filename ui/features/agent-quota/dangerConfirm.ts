import type { TerminalAgent } from './quotaStore'

import { getQuotaState, quotaCommands, requestConfirm, setEditing, setOverride } from './quotaStore'

/**
 * Turning suspend off removes the only thing that stops an agent at its limit, so it always goes
 * through an explicit, danger-styled confirmation — globally or for a single terminal.
 */
export function confirmDisableSuspend(scope: string, apply: () => void): void {
  requestConfirm({
    title: 'Turn off auto-suspend?',
    message: `${scope} will keep running after it reaches its limit. It can use up the rest of your quota and any paid credits, and nothing will stop it.`,
    confirmLabel: 'Turn off suspend',
    onConfirm: apply,
  })
}

/** Resume one frozen terminal only after an explicit danger confirmation. */
export function confirmResumeNow(terminal: TerminalAgent, afterConfirm?: () => void): void {
  requestConfirm({
    title: 'Resume process now?',
    message: `${terminal.profileName} will resume immediately and monitoring will be paused for the agent in this terminal. It can consume the rest of the quota until the session ends.`,
    confirmLabel: 'Resume now',
    onConfirm: () => {
      const live = getQuotaState().terminals[terminal.sessionId]
      if (!live) return
      setOverride(live.instanceKey, { enabled: false })
      quotaCommands().resume(live.sessionId)
      setEditing(null)
      afterConfirm?.()
    },
  })
}
