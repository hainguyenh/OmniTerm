import { useTx } from '../../ide/platform/i18n'
import { Dialog } from '../../ide/ui'

import { closeWebAccess, useWebAccessModal } from './webAccessModalStore'
import { WebAccessSettings } from './WebAccessSettings'

/** Web Access in a window of its own: its switch, addresses, sign-in settings and devices. */
export function WebAccessModal() {
  const tx = useTx()
  const open = useWebAccessModal((s) => s.open)
  if (!open) return null
  return (
    <Dialog
      open
      title="Web Access"
      onClose={closeWebAccess}
      width={560}
      maxHeight={760}
      keepInside
      buttons={[{ label: tx('Close'), role: 'cancel' }]}
    >
      {/* Focus starts here, not on Close: its tooltip would stay over the form as the content loads. */}
      <div data-autofocus tabIndex={-1} className="outline-none">
        <WebAccessSettings />
      </div>
    </Dialog>
  )
}
