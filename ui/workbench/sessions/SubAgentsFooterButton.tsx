import { Bot } from 'lucide-react'
import { useRef, useState } from 'react'

import type { SubAgentSummary } from '../../utils/claudeSessionStats'
import { usePanePresence } from '../../utils/agentPresenceStore'
import { ClaudeSessionPopover } from '../ClaudeSessionPopover'
import { runningCount } from '../claudeSessionFormat'
import { SubAgentTranscriptDialog } from '../SubAgentTranscriptDialog'
import { useClaudeSessionStats } from '../useClaudeSessionStats'
import { tooltipAttrs } from '../../ide/ui/Tooltip'

/**
 * The pane footer's sub-agents button, just after the quota and context bars: it shows how many
 * sub-agents of the pane's Claude conversation are running (or exist), and opens the session
 * popover with the list; a row opens that sub-agent's live transcript. Nothing shows for a pane that
 * is not a Claude conversation or has no sub-agents yet.
 */
export function SubAgentsFooterButton({ sessionId }: { sessionId: string }) {
  const presence = usePanePresence(sessionId)
  const profileDir = presence?.agent === 'claude' ? presence.profileDir : undefined
  const claudeSessionId = presence?.agent === 'claude' ? presence.claudeSessionId : undefined
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState<SubAgentSummary | null>(null)
  const anchor = useRef<HTMLButtonElement | null>(null)
  const stats = useClaudeSessionStats(profileDir, claudeSessionId, open)
  if (!profileDir || !claudeSessionId || !stats || stats.subAgents.length === 0) return null
  const running = runningCount(stats.subAgents)
  // The list keeps refreshing while the viewer is open: show the sub-agent's current state.
  const viewing = opened && (stats.subAgents.find((agent) => agent.agentId === opened.agentId) ?? opened)
  const title = `${stats.subAgents.length} sub-agent${stats.subAgents.length === 1 ? '' : 's'} (${running} running): click to see what they do`
  return (
    <>
      <button
        ref={anchor}
        type="button"
        {...tooltipAttrs(title, undefined, true)}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="inline-flex flex-none items-center gap-1 rounded px-1 text-[11px] tabular-nums hover:bg-[var(--theme-hover-bg)]"
        data-testid="agent-footer-subagents"
        data-running={running}
      >
        <Bot className="h-3 w-3" aria-hidden="true" />
        <span>{running > 0 ? running : stats.subAgents.length}</span>
      </button>
      {open && (
        <ClaudeSessionPopover
          anchor={anchor}
          stats={stats}
          onClose={() => setOpen(false)}
          onOpenSubAgent={(agent) => {
            setOpened(agent)
            setOpen(false)
          }}
        />
      )}
      {viewing && (
        <SubAgentTranscriptDialog agent={viewing} profileDir={profileDir} sessionId={claudeSessionId} onClose={() => setOpened(null)} />
      )}
    </>
  )
}
