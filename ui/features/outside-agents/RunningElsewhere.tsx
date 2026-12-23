import { useTx } from '../../ide/platform/i18n'
import { Icon, IconButton } from '../../ide/ui'
import { providerIcon } from '../../ide/features/agents/model'
import { webSupports } from '../../web/webMode'

import type { OutsideAgent } from './outsideAgentsAPI'
import { agentName, folderName, takeControl, useWatchOutsideAgents } from './outsideAgentsStore'
import styles from './OutsideAgents.module.css'

/** Agents of other terminals, listed below OmniTerm's own. Nothing is shown when there are none. */
export function RunningElsewhere({ onOpen }: { onOpen?: () => void }) {
  const tx = useTx()
  const agents = useWatchOutsideAgents(webSupports('outside_agents_list'))
  if (agents.length === 0) return null
  const open = (agent: OutsideAgent) => {
    onOpen?.()
    takeControl(agent)
  }
  return (
    <section className={styles.group} aria-label={tx('Running elsewhere')}>
      <h3 className={styles.heading}>
        {tx('Running elsewhere')}
        <span className={styles.count}>{agents.length}</span>
      </h3>
      <ul>
        {agents.map((agent) => (
          <li key={`${agent.pid}:${agent.startedAt}`} className={styles.row} onDoubleClick={() => open(agent)}>
            <Icon name={providerIcon(agent.agent)} size={16} label={agentName(agent)} />
            <span className={styles.name}>{folderName(agent) ?? agentName(agent)}</span>
            <span className={styles.detail}>{agent.profileName}</span>
            <IconButton icon="remote-desktop" title="Take Control" size="small" onClick={() => open(agent)} />
          </li>
        ))}
      </ul>
    </section>
  )
}
