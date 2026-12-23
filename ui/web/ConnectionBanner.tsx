/** Says what keeps the browser from being up to date. */
import { useStore } from 'zustand'

import { useTx } from '../ide/platform/i18n'
import { useProject } from '../ide/platform/project'
import { useWebState } from './webState'
import { holdsUnsavedEdits, webConnection, type WebConnectionState } from './webMode'

const CONNECTION_TEXT: Partial<Record<WebConnectionState, string>> = {
  connecting: 'Connecting to OmniTerm…',
  closed: 'The connection was lost. Reconnecting…',
  signedOut: 'You are signed out.',
  off: 'Web Access is switched off on the desktop.',
}

export function ConnectionBanner() {
  const tx = useTx()
  const state = useStore(webConnection, (connection) => connection.state)
  const following = useWebState((web) => web.following)
  const project = useProject((store) => store.project)
  const text =
    CONNECTION_TEXT[state] ??
    (following
      ? 'The desktop changed its project. Following…'
      : project
        ? null
        : 'No project is open on the desktop. Files and chats appear when you open one there.')
  if (!text) return null
  if (state === 'signedOut' && holdsUnsavedEdits()) {
    return (
      <div className="web-banner" role="alert" data-state={state}>
        {tx('You are signed out. Some edits in open files may not be saved: copy them before you sign in again.')}{' '}
        <a href="/login">{tx('Sign In')}</a>
      </div>
    )
  }
  return (
    <div className="web-banner" role="status" data-state={state}>
      {tx(text)}
    </div>
  )
}
