/**
 * A long press opens what a right click opens. Android raises `contextmenu` itself; iOS does not.
 */
export const LONG_PRESS_MS = 500
const MOVE_LIMIT = 10

export function installLongPress(root: Document = document): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let start = { x: 0, y: 0 }
  let fired = false
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const onStart = (event: TouchEvent) => {
    cancel()
    fired = false
    const target = event.target
    // Text fields and terminals keep the platform's own long press (selection, paste).
    if (event.touches.length !== 1 || !(target instanceof Element)) return
    if (target.closest('input, textarea, [contenteditable="true"], .xterm')) return
    const { clientX, clientY } = event.touches[0]
    start = { x: clientX, y: clientY }
    timer = setTimeout(() => {
      fired = true
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }))
    }, LONG_PRESS_MS)
  }
  const onMove = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > MOVE_LIMIT) cancel()
  }
  const onEnd = (event: TouchEvent) => {
    cancel()
    // The lifted finger must not also click, which would close the menu just opened.
    if (fired && event.cancelable) event.preventDefault()
    fired = false
  }
  const onNative = (event: Event) => {
    if (event.isTrusted) cancel()
  }
  root.addEventListener('touchstart', onStart, { capture: true, passive: true })
  root.addEventListener('touchmove', onMove, { capture: true, passive: true })
  root.addEventListener('touchend', onEnd, true)
  root.addEventListener('touchcancel', cancel, true)
  root.addEventListener('contextmenu', onNative, true)
  return () => {
    cancel()
    root.removeEventListener('touchstart', onStart, true)
    root.removeEventListener('touchmove', onMove, true)
    root.removeEventListener('touchend', onEnd, true)
    root.removeEventListener('touchcancel', cancel, true)
    root.removeEventListener('contextmenu', onNative, true)
  }
}
