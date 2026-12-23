import { useCallback, useEffect, useState } from 'react'

import { useTx } from '../../ide/platform/i18n'
import { Checkbox } from '../../ide/ui'

import { WebAccessAlert } from './WebAccessAlert'
import { errorText } from './webAccessModel'

/** Whether browsers may control agents of other terminals. Off until the person here allows it. */
export function OutsideAgentsSwitch() {
  const tx = useTx()
  const [allowed, setAllowed] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const read = useCallback(async () => {
    try {
      const settings = await window.omnitermAPI.settings.get()
      setAllowed(settings.outsideAgentsInBrowser === true)
    } catch (reason) {
      setFailure(errorText(reason))
    }
  }, [])
  useEffect(() => {
    void read()
    return window.omnitermAPI.settings.onChanged(() => void read())
  }, [read])

  const change = async (next: boolean) => {
    setFailure(null)
    try {
      await window.omnitermAPI.settings.save({ outsideAgentsInBrowser: next })
      setAllowed(next)
    } catch (reason) {
      setFailure(errorText(reason))
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <Checkbox
        checked={allowed}
        onChange={(next) => void change(next)}
        label={tx('Let browsers control agents started outside OmniTerm')}
      />
      <p className="text-[11px] text-theme-dim leading-relaxed">
        {tx('Whoever signs in could then read and type into Claude, Codex and Antigravity in your other terminals. An open browser shows them after it is reloaded.')}
      </p>
      {failure && <WebAccessAlert message={failure} />}
    </div>
  )
}
