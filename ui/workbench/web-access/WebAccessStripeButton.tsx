import { useWebAccessStatus } from '../../features/web-access/useWebAccessStatus'
import { openWebAccess } from '../../features/web-access/webAccessModalStore'
import { StripeButton } from '../stripe/StripeButton'

import { WEB_ACCESS_ICON } from './webAccessIcon'

/**
 * The Web Access button on the right stripe, under Always Awake: opens its window. There while the
 * feature is off too, to set it up. Coloured while the server runs; a dot shows a connected device.
 */
export function WebAccessStripeButton({ side }: { side: 'left' | 'right' }) {
  const { status } = useWebAccessStatus()
  if (side !== 'right') return null
  const running = status?.running ?? false
  return (
    <StripeButton
      icon={WEB_ACCESS_ICON}
      label="Web Access"
      on={running}
      active={running && (status?.clients.length ?? 0) > 0}
      onClick={openWebAccess}
      testId="web-access-stripe-button"
    />
  )
}
