/** A session a browser started: it gets a tab without taking the pane or the keyboard. */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
})

import { initialTabsState, openTab, type TabsState } from '../../ide/editor/core/model/tabs'
import type { SessionBridgeApi, SessionInfo } from '../sessions/sessionBridge'
import { sessionInput } from '../sessions/sessionInput'
import { createSessionTabsReconciler, type ReconcilerHost } from '../sessions/sessionTabsReconciler'
import {
  focusHeld,
  FOCUS_HOLD_MS,
  markQuietSession,
  resetQuietSessions,
  takeFailedQuietStarts,
} from '../sessions/quietSessions'

const session = (id: string, workspaceId = 'w1'): SessionInfo => ({
  id, connId: id, name: id, connType: 'LOCAL', workspaceId,
  status: 'connected', busy: false, cwd: null, hasCommand: false,
})

function harness(tabs: TabsState = initialTabsState()) {
  const state = { tabs, sessions: [] as SessionInfo[], workspace: 'w1' }
  const host: ReconcilerHost = {
    tabs: () => state.tabs,
    setTabs: (next) => {
      state.tabs = next
    },
    bridge: () => ({ sessions: state.sessions, restoreSettled: true, legacyLayout: null, api: {} as SessionBridgeApi }),
    consumeLegacyLayout: () => {},
    projectOpening: () => false,
    hasProject: () => true,
    workspacesLoaded: () => true,
    selectedWorkspace: () => state.workspace,
    closeTab: async () => true,
    closeTabSilently: async () => {},
    openAndShow: vi.fn(async (input) => {
      state.tabs = openTab(state.tabs, state.tabs.activePane, input).state
    }),
    isClosePending: () => false,
    isDocked: () => false,
    now: () => 0,
  }
  const pane = () => state.tabs.panes[state.tabs.activePane]!
  return {
    state,
    host,
    reconciler: createSessionTabsReconciler(host),
    keys: () => pane().tabs.map((tab) => tab.input.key),
    shown: () => pane().tabs.find((tab) => tab.id === pane().active)?.input.key,
  }
}

const withFile = (preview: boolean) => {
  const empty = initialTabsState()
  const input = { kind: 'file', key: 'file:/a.ts', path: '/a.ts', data: {} }
  return openTab(empty, empty.activePane, input, { preview }).state
}

afterEach(() => {
  resetQuietSessions()
  vi.useRealTimers()
})

describe('a quiet session', () => {
  it('gets a background tab and leaves what is shown, a preview included', async () => {
    const { state, host, reconciler, keys, shown } = harness(withFile(true))
    await reconciler.run()
    markQuietSession('web')
    state.sessions = [session('web')]
    await reconciler.run()
    expect(keys()).toEqual(['file:/a.ts', sessionInput('web').key])
    expect(shown()).toBe('file:/a.ts')
    expect(host.openAndShow).not.toHaveBeenCalled()
    expect(focusHeld('web')).toBe(false)
  })

  it('fills an empty pane without taking the keyboard', async () => {
    vi.useFakeTimers()
    const { state, reconciler, shown } = harness()
    await reconciler.run()
    markQuietSession('web')
    state.sessions = [session('web')]
    await reconciler.run()
    expect(shown()).toBe(sessionInput('web').key)
    // Held while the pane settles, then given up: a later click focuses as usual.
    expect(focusHeld('web')).toBe(true)
    expect(focusHeld('web')).toBe(true)
    vi.advanceTimersByTime(FOCUS_HOLD_MS)
    expect(focusHeld('web')).toBe(false)
  })

  it('of another workspace gets its tab when that workspace is shown', async () => {
    const { state, host, reconciler, keys } = harness()
    await reconciler.run()
    markQuietSession('web')
    state.sessions = [session('web', 'w2')]
    await reconciler.run()
    expect(keys()).toEqual([])
    state.workspace = 'w2'
    reconciler.projectSettled()
    await reconciler.run()
    expect(keys()).toEqual([sessionInput('web').key])
    expect(host.openAndShow).not.toHaveBeenCalled()
  })

  it('that never started is named once; one that ran and then failed is not', () => {
    markQuietSession('bad')
    markQuietSession('good')
    expect(takeFailedQuietStarts({ bad: 'connecting', good: 'connected' })).toEqual([])
    expect(takeFailedQuietStarts({ bad: 'error', good: 'error', other: 'error' })).toEqual(['bad'])
    expect(takeFailedQuietStarts({ bad: 'error', good: 'error' })).toEqual([])
  })
})
