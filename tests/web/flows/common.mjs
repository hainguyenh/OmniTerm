/** What every flow uses: moving between screens and measuring each one. */
import { CTRL } from '../lib/page.mjs'

export const PHONE = 700
export const DESKTOP = 1100
export const TOUCH_TARGET = 40

/** Shows a screen the way a user does: the bottom bar on a phone, the rail otherwise. */
export async function go({ page }, screen) {
  if (page.width < PHONE) return page.press('.web-bottom button', new RegExp(`^${screen}$`))
  const plugins = await page.exists('.web-plugins')
  // Beside the other screens the editor is always there; only Plugins covers it.
  if (screen === 'Work') {
    if (plugins) await page.press('.web-rail button', /^Sessions$/)
    return
  }
  const open = screen === 'Plugins' ? plugins : !plugins && (await page.exists(`aside[aria-label="${screen}"]`))
  if (!open) await page.press('.web-rail button', new RegExp(`^${screen}$`))
}

/** A screenshot of this screen, with what is wrong with its layout remembered for the end. */
export async function measure({ page, sideways, small }, name) {
  await page.shot(name)
  for (const found of await page.evaluate('window.__t.sideways()')) sideways.add(`${name}: ${found}`)
  if (!page.touch) return
  for (const found of await page.evaluate(`window.__t.small(${TOUCH_TARGET})`)) {
    small.add(`${name}: ${found}`)
  }
}

export const hasText = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`

/** Saves as this device would: Ctrl+S with a keyboard, leaving the editor with a finger. */
export async function save(ctx) {
  if (!ctx.page.touch) return ctx.page.key('s', CTRL)
  await ctx.page.evaluate('document.activeElement?.blur()')
}

/** Brings an editor tab to the front. */
export async function showTab({ page }, name) {
  await page.press('[role="tab"]', name)
  const selected = `[...document.querySelectorAll('[role="tab"][aria-selected="true"]')].some((t) => ${name}.test(t.textContent))`
  await page.waitFor(selected, `the ${name} tab in front`)
}
