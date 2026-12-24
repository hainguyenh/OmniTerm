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
      width={600}
      maxHeight={760}
      keepInside
      buttons={[{ label: tx('Close'), role: 'cancel' }]}
    >
      <WebAccessSettings />
    </Dialog>
  )
}
