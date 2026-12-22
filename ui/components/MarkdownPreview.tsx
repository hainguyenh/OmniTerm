import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { MarkdownExplorerOutline } from '../ide/features/viewers/markdown/MarkdownExplorer'
import explorerStyles from '../ide/features/viewers/markdown/MarkdownExplorer.module.css'
import { onMarkdownLinkClick } from './markdownLinks'
import { Tooltip } from './Tooltip'

/**
 * Rendered Markdown (with Mermaid fenced blocks) for the file editor's Preview mode.
 *
 * Markdown parsing itself is synchronous and cannot hang, but a Mermaid diagram's render is async and
 * can be slow or simply never resolve on malformed/huge input. `onFallback` fires once — either because
 * every Mermaid block hasn't settled within `RENDER_TIMEOUT_MS`, or because rendering threw outright —
 * and the caller's job is to drop back to the plain text view it already had.
 */
const RENDER_TIMEOUT_MS = 10_000

interface MarkdownPreviewProps {
  content: string
  onFallback: () => void
  explorer?: boolean
  /** The previewed file: relative links resolve against it. */
  path?: string
}

/** Catches a render throw from ReactMarkdown/remark-gfm (e.g. pathological input) that a try/catch
 *  around a synchronous call cannot: render errors surface through React's own error path. */
class MarkdownErrorBoundary extends React.Component<
  { onError: () => void; children: React.ReactNode },
  { errored: boolean }
> {
  state = { errored: false }
  static getDerivedStateFromError() {
    return { errored: true }
  }
  componentDidCatch() {
    this.props.onError()
  }
  render() {
    return this.state.errored ? null : this.props.children
  }
}

/** One ```mermaid``` fenced block: renders to SVG via a dynamic import (mermaid is sizable and only
 *  needed once a file with a diagram is actually previewed), falling back to the raw source on error. */
const MermaidBlock: React.FC<{ code: string; onSettled: () => void }> = ({ code, onSettled }) => {
  const [svg, setSvg] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  // A DOM id mermaid needs for the SVG it builds — not a security-sensitive id, just unique per block.
  const idRef = useRef(`mermaid-preview-${Math.random().toString(36).slice(2)}`)
  const settledRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const settle = () => {
      if (settledRef.current) return
      settledRef.current = true
      onSettled()
    }
    import('mermaid')
      .then(({ default: mermaid }) => {
        // 'strict' (the default) sanitizes HTML in labels — diagrams come from files in the user's
        // workspace, not content this app should trust outright.
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' })
        return mermaid.render(idRef.current, code)
      })
      .then(({ svg: rendered }) => {
        if (cancelled) return
        setSvg(rendered)
        settle()
      })
      .catch(() => {
        if (cancelled) return
        setFailed(true)
        settle()
      })
    return () => { cancelled = true }
  }, [code, onSettled])

  if (failed) {
    return <pre className="markdown-mermaid-fallback">{code}</pre>
  }
  if (!svg) {
    return <div className="markdown-mermaid-loading">Rendering diagram…</div>
  }
  return <div className="markdown-mermaid" dangerouslySetInnerHTML={{ __html: svg }} />
}

const MarkdownPreview: React.FC<MarkdownPreviewProps> = ({ content, onFallback, explorer = false, path }) => {
  const preview = useRef<HTMLDivElement>(null)
  const settledCount = useRef(0)
  const handleSettled = useCallback(() => { settledCount.current += 1 }, [])

  // ReactMarkdown uses the component function as the element type. A layout
  // change must not remount settled diagrams. A source edit starts a new
  // generation because the watchdog resets its settled count.
  const { code, mermaidCount } = useMemo(() => {
    const code: NonNullable<Components['code']> = ({ className, children }) => {
      const lang = /language-(\w+)/.exec(className ?? '')?.[1]
      if (lang === 'mermaid') {
        return <MermaidBlock code={String(children).replace(/\n$/, '')} onSettled={handleSettled} />
      }
      return <code className={className}>{children}</code>
    }
    return { code, mermaidCount: (content.match(/```mermaid\b/g) ?? []).length }
  }, [content, handleSettled])

  // One watchdog per render of this file's content: if any Mermaid block is still unsettled when it
  // fires, the preview as a whole is judged to have failed and the caller switches back to raw view.
  useEffect(() => {
    settledCount.current = 0
    if (mermaidCount === 0) return
    const timer = setTimeout(() => {
      if (settledCount.current < mermaidCount) onFallback()
    }, RENDER_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [content, mermaidCount, onFallback])

  const components = useMemo<Components>(() => ({
    code,
    // The classic renderer remains unchanged. The new workbench reader
    // never fetches a document-supplied image URL.
    ...(explorer && {
      img: ({ alt }: { alt?: string }) => (
        <Tooltip content="Image not loaded in the offline preview" placement="top">
          <span>{alt}</span>
        </Tooltip>
      ),
    }),
  }), [code, explorer])

  return (
    <>
      <div
        ref={preview}
        onClick={(event) => onMarkdownLinkClick(event, path, preview.current)}
        className={`markdown-preview w-full h-full overflow-auto p-4 ${explorer ? explorerStyles.legacyReading : ''}`.trim()}
      >
        <MarkdownErrorBoundary onError={onFallback}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={components}
          >
            {content}
          </ReactMarkdown>
        </MarkdownErrorBoundary>
      </div>
      {explorer && <MarkdownExplorerOutline preview={preview} revision={content} />}
    </>
  )
}

export default MarkdownPreview
