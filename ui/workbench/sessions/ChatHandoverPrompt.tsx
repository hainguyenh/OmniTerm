import { ask } from '../../ide/workbench/messages'

/**
 * Asked when the user switches a Claude pane to its chat while Claude is mid-turn: the CLI is never
 * stopped under a running turn without the user saying so. Resolves `interrupt` only when the user
 * chose to stop the turn; anything else (Wait, Escape) keeps the terminal.
 */
export async function askInterruptToSwitch(): Promise<'wait' | 'interrupt'> {
  const { button } = await ask({
    title: 'Claude is working',
    body: (
      <p>
        Claude Code is in the middle of a turn. Wait for it to finish, or interrupt the turn and open the
        conversation as a chat.
      </p>
    ),
    icon: 'question',
    cancel: false,
    buttons: [
      { id: 'wait', label: 'Wait', primary: true },
      { id: 'interrupt', label: 'Interrupt and switch' },
    ],
  })
  return button === 'interrupt' ? 'interrupt' : 'wait'
}
