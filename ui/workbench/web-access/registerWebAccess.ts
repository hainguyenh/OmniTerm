import { listenForWebLaunches } from '../../features/web-access/launchFromWeb'
import { publishOpenSessions } from '../../features/web-access/publishOpenSessions'
import { listenForWebChats } from '../../features/web-access/showWebChat'
import { listenForLockedSignIns } from '../../features/web-access/signInLocked'
import { isWebClient, WEB_ACCESS_PAGE_ID } from '../../features/web-access/webAccessAPI'
import { openWebAccess } from '../../features/web-access/webAccessModalStore'
import { WebAccessModal } from '../../features/web-access/WebAccessModal'
import { DEFAULT_PAGE, useSettingsDialog } from '../../ide/features/settings/model/staging'
import { registerOverlay, registerStatusItem } from '../../ide/workbench/contributions'
import { registerStripeItem } from '../../ide/workbench/toolwindows/stripeItems'

import { WebAccessStatusItem } from './WebAccessStatusItem'
import { WebAccessStripeButton } from './WebAccessStripeButton'

/**
 * A link to the former settings page (a saved action, the plugin card's Configure) opens the
 * window instead, and leaves the Settings dialog as it was.
 */
function redirectSettingsLinks(): () => void {
  return useSettingsDialog.subscribe((state, previous) => {
    if (state.pageId !== WEB_ACCESS_PAGE_ID) return
    const pageId = previous.pageId === WEB_ACCESS_PAGE_ID ? DEFAULT_PAGE : previous.pageId
    useSettingsDialog.setState({ open: previous.open, pageId })
    openWebAccess()
  })
}

/**
 * The desktop side of Web Access in the workbench: its window, the status bar indicator, the right
 * stripe's button, the terminals a browser asks for and the notice of a locked sign-in. A browser
 * showing OmniTerm gets none of them.
 */
export function registerWebAccess(): () => void {
  if (isWebClient()) return () => {}
  const disposers = [
    registerOverlay({ id: 'omniterm.webAccess', component: WebAccessModal }),
    redirectSettingsLinks(),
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
    listenForWebChats(),
    publishOpenSessions(),
    listenForLockedSignIns(),
  ]
  return () => disposers.reverse().forEach((dispose) => dispose())
}
