/** A terminal of the desktop: its replay, and typing that reaches the server byte for byte. */
import assert from 'node:assert/strict'

import { CTRL, sleep } from '../lib/page.mjs'
import { go, hasText, measure } from './common.mjs'

const ROWS = `(document.querySelector('.web-terminal .xterm-rows')?.textContent ?? '')`
const replays = `${ROWS}.split('replayed').length - 1`

const typed = (demo, from) =>
  Buffer.concat(demo.log.slice(from).filter((line) => line.input).map((line) => Buffer.from(line.bytes)))

/** Waits until the server has as many bytes as expected, then compares them all. */
async function received(demo, from, expected) {
  const wanted = Buffer.from(expected, 'utf8')
  for (let waited = 0; waited < 10_000 && typed(demo, from).length < wanted.length; waited += 100) {
    await sleep(100)
  }
  // Anything sent twice would still be on its way.
  await sleep(300)
  assert.equal(JSON.stringify(typed(demo, from).toString('utf8')), JSON.stringify(expected))
}

async function pressSpecials({ page }) {
  if (page.touch) {
    for (const name of ['Escape', 'Up arrow', 'Tab', 'Ctrl+C']) {
      await page.press(`.web-keys button[aria-label="${name}"]`)
    }
    // Ctrl from the key bar applies to the next key of the keyboard.
    await page.press('.web-keys button', /^Ctrl$/)
    await page.key('d')
    return '\u001b\u001b[A\t\u0003\u0004'
  }
  await page.key('Escape')
  await page.key('ArrowUp')
  await page.key('Tab')
  await page.key('c', CTRL)
  await page.key('d', CTRL)
  return '\u001b\u001b[A\t\u0003\u0004'
}

export async function terminals(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Sessions')
  await page.waitFor(hasText('demo-project · codex'), 'the folder it runs in and its agent')
  await page.press('section[aria-label="Terminals"] button[aria-label="Rename…"]')
  await page.waitFor(`document.querySelector('[role="dialog"] input')?.value === 'Demo shell'`, 'the name to change')
  await measure(ctx, 'rename')
  await page.evaluate(`document.querySelector('[role="dialog"] input').select()`)
  await page.insert('Mock server')
  await page.key('Enter')
  const renamed = await demo.called('session_rename')
  assert.deepEqual(renamed.args, { id: 'demo-terminal_0a1b2c3d', name: 'Mock server' })
  await page.waitFor(hasText('Mock server'))
  await page.press('.web-row', /Mock server/)
  const attach = await demo.called('attach_session')
  assert.equal(attach.args.id, 'demo-terminal_0a1b2c3d')
  await page.waitFor(`${ROWS}.includes('echo replayed')`, 'the replay')
  assert.equal(await page.evaluate(replays), 2, 'the replay is shown once: command and output')
  await demo.called('resize_session')
  await measure(ctx, 'terminal')

  await page.press('.web-terminal .xterm-screen')
  const from = demo.mark()
  for (const char of 'echo hi') await page.key(char)
  await page.key('Enter')
  await received(demo, from, 'echo hi\r')

  const specials = demo.mark()
  const expected = await pressSpecials(ctx)
  await received(demo, specials, expected)

  // Faster than any typing: nothing may overtake anything.
  const burst = Array.from({ length: 120 }, (_, i) => 'abcdefghij'[i % 10]).join('')
  const fast = demo.mark()
  await Promise.all([...burst].map((char) => page.key(char)))
  await page.insert('blåbær ✓')
  await received(demo, fast, `${burst}blåbær ✓`)
  await page.waitFor(`${ROWS}.includes('blåbær')`, 'the echo')
  await measure(ctx, 'terminal-typed')
}
