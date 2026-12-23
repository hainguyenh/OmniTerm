import type { IconName } from '../../ide/ui'
import { AWAKE_ICON } from '../awake/awakeIcon'
import { QUOTA_ICON } from '../quota/quotaIcons'
import { WEB_ACCESS_ICON } from '../web-access/webAccessIcon'

const ICONS: Readonly<Record<string, string>> = {
  'omniterm.agent-quota': QUOTA_ICON,
  'omniterm.always-awake': AWAKE_ICON,
  'omniterm.web-access': WEB_ACCESS_ICON,
}

const GENERIC: IconName = 'plugin'

/** The icon a built-in feature has everywhere: the sidebar, Settings and the Plugins dialog. */
export function builtinPluginIcon(id: string): string {
  return ICONS[id] ?? GENERIC
}
