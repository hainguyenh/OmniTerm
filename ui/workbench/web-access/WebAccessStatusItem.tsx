import { useWebAccessStatus } from '../../features/web-access/useWebAccessStatus'
import { openWebAccess } from '../../features/web-access/webAccessModalStore'
import { useTx } from '../../ide/platform/i18n'
import { BarButton, Icon } from '../../ide/ui'

import { WEB_ACCESS_ICON } from './webAccessIcon'

/** Shown while the server runs, so hosting never goes unnoticed: the number of connected devices. */
export function WebAccessStatusItem() {
  const tx = useTx()
  const { status } = useWebAccessStatus()
  if (!status?.running) return null
  const count = status.clients.length
  const label = tx`Web Access is on. Connected devices: ${count}. Click to open its settings.`
  return (
    <BarButton
      tooltip={label}
      aria-label={label}
      onClick={openWebAccess}
      data-testid="web-access-status"
    >
      <Icon name={WEB_ACCESS_ICON} size={14} />
      <span>{count}</span>
    </BarButton>
  )
}
