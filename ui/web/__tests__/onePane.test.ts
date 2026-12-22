// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useTabs } from '../../ide/editor/core/controller'
import { initialTabsState, mergePanes, openTab, paneIds, splitPane, type TabsState } from '../../ide/editor/core/model/tabs'
import { keepOnePaneOnPhones } from '../onePane'

const file = (name: string) => ({ kind: 'file', key: `file:${name}`, path: name })

function open(state: TabsState, name: string): TabsState {
  return openTab(state, state.activePane, file(name)).state
}

function split(): TabsState {
  const second = open(open(initialTabsState(), 'a'), 'b')
  // The new pane starts with a copy of `b`, then opens `c`.
  const right = splitPane(second, second.activePane, 'row')
  return open(right.state, 'c')
}

const names = (state: TabsState) =>
  paneIds(state).map((id) => state.panes[id]!.tabs.map((tab) => tab.input.path))

function browser(width: number, web = true): void {
  window.innerWidth = width
  if (!web) return
  const meta = document.createElement('meta')
  meta.name = 'omniterm-web'
  document.head.append(meta)
}

let dispose = () => {}
beforeEach(() => useTabs.setState(initialTabsState(), true))
afterEach(() => {
  dispose()
  dispose = () => {}
  document.head.replaceChildren()
  window.innerWidth = 1024
})

describe('mergePanes', () => {
  it('gathers every tab once and keeps the shown one in front', () => {
    const before = split()
    const shown = before.panes[before.activePane]!.active
    const after = mergePanes(before)
    expect(names(after)).toEqual([['a', 'b', 'c']])
    expect(after.panes[after.activePane]!.active).toBe(shown)
    expect(new Set(after.panes[after.activePane]!.mru).size).toBe(3)
  })

  it('shows a tab of the other pane when the active one is empty, and leaves one pane as it is', () => {
    const one = open(initialTabsState(), 'a')
    expect(mergePanes(one)).toBe(one)
    const after = mergePanes(splitPane(one, one.activePane, 'row', false).state)
    expect(names(after)).toEqual([['a']])
    expect(after.panes[after.activePane]!.active).toBe(one.panes[one.activePane]!.active)
  })
})

describe('keepOnePaneOnPhones', () => {
  it('merges a split that was restored or made on a phone', async () => {
    browser(390)
    useTabs.setState(split(), true)
    dispose = keepOnePaneOnPhones()
    await Promise.resolve()
    expect(names(useTabs.getState())).toEqual([['a', 'b', 'c']])
    useTabs.setState((state) => splitPane(state, state.activePane, 'row').state, true)
    await Promise.resolve()
    expect(names(useTabs.getState())).toEqual([['a', 'b', 'c']])
  })

  it('waits until the window is as narrow as a phone', async () => {
    browser(820)
    useTabs.setState(split(), true)
    dispose = keepOnePaneOnPhones()
    await Promise.resolve()
    expect(names(useTabs.getState())).toHaveLength(2)
    window.innerWidth = 390
    window.dispatchEvent(new Event('resize'))
    await Promise.resolve()
    expect(names(useTabs.getState())).toHaveLength(1)
  })

  it('leaves a narrow desktop window alone', async () => {
    browser(390, false)
    useTabs.setState(split(), true)
    dispose = keepOnePaneOnPhones()
    await Promise.resolve()
    expect(names(useTabs.getState())).toHaveLength(2)
  })
})
