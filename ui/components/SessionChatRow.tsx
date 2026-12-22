import { openTask, useAgents } from '../ide/features/agents/store'
import { providerIcon } from '../ide/features/agents/model'
import { taskMenu } from '../ide/features/agents/taskActions'
import { Icon } from '../ide/ui'
import { showContextMenu } from '../ide/ui/Menu'
import { agentBrandFor } from '../utils/agentIdentity'
import type { SessionNode } from '../utils/sessionsTree'
import { AgentBadge } from './AgentBadge'
import { Tooltip } from './Tooltip'

/** An agent chat of the Sessions tool window: opens its task on click, the task's actions on right-click. */
export function SessionChatRow({ session, taskId, indent, highlight = false }: {
  session: SessionNode
  taskId: string
  indent: string
  highlight?: boolean
}) {
  const agent = session.agent ?? ''
  return (
    <li>
      <button
        type="button"
        onClick={() => openTask(taskId)}
        onContextMenu={(event) => {
          event.preventDefault()
          const task = useAgents.getState().tasks.get(taskId)
          if (!task) return
          showContextMenu(event, [
            { label: 'Open', icon: 'eye', run: () => openTask(taskId) },
            { kind: 'separator' },
            ...taskMenu([task]),
          ])
        }}
        className={`w-full flex items-center gap-2 ${indent} pr-2 py-1 rounded text-left text-xs text-theme-fg hover:bg-[var(--theme-hover-bg)]${
          highlight ? ' bg-[color-mix(in_srgb,var(--theme-accent)_10%,transparent)]' : ''
        }`}
        data-agent-highlight={highlight ? '' : undefined}
      >
        {agentBrandFor(agent)
          ? <AgentBadge agent={agent} className="w-3.5 h-3.5" />
          : <Icon name={providerIcon(agent)} className="w-3.5 h-3.5 flex-shrink-0" />}
        <Tooltip content={session.name} placement="top">
          <span className="truncate flex-1">{session.name}</span>
        </Tooltip>
      </button>
    </li>
  )
}
