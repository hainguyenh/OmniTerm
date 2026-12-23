import { useTx } from '../../ide/platform/i18n'

import { isPortInUse } from './webAccessModel'

/** A failure from the server, followed by what the user can do about it. */
export function WebAccessAlert({ message }: { message: string }) {
  const tx = useTx()
  return (
    <div role="alert" className="rounded-lg border border-theme-error/60 p-3 text-[11px] leading-relaxed">
      <p className="text-theme-error break-words">{message}</p>
      <p className="text-theme-fg">
        {isPortInUse(message)
          ? tx('Choose a different port and save, or close the program that uses this one and switch Web Access off and on.')
          : tx('Check the settings and save again. If it still fails, switch Web Access off and on.')}
      </p>
    </div>
  )
}
