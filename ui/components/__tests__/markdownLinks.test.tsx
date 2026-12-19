/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { onMarkdownLinkClick } from '../markdownLinks'

const { openFile, openExternalUrl } = vi.hoisted(() => ({ openFile: vi.fn(), openExternalUrl: vi.fn() }))
vi.mock('../../ide/workbench/contributions', () => ({ maybeEditorService: () => ({ openFile }) }))
vi.mock('../../ide/platform/openUrl', () => ({ openExternalUrl }))

function click(html: string, path: string | undefined, selector = 'a') {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.append(root)
  const event = { target: root.querySelector(selector), preventDefault: vi.fn() }
  onMarkdownLinkClick(event, path, root)
  return { root, event }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.resetAllMocks()
})

describe('Markdown preview links', () => {
  it('opens a relative file link in an editor tab instead of loading it in the app window', () => {
    const { event } = click('<a href="docs/video-card.md">Video card</a>', 'D:/work/topic/AGENTS.md')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(openFile).toHaveBeenCalledWith('D:/work/topic/docs/video-card.md', { focus: true })
  })

  it('keeps line fragments and parent folders', () => {
    click('<a href="../src/main.ts#L12">main</a>', '/repo/docs/README.md')
    expect(openFile).toHaveBeenCalledWith('/repo/src/main.ts', { focus: true, selection: { line: 11, col: 0 } })
  })

  it('sends web links to the system browser', () => {
    openExternalUrl.mockResolvedValue(undefined)
    const { event } = click('<a href="https://example.com/a">web</a>', '/repo/README.md')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(openExternalUrl).toHaveBeenCalledWith('https://example.com/a')
    expect(openFile).not.toHaveBeenCalled()
  })

  it('scrolls to an in-page heading', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const { root } = click('<a href="#read-first">go</a><h2>Read first</h2>', '/repo/README.md')
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(scroll.mock.contexts[0]).toBe(root.querySelector('h2'))
    expect(openFile).not.toHaveBeenCalled()
  })

  it('blocks unknown schemes and leaves non-link clicks alone', () => {
    const { event } = click('<a href="javascript:alert(1)">x</a>', '/repo/README.md')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(openFile).not.toHaveBeenCalled()
    expect(openExternalUrl).not.toHaveBeenCalled()
    const plain = click('<p>text</p>', '/repo/README.md', 'p')
    expect(plain.event.preventDefault).not.toHaveBeenCalled()
  })
})
