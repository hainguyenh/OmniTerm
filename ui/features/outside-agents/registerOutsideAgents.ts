import { lazyComponent } from '../../ide/ui'
import { registerEditorKind } from '../../ide/workbench/contributions'

import { agentName, folderName, outsideAgentOf, OUTSIDE_AGENT_KIND } from './outsideAgentsStore'

/** The tab that shows and types into the terminal of an agent OmniTerm did not start. */
export function registerOutsideAgents(): () => void {
  return registerEditorKind({
    kind: OUTSIDE_AGENT_KIND,
    component: lazyComponent(() => import('./OutsideAgentTab').then((m) => m.OutsideAgentTab)),
    title: (input) => {
      const agent = outsideAgentOf(input)
      return agent ? [agentName(agent), folderName(agent)].filter(Boolean).join(' · ') : 'Agent'
    },
    icon: () => 'remote-desktop',
    // Not restorable: after a restart the process may be another one.
    keepAlive: true,
    exemptFromTabLimit: true,
    splitOpensEmpty: true,
  })
}
