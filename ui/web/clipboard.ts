/** `plugin:clipboard-manager|*` on the browser's clipboard, which only a secure context has. */
import { tx } from '../ide/platform/i18n'

import { WebUnsupportedError } from './webMode'

/** The pre-`navigator.clipboard` way, which still works over plain HTTP from a click. */
function copyWithTextarea(text: string): boolean {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.setAttribute('aria-hidden', 'true')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  // Inside an open dialog, or its focus trap takes the focus back before the copy.
  const host = previous?.closest('[role="dialog"]') ?? document.body
  host.appendChild(area)
  area.focus({ preventScroll: true })
  area.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
    previous?.focus({ preventScroll: true })
  }
}

const copyFallback = (text: string): void => {
  if (!copyWithTextarea(text)) {
    throw new WebUnsupportedError(
      tx('The browser did not allow copying. Without HTTPS, select the text and copy it yourself.'),
    )
  }
}

export function copyText(text: string): Promise<void> | void {
  if (!navigator.clipboard?.writeText) return copyFallback(text)
  return navigator.clipboard.writeText(text).catch(() => copyFallback(text))
}

export function pasteText(): Promise<string> {
  if (!navigator.clipboard?.readText) {
    throw new WebUnsupportedError(tx("Reading the clipboard needs HTTPS. Use the browser's own Paste instead."))
  }
  return navigator.clipboard.readText()
}
