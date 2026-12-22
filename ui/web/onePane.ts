/** A phone shows one editor pane: two side by side leave no room to read, or to close a tab. */
import { useTabs } from '../ide/editor/core/controller'
import { mergePanes } from '../ide/editor/core/model/tabs'

import { isPhoneBrowser } from './useLayoutSize'

/** Brings the tabs of split panes together whenever the browser is as narrow as a phone. */
export function keepOnePaneOnPhones(): () => void {
  let disposed = false
  const merge = () => {
    if (!disposed && isPhoneBrowser()) useTabs.setState((state) => mergePanes(state), true)
  }
  const check = () => {
    // After the change that split it: every listener sees the states in the order they happened.
    if (isPhoneBrowser() && useTabs.getState().layout.kind === 'split') queueMicrotask(merge)
  }
  check()
  const unsubscribe = useTabs.subscribe(check)
  window.addEventListener('resize', check)
  return () => {
    disposed = true
    unsubscribe()
    window.removeEventListener('resize', check)
  }
}
