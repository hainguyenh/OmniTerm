import { resolveLink, slugify } from '../ide/features/viewers/markdown/render'
import { openExternalUrl } from '../ide/platform/openUrl'
import { maybeEditorService } from '../ide/workbench/contributions'

/** The heading in `root` whose text slugs to `id`, as GitHub names heading anchors. */
function headingFor(root: HTMLElement, id: string): Element | undefined {
  const slug = slugify(id)
  return [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((h) => slugify(h.textContent ?? '') === slug)
}

/**
 * Handles a click in the rendered Markdown of `path`. A link must never load in
 * the app's own webview: that replaces OmniTerm with the target. Web and mail
 * links open in the system browser, anchors scroll the preview, and file links
 * (relative to `path`) open in an editor tab.
 */
export function onMarkdownLinkClick(event: { target: EventTarget | null; preventDefault(): void }, path: string | undefined, root: HTMLElement | null): void {
  const anchor = event.target instanceof Element ? event.target.closest('a') : null
  if (!anchor) return
  event.preventDefault()
  const href = anchor.getAttribute('href') ?? ''
  const target = path ? resolveLink(path, href) : /^(https?|mailto):/i.test(href.trim()) ? resolveLink('/', href) : null
  if (!target) return
  const scrollTo = (id: string) => (root && headingFor(root, id))?.scrollIntoView()
  if (target.kind === 'external') void openExternalUrl(target.url).catch(() => {})
  else if (target.kind === 'anchor') scrollTo(target.id)
  else if (target.path === path && target.anchor) scrollTo(target.anchor)
  else
    void maybeEditorService()?.openFile(target.path, {
      focus: true,
      ...(target.line !== undefined ? { selection: { line: target.line, col: 0 } } : {}),
    })
}
