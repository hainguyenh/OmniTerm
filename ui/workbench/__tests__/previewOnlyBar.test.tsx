/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const markdown = vi.hoisted(() => ({ text: '<h1>Hi</h1>' }))
const executed = vi.hoisted(() => [] as Array<{ action: string; arg?: unknown }>)
vi.mock('../../ide/platform/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ide/platform/actions')>()),
  executeAction: (action: string, arg?: unknown) => {
    executed.push({ action, arg })
    return Promise.resolve()
  },
}))
vi.mock('../../ide/editor/core/controller', () => ({
  editorController: () => ({
    manager: { get: () => ({ sync: { localText: { toString: () => markdown.text } } }) },
    slotFor: () => null,
  }),
}))

import { selectableText } from '../../ide/ui'
import { useProject } from '../../ide/platform/project'
import { PreviewWrapper } from '../previews/PreviewWrapper'
import { usePreviewModeStore } from '../previews/previewKinds'

describe('HTML preview only mode', () => {
  beforeEach(() => {
    markdown.text = '<h1>Hi</h1>'
    executed.length = 0
    act(() => usePreviewModeStore.setState({ modes: { t1: 'preview' } }))
  })

  it('keeps a bar to go back to the editor, even though the preview is an iframe', () => {
    render(<PreviewWrapper kind="html" path="/w/index.html" tabId="t1" />)
    const bar = screen.getByTestId('preview-only-bar')
    expect(bar.textContent).toContain('index.html')
    fireEvent.click(screen.getByRole('button', { name: 'Editor only' }))
    expect(usePreviewModeStore.getState().modes.t1).toBe('code')
  })

  it('hides the editor from the corner-actions lookup so the floating editor actions show up in every preview kind', () => {
    for (const kind of ['html', 'csv', 'svg', 'markdown', 'json-graph'] as const) {
      const { container, unmount } = render(
        <PreviewWrapper kind={kind} path={`/w/a.${kind}`} tabId="t1"><div className="cm-omniterm-corner" /></PreviewWrapper>,
      )
      const corner = container.querySelector('.cm-omniterm-corner')!
      expect(corner.closest('[aria-hidden="true"]'), kind).not.toBeNull()
      act(() => usePreviewModeStore.setState({ modes: { t1: 'split' } }))
      expect(corner.closest('[aria-hidden="true"]'), kind).toBeNull()
      act(() => usePreviewModeStore.setState({ modes: { t1: 'preview' } }))
      unmount()
    }
  })

  it('opens the file in the browser through the local server', () => {
    render(<PreviewWrapper kind="html" path="/w/index.html" tabId="t1" />)
    fireEvent.click(screen.getByTestId('preview-open-in-browser'))
    expect(executed).toEqual([{ action: 'web.openInBrowser', arg: { path: '/w/index.html' } }])
  })

  it('offers no browser button for other previews and no bar outside preview-only', () => {
    render(<PreviewWrapper kind="csv" path="/w/a.csv" tabId="t1" />)
    expect(screen.queryByTestId('preview-open-in-browser')).toBeNull()
    act(() => usePreviewModeStore.setState({ modes: { t1: 'split' } }))
    expect(screen.queryByTestId('preview-only-bar')).toBeNull()
  })

  it('uses the shared Markdown Explorer preference in the actual workbench preview', () => {
    markdown.text = '# Readme\n\n## Example\n\n![External](https://example.com/pixel.png)'
    const initial = useProject.getState()
    try {
      act(() => useProject.setState({ settings: null }))
      const { container } = render(<PreviewWrapper kind="markdown" path="/w/a.md" tabId="t1" />)
      const preview = container.querySelector('.markdown-preview')
      expect(screen.getByRole('navigation', { name: 'On this page' })).toBeInTheDocument()
      expect(container.querySelector('img')).toBeNull()
      act(() => useProject.setState({
        settings: { languages: { markdown: { explorerPreview: false } } } as typeof initial.settings,
      }))
      expect(screen.queryByRole('navigation', { name: 'On this page' })).not.toBeInTheDocument()
      expect(container.querySelector('.markdown-preview')).toBe(preview)
      expect(container.querySelector('img')).toHaveAttribute('src', 'https://example.com/pixel.png')
    } finally {
      act(() => useProject.setState(initial, true))
    }
  })

  // Regression: the workbench body is unselectable, and the preview never opted back in, so text
  // in Preview only could not be selected with the mouse or copied.
  it('lets the user select the rendered file with the mouse and copy it', () => {
    render(<PreviewWrapper kind="markdown" path="/w/a.md" tabId="t1" />)
    const content = screen.getByTestId('preview-content')
    expect(content.className).toContain(selectableText)
    expect(content.tabIndex).toBe(-1)

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    content.innerHTML = '<p>copy me</p>'
    const range = document.createRange()
    range.selectNodeContents(content.firstChild!)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    fireEvent.keyDown(content, { key: 'c', ctrlKey: true })
    expect(writeText).toHaveBeenCalledWith('copy me')
  })
})
