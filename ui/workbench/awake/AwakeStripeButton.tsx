import { StripeButton } from '../stripe/StripeButton'

import { AWAKE_ICON } from './awakeIcon'
import { awakeLabel, openAlwaysAwake, useAwakeIndicator } from './awakeIndicatorStore'

/**
 * The Always Awake button on the right stripe, right under Notifications: opens its dialog. Coloured
 * while the user has it on; a dot shows it is keeping the machine awake right now. Absent while the
 * built-in feature is off in Plugins.
 */
export function AwakeStripeButton({ side }: { side: 'left' | 'right' }) {
  const { available, enabled, keepingAwake } = useAwakeIndicator()
  if (side !== 'right' || !available) return null
  return (
    <StripeButton
      icon={AWAKE_ICON}
      label={awakeLabel({ enabled, keepingAwake })}
      on={enabled}
      active={enabled && keepingAwake}
      onClick={openAlwaysAwake}
      testId="awake-stripe-button"
    />
  )
}
