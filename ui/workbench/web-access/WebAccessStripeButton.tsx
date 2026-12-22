import { useWebAccessStatus } from '../../features/web-access/useWebAccessStatus'
import { WEB_ACCESS_PAGE_ID } from '../../features/web-access/webAccessAPI'
import { openSettingsWindow } from '../settings/openSettingsWindow'
import { StripeButton } from '../stripe/StripeButton'

import { WEB_ACCESS_ICON } from './webAccessIcon'

/**
 * The Web Access button on the right stripe, under Always Awake: opens its settings. Coloured while
 * the server runs; a dot shows a device is connected. Absent while the feature is off in Plugins.
 */
export function WebAccessStripeButton({ side }: { side: 'left' | 'right' }) {
  const { status } = useWebAccessStatus()
  if (side !== 'right' || !status?.enabled) return null
  return (
    <StripeButton
      icon={WEB_ACCESS_ICON}
      label="Web Access"
      on={status.running}
      active={status.running && status.clients.length > 0}
      onClick={() => openSettingsWindow(WEB_ACCESS_PAGE_ID)}
      testId="web-access-stripe-button"
    />
  )
}
