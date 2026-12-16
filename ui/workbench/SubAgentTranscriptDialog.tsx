import { useEffect, useRef } from 'react'

import { Dialog } from '../ide/ui'
import { Toggle } from '../ide/ui/Checkbox'
import type { SubAgentSummary } from '../utils/claudeSessionStats'

import { modelWithEffort, subAgentName } from './claudeSessionFormat'
import { TranscriptMessages } from './TranscriptMessages'
import { useSubAgentTranscript } from './useSubAgentTranscript'

/** How close to the bottom still counts as "following" the live tail. */
const FOLLOW_SLACK_PX = 24

interface SubAgentTranscriptDialogProps {
  agent: SubAgentSummary
  profileDir: string
  sessionId: string
  onClose: () => void
}

/**
 * Read-only live view of one sub-agent's conversation. It reads the sub-agent's transcript file and
 * nothing else: it never types into a terminal, signals a process or changes a file, so the agent
 * keeps running undisturbed. The view follows new text unless the user has scrolled up.
 */
export function SubAgentTranscriptDialog({ agent, profileDir, sessionId, onClose }: SubAgentTranscriptDialogProps) {
  const view = useSubAgentTranscript(profileDir, sessionId, agent.agentId)
  const scroller = useRef<HTMLDivElement | null>(null)
  const following = useRef(true)

  useEffect(() => {
    const el = scroller.current
    if (el && following.current) el.scrollTop = el.scrollHeight
  }, [view.text])

  const onScroll = () => {
    const el = scroller.current
    if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_SLACK_PX
  }

  const details = [agent.agentType, modelWithEffort(agent.modelLabel, agent.effort), agent.state].filter(Boolean).join(' · ')
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Sub-agent: ${subAgentName(agent)}`}
      width={760}
      resizable="both"
      minWidth={420}
      minHeight={260}
      buttons={[{ label: 'Close', role: 'cancel' }]}
      footerStart={
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <Toggle checked={false} onChange={() => {}} label="Enable chat" disabled />
          <span className="opacity-70">Read-only. Claude CLI transcripts have no direct messaging channel.</span>
        </div>
      }
    >
      <div className="flex flex-col gap-2 min-h-0" data-testid="subagent-viewer">
        <div className="text-[11px] opacity-70" data-testid="subagent-viewer-details">{details}</div>
        <div
          ref={scroller}
          onScroll={onScroll}
          className="overflow-auto rounded border border-[var(--border)] p-2 max-h-[60vh] min-h-[200px]"
          tabIndex={0}
          aria-label="Sub-agent transcript"
        >
          {view.failed && !view.text ? (
            <p className="text-[12px] opacity-70">The sub-agent transcript could not be read.</p>
          ) : view.loading ? (
            <p className="text-[12px] opacity-70">Loading…</p>
          ) : (
            <TranscriptMessages text={view.text} />
          )}
        </div>
      </div>
    </Dialog>
  )
}
