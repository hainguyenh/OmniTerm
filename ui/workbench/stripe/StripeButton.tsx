import { Icon } from '../../ide/ui'
import { tooltipAttrs } from '../../ide/ui/Tooltip'
import './stripeButton.css'

/** A built-in feature's button on the right stripe: coloured while it is on, a dot while it is in use. */
export function StripeButton({
  icon,
  label,
  on,
  active,
  onClick,
  testId,
}: {
  icon: string
  label: string
  on: boolean
  active: boolean
  onClick: () => void
  testId: string
}) {
  return (
    <button
      type="button"
      className="omt-stripe-button"
      aria-label={label}
      aria-pressed={on}
      {...tooltipAttrs(label, undefined, true)}
      onClick={onClick}
      data-testid={testId}
    >
      <Icon name={icon} size={16} />
      {active && <span className="omt-stripe-button-dot" aria-hidden="true" />}
    </button>
  )
}
