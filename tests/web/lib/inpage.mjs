/**
 * Runs in the page before its own scripts (DevTools injects it, so the page's policy does not
 * apply to it): finds elements as a user would see them and measures the layout.
 */
function install() {
  document.addEventListener('securitypolicyviolation', (event) => {
    window.reportViolation(`${event.violatedDirective} ${event.blockedURI}`)
  })

  const rectOf = (element) => element.getBoundingClientRect()

  /** A box or switch inside a label is pressed as the whole label. */
  const targetOf = (element) =>
    element.matches('input[type="checkbox"], input[type="radio"], [role="switch"]') ? (element.closest('label') ?? element) : element

  const visible = (element) => {
    const target = targetOf(element)
    const box = rectOf(target)
    if (box.width < 1 || box.height < 1) return false
    if (target.closest('[inert]')) return false
    return target.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }

  const nameOf = (element) =>
    (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim()

  /** Whether a press in the middle of `element` lands on it. */
  const onTop = (element) => {
    const box = rectOf(targetOf(element))
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return !!hit && (element.contains(hit) || hit.contains(element) || hit.closest('label')?.contains(element))
  }

  const find = (css, pattern) => {
    const wanted = pattern === null ? null : new RegExp(pattern)
    return (
      [...document.querySelectorAll(css)].find(
        (element) => visible(element) && (!wanted || wanted.test(nameOf(element))),
      ) ?? null
    )
  }

  const point = (element) => {
    if (!element || element.disabled) return null
    targetOf(element).scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (!onTop(element)) return null
    const box = rectOf(targetOf(element))
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  }

  const describe = (element) => {
    const box = rectOf(element)
    const kind = element.getAttribute('role') ?? element.tagName.toLowerCase()
    const hint = nameOf(element) || element.getAttribute('title') || element.className.toString()
    return `${kind} "${hint.slice(0, 40)}" ${Math.round(box.width)}x${Math.round(box.height)}`
  }

  /** Whether something between `element` and the page scrolls sideways, so it is reachable. */
  const scrolls = (element) => {
    for (let at = element.parentElement; at; at = at.parentElement) {
      const overflow = getComputedStyle(at).overflowX
      if ((overflow === 'auto' || overflow === 'scroll') && at.scrollWidth > at.clientWidth + 1) return true
    }
    return false
  }

  const CONTROLS =
    'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="treeitem"], [role="checkbox"], [role="switch"]'

  /** Controls a finger can reach now that are under `least` pixels either way. */
  const small = (least) =>
    [...document.querySelectorAll(CONTROLS)]
      .filter((element) => {
        // xterm's and CodeMirror's hidden helper fields follow the caret and are never tapped.
        if (element.matches('.xterm-helper-textarea')) return false
        if (!visible(element) || !onTop(element)) return false
        const box = rectOf(targetOf(element))
        return box.width < least - 0.5 || box.height < least - 0.5
      })
      .map(describe)

  /** What makes the screen wider than it is. */
  const sideways = () => {
    const found = []
    const page = document.scrollingElement
    if (page.scrollWidth > innerWidth + 1) found.push(`the page is ${page.scrollWidth}px wide`)
    if (window.scrollX) found.push(`the page is scrolled ${window.scrollX}px`)
    for (const element of document.body.querySelectorAll('*')) {
      // The terminal, the editor's lines, the key bar and a tab strip (which has a menu of all
      // tabs) are meant to scroll on their own.
      if (element.closest('.xterm, .cm-scroller, .web-keys, [role="tablist"]') || !visible(element)) continue
      const overflow = getComputedStyle(element).overflowX
      if ((overflow === 'auto' || overflow === 'scroll') && element.scrollWidth > element.clientWidth + 1) {
        found.push(`scrolls sideways: ${describe(element)} holds ${element.scrollWidth}px`)
      }
      if (element.matches(CONTROLS) && rectOf(element).right > innerWidth + 1 && !scrolls(element)) {
        found.push(`off the right edge: ${describe(element)}`)
      }
    }
    return found
  }

  window.__t = { find, point, small, sideways }
}

export const INJECTED = `(${install.toString()})()`
