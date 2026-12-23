import './web/boot'
import ReactDOM from 'react-dom/client'
import type { ReactElement } from 'react'
import App from './App.tsx'
import OverlayBar from './components/OverlayBar.tsx'
import { RootErrorBoundary } from './components/RootErrorBoundary'
import { GlobalButtonTooltips } from './components/Tooltip.tsx'
import { initTauriBridge } from './omnitermAPI'
import { silenceConsole } from './diag'
import { guardExternalLinks } from './utils/externalLinkGuard'
import { auxiliaryWindow } from './ide/platform/auxWindow'
import { isWeb } from './web/webMode'
import './ide/styles/global.css'
import './index.css'
import './terminalPaper.css'

// A packaged (release or portable) build reports nothing about itself. App code routes diagnostics
// through `diag` (no-ops there), but dependencies write to the console directly, so the console is
// closed outright — first statement in the entry module, ahead of the bridge and the first render, so
// nothing can slip a line out before it. No-op in development. See diag.ts.
silenceConsole()

// Initialize the Tauri ↔ omnitermAPI bridge when running under Tauri.
// This must happen before any component mounts so that window.omnitermAPI
// is available for the first render cycle.
initTauriBridge()
// Links go to the system browser; nothing may navigate this window away from the app.
guardExternalLinks()

// The floating fullscreen restore bar is rendered into a separate transparent overlay
// window (main.ts) that loads this same bundle with the '#overlay' hash. The global
// dark background from index.css must be cleared there so the window stays see-through.
const isOverlay = window.location.hash === '#overlay'
if (isOverlay) {
  for (const el of [document.documentElement, document.body, document.getElementById('root')]) {
    if (el) (el as HTMLElement).style.background = 'transparent'
  }
}

// Settings, comparison and Sync with Deployed windows of the IDE load this page too; they get their
// own root view and never mount OmniTerm's shell.
const aux = isOverlay ? null : auxiliaryWindow()

async function rootView(): Promise<ReactElement> {
  // A page served by Web Access shows its own layout of the same screens.
  if (isWeb()) {
    const { WebApp } = await import('./web/WebApp')
    return <WebApp />
  }
  if (isOverlay) return <OverlayBar />
  if (!aux) return <App />
  const { mountAuxiliaryWindow } = await import('./workbench/auxiliaryWindow')
  return mountAuxiliaryWindow(aux.kind, aux.parent)
}

void rootView().then(view => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <RootErrorBoundary>
      {view}
      <GlobalButtonTooltips />
    </RootErrorBoundary>,
  )
})
