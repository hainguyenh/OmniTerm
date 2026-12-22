/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Composer } from '../../ide/features/agents/Composer'
import { registerActions } from '../../ide/platform/actions'
import { usePlatform } from '../../ide/platform/platformInfo'
import { EmptyEditor } from '../../ide/workbench/EditorArea'
import { asBrowser } from './asBrowser'

const QUEUE = 'Queue a message for when the agent is done (⌘↵ sends it now)'
const QUEUE_SHIFT = 'Queue a message for when the agent is done (⌘⇧↵ sends it now)'
const platform = usePlatform.getState()
let leave = () => {}
let unregister = () => {}

const placeholder = (text: string) => {
  render(
    <Composer id="task" root="/work" projectRoot="/work" placeholder={text} commands={[]} history={[]} config={[]} onSubmit={vi.fn()} />,
  )
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' }).placeholder
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  usePlatform.setState({ os: 'windows' })
})

afterEach(() => {
  cleanup()
  leave()
  unregister()
  leave = unregister = () => {}
  usePlatform.setState(platform, true)
  vi.unstubAllGlobals()
})

describe('the empty editor', () => {
  const hints = () => screen.queryAllByRole('term').map((term) => term.textContent)

  it('names in a browser only what works there', () => {
    leave = asBrowser()
    unregister = registerActions([{ id: 'navigate.gotoFile', title: 'Go to File', run: () => {} }])
    render(<EmptyEditor />)
    expect(hints()).toEqual(['Go to File'])
  })

  it('keeps every hint on the desktop', () => {
    render(<EmptyEditor />)
    expect(hints()).toHaveLength(5)
  })
})

describe('the send keys in the message box', () => {
  it('are those of the system the browser runs on', () => {
    leave = asBrowser()
    expect(placeholder(QUEUE)).toContain('(Ctrl+Enter sends it now)')
    cleanup()
    expect(placeholder(QUEUE_SHIFT)).toContain('(Ctrl+Shift+Enter sends it now)')
  })

  it('stay as written on a Mac and in the desktop app', () => {
    expect(placeholder(QUEUE)).toBe(QUEUE)
    cleanup()
    leave = asBrowser()
    usePlatform.setState({ os: 'macos' })
    expect(placeholder(QUEUE)).toBe(QUEUE)
  })
})
