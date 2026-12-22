import { listenForWebLaunches } from '../../features/web-access/launchFromWeb'
import { listenForLockedSignIns } from '../../features/web-access/signInLocked'
import { isWebClient } from '../../features/web-access/webAccessAPI'
import { registerStatusItem } from '../../ide/workbench/contributions'
import { registerStripeItem } from '../../ide/workbench/toolwindows/stripeItems'

import { WebAccessStatusItem } from './WebAccessStatusItem'
import { WebAccessStripeButton } from './WebAccessStripeButton'

/**
 * The desktop side of Web Access in the workbench: the status bar indicator, the right stripe's
 * button, the terminals a browser asks for and the notice of a locked sign-in. A browser showing OmniTerm gets none of them.
 */
export function registerWebAccess(): () => void {
  if (isWebClient()) return () => {}
  const disposers = [
    registerStatusItem({
      id: 'omniterm.webAccess',
      title: 'Web Access',
      align: 'right',
      priority: 15,
      component: WebAccessStatusItem,
    }),
    // After Always Awake (-1), before the quota status line (0), which can grow.
    registerStripeItem({ id: 'omniterm.webAccess.stripe', order: -0.5, component: WebAccessStripeButton }),
    listenForWebLaunches(),
    listenForLockedSignIns(),
  ]
  return () => disposers.reverse().forEach((dispose) => dispose())
}
