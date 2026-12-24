/** The browser's root: the desktop's project, chats, terminals, files and plugins. */
import { useEffect, useState } from 'react'
import { useStore } from 'zustand'

import { diag } from '../diag'
import { useTx } from '../ide/platform/i18n'
import { installUnifiedTheme, setOmniThemes } from '../platform/theme/unifiedTheme'
import type { AppTheme } from '../themes'
import { omniChoiceId } from '../platform/theme/choice'
import { installLongPress } from './longPress'
import { installViewportHeight } from './viewport'
import { activateWebFeatures } from './webFeatures'
import { followDesktop, loadProject } from './webProject'
import { loadWebSettings, restoreWebTheme, useWebSettings } from './webSettings'
import { WebShell } from './WebShell'
import { webConnection } from './webMode'
// Before web.css, whose touch sizes override these as they stand.
import './webNav.css'
import './web.css'

function installTheme(): () => void {
  restoreWebTheme()
  // Before a project is read, the theme OmniTerm itself shows.
  const off = installUnifiedTheme(() => {
    const settings = useWebSettings.getState().settings
    return settings?.themeId ? omniChoiceId(settings.themeId, settings.darkMode === false ? 'light' : 'dark') : undefined
  })
  void window.omnitermAPI.themes
    .list()
    .then((themes: AppTheme[]) => setOmniThemes(themes))
    .catch(() => setOmniThemes([]))
  return off
}

/** Reads what the screens need, then activates them. Resolves to what undoes it. */
async function start(): Promise<() => void> {
  await loadWebSettings()
  const theme = installTheme()
  const features = activateWebFeatures()
  const desktop = followDesktop()
  try {
    await loadProject()
  } catch (error) {
    diag.warn('[web] could not read the project', error)
  }
  return () => {
    desktop()
    features()
    theme()
  }
}

export function WebApp() {
  const tx = useTx()
  const connection = useStore(webConnection, (state) => state.state)
  // The server names what this browser may run with its first answer.
  const [connected, setConnected] = useState(connection === 'open')
  if (connection === 'open' && !connected) setConnected(true)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const viewport = installViewportHeight()
    const longPress = installLongPress()
    return () => {
      viewport()
      longPress()
    }
  }, [])

  useEffect(() => {
    if (!connected) return
    let stopped = false
    const started = start().then((stop) => {
      if (stopped) stop()
      else setReady(true)
      return stop
    })
    return () => {
      stopped = true
      void started.then((stop) => stop())
    }
  }, [connected])

  if (ready) return <WebShell />
  return (
    <div className="web-start" role="status">
      {connection === 'off' ? tx('Web Access is switched off on the desktop.') : tx('Connecting to OmniTerm…')}
    </div>
  )
}
