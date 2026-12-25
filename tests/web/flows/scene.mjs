/** What the chat-screen flows share: the demo chat, its message box, and both themes. */
import { go, hasText } from './common.mjs'

export const INPUT = 'textarea[aria-label="Message"]'
export const valueOf = `document.querySelector('${INPUT}').value`

/** Brings the demo chat to the front. */
export async function openChat(ctx) {
  const { page } = ctx
  await go(ctx, 'Sessions')
  await page.press('.web-row', /Greet|Mock chat/)
  await page.waitFor(hasText('Done: the demo project greets people.'), 'the made-up conversation')
}

export async function clearInput({ page }) {
  if ((await page.evaluate(valueOf)) === '') return
  await page.press(INPUT)
  await page.evaluate(`document.querySelector('${INPUT}').select()`)
  await page.key('Backspace')
  await page.waitFor(`${valueOf} === ''`, 'an empty box')
}

/** Switches the theme from the Sessions screen, where the button is, and comes back to the chat. */
async function setTheme(ctx, theme) {
  await go(ctx, 'Sessions')
  const button = theme === 'dark' ? /^Dark Theme$/ : /^Light Theme$/
  await ctx.page.see('button', /^(Dark|Light) Theme$/)
  if (await ctx.page.exists('button', button)) await ctx.page.press('button', button)
  await openChat(ctx)
}

/** Runs `look` in the dark theme and then the light one, and leaves it dark. */
export async function themes(ctx, look) {
  for (const theme of ['light', 'dark']) {
    await setTheme(ctx, theme)
    await look(theme)
  }
}
