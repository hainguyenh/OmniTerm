import type { QuotaDock } from '../../features/agent-quota/quotaDock'
import { useQuota } from '../../features/agent-quota/quotaStore'
import { chatTaskId } from '../../features/agent-quota/chatSessions'
import { shownWhole, showWord, type QuotaView } from '../../features/agent-quota/quotaView'
import { useAgents } from '../../ide/features/agents/store'
import { Icon } from '../../ide/ui'
import { tooltipAttrs } from '../../ide/ui/Tooltip'
import { SESSIONS_ICON } from '../shellIcons'
import { useSessionBridge } from '../sessions/sessionBridge'

import { setQuotaDock, useQuotaDock } from './quotaDockState'
import { DOCK_ICONS } from './quotaIcons'
import { usageColor, type QuotaAgentGroup, type QuotaProfileRow } from './quotaModel'
import { useQuotaGroups } from './useQuotaGroups'
import './quotaWorkbench.css'

/** The tab's name; undefined rather than a raw id for a session nobody has named. */
function useSessionTitle(sessionId: string | null): string | undefined {
  const terminal = useSessionBridge((state) => state.sessions.find((item) => item.id === sessionId)?.name)
  const task = sessionId ? chatTaskId(sessionId) : null
  const chat = useAgents((state) => (task ? state.tasks.get(task)?.title : undefined))
  return terminal || chat || undefined
}

function ActiveSessionLine({ sessionId, agent, profile }: { sessionId: string | null; agent?: string; profile?: string }) {
  const title = useSessionTitle(sessionId)
  if (!agent || !profile)
    return (
      <div className="omt-q-sess">
        <span className="omt-q-muted">Active tab is not an agent session. Showing the default profile of each agent.</span>
      </div>
    )
  const runs = `${agent} · ${profile}`
  return (
    <div className="omt-q-sess" {...tooltipAttrs(title ? `${title}\n${runs}` : runs, undefined, true)}>
      <Icon name={SESSIONS_ICON} size={16} />
      <span className="omt-q-sess-text">
        <b>{title ?? 'Active session'}</b>
        <span className="omt-q-muted">{runs}</span>
      </span>
    </div>
  )
}

function ProfileRow({ row, marked, view }: { row: QuotaProfileRow; marked: boolean; view: QuotaView }) {
  const pct = row.pct === null ? null : shownWhole(row.pct, view.show)
  return (
    <div
      className="omt-q-row"
      aria-current={marked || undefined}
      data-testid="quota-profile-row"
      {...tooltipAttrs(`${row.name}\n${row.detail}`, undefined, true)}
    >
      <div className="omt-q-row-head">
        <span className="omt-q-row-name">{row.name}</span>
        <span className="omt-q-row-pct">
          <b>{pct === null ? '–' : `${pct}%`}</b>
          {pct !== null && ` ${showWord(view.show)}`}
        </span>
      </div>
      <div className="omt-q-progress">
        <i style={{ width: `${pct ?? 0}%`, background: usageColor(row.pct, view.palette) }} />
      </div>
      <div className="omt-q-row-detail">{row.detail}</div>
    </div>
  )
}

function AgentGroup({ group, view }: { group: QuotaAgentGroup; view: QuotaView }) {
  const count = group.profiles.length
  return (
    <div className="omt-q-grp" data-active={group.active || undefined} data-testid={`quota-group-${group.agent}`}>
      <div className="omt-q-grp-head">
        <b>{group.name}</b>
        {group.active && <span className="omt-q-pill">active session</span>}
        <span className="omt-q-subtle">{`${count} profile${count === 1 ? '' : 's'}`}</span>
      </div>
      {group.profiles.map((row) => <ProfileRow key={row.key} row={row} marked={group.active && row.active} view={view} />)}
    </div>
  )
}

/** Values for the active session, then every agent with all its profiles (the mock's quota panel). */
export function QuotaBody() {
  const { sessionId, active, groups } = useQuotaGroups()
  const view = useQuota((state) => state.config.display)
  const activeGroup = groups.find((group) => group.active)
  return (
    <div className="omt-q-body" data-testid="quota-body">
      <ActiveSessionLine sessionId={sessionId} agent={activeGroup?.name} profile={active?.profileName} />
      {groups.length === 0 && <div className="omt-q-empty">No agent profile has been seen yet. Start an agent in a terminal.</div>}
      {groups.map((group) => (
        <AgentGroup key={group.agent} group={group} view={view} />
      ))}
    </div>
  )
}

const DOCKS: ReadonlyArray<{ dock: QuotaDock; icon: string; label: string }> = [
  { dock: 'left', icon: DOCK_ICONS.left, label: 'left tool window' },
  { dock: 'right', icon: DOCK_ICONS.right, label: 'right tool window' },
  { dock: 'stripL', icon: DOCK_ICONS.stripL, label: 'left tab strip as quota rings' },
  { dock: 'stripR', icon: DOCK_ICONS.stripR, label: 'right tab strip as quota rings' },
  { dock: 'footer', icon: DOCK_ICONS.footer, label: 'footer status line' },
]

/** "Move quota to": left / right tool window, left / right tab strip line, footer. */
export function QuotaDockButtons() {
  const current = useQuotaDock()
  return (
    <span className="omt-q-dock">
      {DOCKS.map(({ dock, icon, label }) => (
        <button
          key={dock}
          type="button"
          {...tooltipAttrs(`Move quota to: ${label}`, undefined, true)}
          aria-label={`Move quota to: ${label}`}
          aria-pressed={current === dock || (dock === 'right' && current === 'both')}
          onClick={() => setQuotaDock(dock)}
        >
          <Icon name={icon} size={16} />
        </button>
      ))}
    </span>
  )
}

/** The Agent quota tool window's body. */
export function QuotaToolWindow() {
  return <QuotaBody />
}
