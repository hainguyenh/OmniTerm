/**
 * @vitest-environment jsdom
 */
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ rendered: [] as unknown[], web: false, webLoaded: 0 }))

function App() {
  return null
}
function WebApp() {
  return null
}

vi.mock('../boot', () => ({}))
vi.mock('react-dom/client', () => ({
  default: { createRoot: () => ({ render: (tree: unknown) => mocks.rendered.push(tree) }) },
}))
vi.mock('../../App.tsx', () => ({ default: App }))
vi.mock('../WebApp', () => {
  mocks.webLoaded += 1
  return { WebApp }
})
vi.mock('../webMode', () => ({ isWeb: () => mocks.web }))
vi.mock('../../components/OverlayBar.tsx', () => ({ default: () => null }))
vi.mock('../../components/RootErrorBoundary', () => ({ RootErrorBoundary: () => null }))
vi.mock('../../components/Tooltip.tsx', () => ({ GlobalButtonTooltips: () => null }))
vi.mock('../../omnitermAPI', () => ({ initTauriBridge: () => {} }))
vi.mock('../../diag', () => ({ silenceConsole: () => {} }))
vi.mock('../../utils/externalLinkGuard', () => ({ guardExternalLinks: () => {} }))
vi.mock('../../ide/platform/auxWindow', () => ({ auxiliaryWindow: () => null }))

const view = async (): Promise<unknown> => {
  await import('../../main')
  await vi.waitFor(() => expect(mocks.rendered).toHaveLength(1))
  const tree = mocks.rendered[0] as ReactElement<{ children: ReactNode[] }>
  const first = tree.props.children[0]
  return isValidElement(first) ? first.type : first
}

describe('the root view', () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.rendered.length = 0
  })

  it('is the desktop shell in the desktop app, which never loads the browser layout', async () => {
    mocks.web = false
    expect(await view()).toBe(App)
    expect(mocks.webLoaded).toBe(0)
  })

  it('is the browser layout in a page served by Web Access', async () => {
    mocks.web = true
    expect(await view()).toBe(WebApp)
  })
})
