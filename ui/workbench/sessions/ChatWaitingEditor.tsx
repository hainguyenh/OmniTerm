import { useChatProfiles } from '../../ide/features/agents/chatProfiles'
import { wrapperProfileChoices } from '../../ide/features/agents/wrapperProfileChoices'
import { pathKey } from '../../ide/features/vcs/worktrees'
import { useTx } from '../../ide/platform/i18n'
import { basename, useProject } from '../../ide/platform/project'
import { Button, Icon, Select, T } from '../../ide/ui'
import type { EditorInput } from '../../ide/workbench/contributions'
import { getPanePresence, usePanePresence } from '../../utils/agentPresenceStore'
import { useClaudeProfiles } from '../../utils/useClaudeProfiles'

import { launchAgent } from './agentLauncher'
import { closeWaitingChat, waitingSessionId } from './chatWaitingInput'
import { sessionById, useSessionBridge } from './sessionBridge'
import { showSessionTab } from './sessionTabActions'

const DEFAULT = 'default'

// Match the same opened root without conflating case-sensitive folders on
// Windows or a network share. Keep Unix separators literal.
function localRootKey(path: string): string {
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(path)) {
    return path.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^[a-z]:/i, (drive) => drive.toLowerCase())
  }
  return path.replace(/\/+$/, '') || '/'
}

/** Not a task or a second terminal. Selecting a profile explicitly opens a separate unsent draft. */
export function ChatWaitingEditor({ input }: { input: EditorInput }) {
  const tx = useTx()
  const id = waitingSessionId(input)
  const session = useSessionBridge((s) => s.sessions.find((row) => row.id === id && row.connType === 'LOCAL'))
  const agent = usePanePresence(id)
  const project = useProject((s) => s.project)
  const roots = project?.workspace?.projects ?? (project ? [project.root] : [])
  const launchCwd = agent?.agent === 'claude' && agent.pid > 0 ? session?.launchCwd : null
  const root = project?.trusted && launchCwd ? roots.find((folder) => localRootKey(folder) === localRootKey(launchCwd)) : undefined
  const profiles = useChatProfiles()
  const terminals = useClaudeProfiles(!!root)
  const choices = wrapperProfileChoices('claude', profiles, terminals, tx)
  return (
    <section
      aria-label={tx('Claude chat waiting')}
      className="flex h-full items-center justify-center overflow-auto px-4 py-6 text-[var(--fg)]"
    >
      <div className="flex w-full max-w-[360px] flex-col items-start gap-3">
        <div className="flex items-center gap-2 text-[var(--fg-strong)]">
          <Icon name="agent-claude" size={18} />
          <h2 className="text-[14px] font-semibold"><T>Claude Chat</T></h2>
        </div>
        <p role="status" className="text-[var(--fg-secondary)]">
          {session ? (
            <T>Claude is still running in the terminal. Send its first message there, then choose Show Chat again.</T>
          ) : <T>The original terminal is no longer open.</T>}
        </p>
        {id && session && (
          <Button
            size="small"
            icon="toolwindow-terminal"
            onClick={() => {
              const current = sessionById(id)
              if (current?.connType !== 'LOCAL' || current.connId !== session.connId
                || current.reconnectKey !== session.reconnectKey) return
              showSessionTab(id)
              void closeWaitingChat(id)
            }}
          >
            Back to terminal
          </Button>
        )}
        {id && session && agent && root && (
          <div className="flex w-full flex-col gap-1.5 border-t border-[var(--border)] pt-3">
            <p className="text-[var(--fg-secondary)]"><T>Or choose a profile for a separate new chat in this folder.</T></p>
            <Select
              aria-label="Profile for a separate chat"
              value={null}
              placeholder="Choose a Claude profile…"
              options={[
                { value: DEFAULT, label: 'Default profile' },
                ...choices.map((choice) => ({
                  value: choice.key, label: choice.label, verbatim: true,
                  disabled: choice.kind === 'terminal-only',
                })),
              ]}
              onChange={(value) => {
                const choice = choices.find((item) => item.key === value)
                if (value !== DEFAULT && choice?.kind !== 'profile') return
                const current = sessionById(id)
                const currentAgent = getPanePresence(id)
                if (!current || current.connType !== 'LOCAL' || current.connId !== session.connId
                  || current.reconnectKey !== session.reconnectKey || current.launchCwd !== launchCwd
                  || currentAgent?.agent !== 'claude' || currentAgent.pid !== agent.pid
                  || currentAgent.startTime !== agent.startTime) return
                launchAgent(
                  { key: pathKey(root), label: basename(root), cwd: root, workspaceId: session.workspaceId ?? '' },
                  'claude',
                  () => undefined,
                  'chat',
                  choice?.kind === 'profile' ? choice.selection : undefined,
                )
              }}
            />
          </div>
        )}
      </div>
    </section>
  )
}
