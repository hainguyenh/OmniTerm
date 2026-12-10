import { Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'

import { BarButton } from '../ide/ui'
import type { SubAgentSummary } from '../utils/claudeSessionStats'

import { ClaudeSessionPopover } from './ClaudeSessionPopover'
import { agentsBadge, runningCount } from './claudeSessionFormat'
import { SubAgentTranscriptDialog } from './SubAgentTranscriptDialog'
import { useClaudeSessionStats } from './useClaudeSessionStats'

interface ClaudeModelButtonProps {
  profileDir: string
  sessionId: string
  /** The model label the pane presence already knows (`Opus 5.5 - Medium`), shown until stats arrive. */
  label?: string
}

/**
 * The status bar's model label for a Claude Code session. It carries a badge with the number of
 * running sub-agents, and opens the details popover (context, cache, sub-agents) when clicked.
 */
export function ClaudeModelButton({ profileDir, sessionId, label }: ClaudeModelButtonProps) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState<SubAgentSummary | null>(null)
  const anchor = useRef<HTMLButtonElement | null>(null)
  const stats = useClaudeSessionStats(profileDir, sessionId, open)
  const shown = label ?? stats?.display ?? null
  const running = stats ? runningCount(stats.subAgents) : 0
  // The list keeps refreshing while the viewer is open: show the sub-agent's current state.
  const viewing = opened && (stats?.subAgents.find((agent) => agent.agentId === opened.agentId) ?? opened)
  if (!shown) return null
  return (
    <>
      <BarButton
        ref={anchor}
        mono
        tooltip={`AI Agent Model: ${shown}\nClick for context, cache and sub-agent details`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        data-testid="status-bar-session-model"
      >
        <Sparkles className="w-3 h-3 text-theme-accent" />
        <span>{shown}</span>
        {running > 0 && <span data-testid="subagent-badge">{`· ${agentsBadge(running)}`}</span>}
      </BarButton>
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
        <SubAgentTranscriptDialog agent={viewing} profileDir={profileDir} sessionId={sessionId} onClose={() => setOpened(null)} />
      )}
    </>
  )
}
