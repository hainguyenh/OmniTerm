/**
 * Keeps the page as tall as what the on-screen keyboard leaves visible, so that the composer and
 * the terminal's last line stay above it.
 */
export const VIEWPORT_HEIGHT = '--web-height'

export function installViewportHeight(view: VisualViewport | null = window.visualViewport): () => void {
  const root = document.documentElement
  if (!view) return () => {}
  const apply = () => {
    // A pinch zoom shrinks the visual viewport too, and must not squeeze the page.
    if (view.scale > 1.01) return
    root.style.setProperty(VIEWPORT_HEIGHT, `${Math.round(view.height)}px`)
    // iOS scrolls the page to the focused field even though the page already fits.
    window.scrollTo(0, 0)
  }
  apply()
  view.addEventListener('resize', apply)
  view.addEventListener('scroll', apply)
  return () => {
    view.removeEventListener('resize', apply)
    view.removeEventListener('scroll', apply)
    root.style.removeProperty(VIEWPORT_HEIGHT)
  }
}
