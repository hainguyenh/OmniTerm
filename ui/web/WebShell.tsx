/**
 * The browser's frame. A phone shows one screen at a time with a bar below; a tablet or desktop a
 * rail of icons, a side panel that folds away and the editor. The editor stays mounted behind the
 * other screens, so that terminals and chats keep their place.
 */
import { lazy, Suspense, useRef, type ComponentType, type FocusEvent } from 'react'

import { useTx } from '../ide/platform/i18n'
import { Icon, tooltipAttrs } from '../ide/ui'
import { EditorArea } from '../ide/workbench/EditorArea'
import { OverlayHost } from '../ide/workbench/OverlayHost'
import { ConnectionBanner } from './ConnectionBanner'
import { useLayoutSize } from './useLayoutSize'
import { isSideScreen, showScreen, useWebState, type SideScreen, type WebScreen } from './webState'
import { WebSessions } from './WebSessions'

const WebFiles = lazy(() => import('./WebFiles').then((m) => ({ default: m.WebFiles })))
const WebGit = lazy(() => import('./WebGit').then((m) => ({ default: m.WebGit })))
const WebPlugins = lazy(() => import('./WebPlugins').then((m) => ({ default: m.WebPlugins })))

const SCREENS: { id: WebScreen; label: string; icon: string }[] = [
  { id: 'sessions', label: 'Sessions', icon: 'toolwindow-agents' },
  { id: 'work', label: 'Work', icon: 'toolwindow-terminal' },
  { id: 'files', label: 'Files', icon: 'toolwindow-project' },
  { id: 'git', label: 'Git', icon: 'toolwindow-git' },
  { id: 'plugins', label: 'Plugins', icon: 'plugin' },
]

/** What a tablet or desktop shows in its side panel. */
const SIDE: Record<SideScreen, ComponentType> = { sessions: WebSessions, files: WebFiles, git: WebGit }
const SIDE_ID = 'web-side-panel'

/** Names a focused button by its tooltip too, but not after a tap, which would leave it there. */
const nameOnKeyboardFocus = ({ currentTarget }: FocusEvent) =>
  currentTarget.toggleAttribute('data-tooltip-focus', currentTarget.matches(':focus-visible'))

/** A rail button shows only its icon: its name is read out, and shown beside it as a tooltip. */
const iconOnly = (name: string) => ({
  'aria-label': name,
  ...tooltipAttrs(name, undefined, true),
  'data-tooltip-stripe': 'left',
  onFocus: nameOnKeyboardFocus,
})

export function WebShell() {
  const tx = useTx()
  const size = useLayoutSize()
  const phone = size === 'phone'
  const screen = useWebState((state) => state.screen)
  const sidebarOpen = useWebState((state) => state.sidebarOpen)
  const regions = useRef<Partial<Record<WebScreen, HTMLElement | null>>>({})

  const side: SideScreen = isSideScreen(screen) ? screen : 'sessions'
  const Side = SIDE[side]
  const sideShown = phone ? side === screen : sidebarOpen && screen !== 'plugins'
  const workShown = phone ? screen === 'work' : screen !== 'plugins'

  const go = (next: WebScreen) => {
    // The panel already shown folds away.
    if (!phone && sideShown && next === side) {
      useWebState.setState({ sidebarOpen: false })
      return
    }
    showScreen(next)
    // Move focus to the new screen, unless it has taken it itself (a terminal does).
    requestAnimationFrame(() => {
      const region = regions.current[next]
      if (region && !region.contains(document.activeElement)) region.focus()
    })
  }

  const current = (id: WebScreen) => (phone || screen === 'plugins' ? screen === id : sideShown && id === side)
  const items = phone ? SCREENS : SCREENS.filter((item) => item.id !== 'work')
  const nav = (
    <nav className={phone ? 'web-bottom' : 'web-rail'} aria-label={tx('Screens')}>
      {items.map((item) => {
        const opensPanel = !phone && isSideScreen(item.id)
        const expanded = sideShown && item.id === side
        return (
          <button
            key={item.id}
            type="button"
            aria-current={current(item.id) ? 'page' : undefined}
            aria-expanded={opensPanel ? expanded : undefined}
            aria-controls={opensPanel && expanded ? SIDE_ID : undefined}
            onClick={() => go(item.id)}
            {...(phone ? {} : iconOnly(tx(item.label)))}
          >
            <Icon name={item.icon} size={20} />
            {phone && <span>{tx(item.label)}</span>}
          </button>
        )
      })}
    </nav>
  )

  const region = (id: WebScreen, className: string) => ({
    ref: (element: HTMLElement | null) => {
      regions.current[id] = element
    },
    tabIndex: -1,
    className,
    'aria-label': tx(SCREENS.find((item) => item.id === id)!.label),
  })

  return (
    // `data-workbench` keeps OmniTerm's own field colours off the workbench's controls, as on the desktop.
    <div className="web-shell" data-layout={size} data-workbench="">
      <ConnectionBanner />
      <div className="web-body">
        {!phone && nav}
        {sideShown && (
          <aside {...region(side, 'web-side')} id={SIDE_ID}>
            <Suspense fallback={null}><Side /></Suspense>
          </aside>
        )}
        <main {...region('work', 'web-work')} data-hidden={workShown ? undefined : ''} inert={!workShown}>
          <EditorArea />
        </main>
        {screen === 'plugins' && (
          <section {...region('plugins', 'web-plugins')}>
            <Suspense fallback={<p role="status">{tx('Loading…')}</p>}>
              <WebPlugins />
            </Suspense>
          </section>
        )}
      </div>
      {phone && nav}
      <OverlayHost />
    </div>
  )
}
