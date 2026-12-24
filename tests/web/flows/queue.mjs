/** The chat's queued messages (drag, keys, menu, merge) and the argument hint of a command. */
import assert from 'node:assert/strict'

import { sleep } from '../lib/page.mjs'
import { TOUCH_TARGET, measure } from './common.mjs'
import { INPUT, clearInput, openChat, themes, valueOf } from './scene.mjs'

const ORDER = `[...document.querySelectorAll('[data-queued]')].map((row) => row.querySelector('span').textContent.split(':')[0])`
const HANDLE = (n) => `document.querySelectorAll('[data-queued] [data-handle]')[${n}]`
const CENTRE = (element, dy = 0) =>
  `(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 + ${dy} }))(${element}.getBoundingClientRect())`

/** Every control of every queued row: inside the screen, inside its row, and big enough. */
const ROW_CONTROLS = `[...document.querySelectorAll('[data-queued]')].flatMap((row) => {
  const outer = row.getBoundingClientRect()
  return [...row.querySelectorAll('button')].map((button) => {
    const box = button.getBoundingClientRect()
    return { name: button.getAttribute('aria-label'), width: box.width, height: box.height,
      inside: box.left >= outer.left - 1 && box.right <= Math.min(outer.right, innerWidth) + 1 }
  })
})`

const ordered = async (page, expected) => {
  await page.waitFor(`${ORDER}.join() === ${JSON.stringify(expected.join())}`, `the order ${expected}`)
}

export async function queuesMessages(ctx) {
  const { page, demo } = ctx
  demo.send({ scene: { status: 'running', queue: true } })
  await openChat(ctx)
  await ordered(page, ['First queued', 'Second queued', 'Third queued'])

  await themes(ctx, async (theme) => {
    await measure(ctx, `queue-${theme}`)
  })
  for (const control of await page.evaluate(ROW_CONTROLS)) {
    assert.ok(control.inside, `inside its row: ${JSON.stringify(control)}`)
    if (page.touch) {
      assert.ok(Math.min(control.width, control.height) >= TOUCH_TARGET - 0.5, `a finger's size: ${JSON.stringify(control)}`)
    }
  }

  // The third dragged above the first.
  let from = demo.mark()
  await page.drag(await page.evaluate(CENTRE(HANDLE(2))), await page.evaluate(CENTRE(HANDLE(0), -8)))
  const dragged = await demo.called('agent_move_queued', { from })
  assert.deepEqual(dragged.args, { task: 'demo-task', queued: 'q3', before: 'q1' })
  await ordered(page, ['Third queued', 'First queued', 'Second queued'])
  assert.equal(await page.exists('[role="menu"]'), false, 'a drag opens no menu')

  // Arrow keys on the handle, which keeps the focus.
  from = demo.mark()
  await page.evaluate(`${HANDLE(0)}.focus()`)
  await page.key('ArrowDown')
  await ordered(page, ['First queued', 'Third queued', 'Second queued'])
  await page.waitFor(`document.activeElement === ${HANDLE(1)}`, 'the focus to follow the message')
  await page.key('ArrowUp')
  await ordered(page, ['Third queued', 'First queued', 'Second queued'])
  assert.equal(demo.calls('agent_move_queued', from).length, 2)

  // A tap opens the menu.
  await page.press('[data-queued] [data-handle][aria-label="Reorder message 3 of 3"]')
  await page.see('[role="menuitem"]', /^Move up/)
  const tooltips = `[...document.querySelectorAll('[role="tooltip"]')].map((tip) => tip.textContent).join()`
  assert.doesNotMatch(await page.evaluate(tooltips), /Move/, 'no tooltip repeats a menu entry')
  await measure(ctx, 'queue-menu')
  await page.press('[role="menuitem"]', /^Move up/)
  await ordered(page, ['Third queued', 'Second queued', 'First queued'])

  from = demo.mark()
  await page.press('[data-queued]:nth-child(3) button[aria-label="Merge into previous"]')
  const merged = await demo.called('agent_merge_queued', { from })
  assert.deepEqual(merged.args, { task: 'demo-task', queued: 'q1', into: 'q2' })
  await ordered(page, ['Third queued', 'Second queued'])
  await measure(ctx, 'queue-merged')
}

/** Where the ghost hint starts, against where the typed text ends in the textarea's own font. */
const ALIGNMENT = `(() => {
  const area = document.querySelector('${INPUT}')
  const under = area.previousElementSibling
  const ghost = [...under.querySelectorAll('span')].find((span) => span.textContent.startsWith('<'))
  const style = getComputedStyle(area)
  const pen = document.createElement('canvas').getContext('2d')
  pen.font = style.font
  const box = area.getBoundingClientRect()
  const range = document.createRange()
  range.selectNodeContents(ghost)
  const first = range.getClientRects()[0]
  return {
    off: first.left - (box.left + parseFloat(style.paddingLeft) + pen.measureText(area.value).width),
    line: first.top - (box.top + parseFloat(style.paddingTop)),
    height: parseFloat(style.lineHeight),
  }
})()`

export async function hintsTheArgument(ctx) {
  const { page, demo } = ctx
  demo.send({ scene: { status: 'ready' } })
  await openChat(ctx)
  await clearInput(ctx)
  await page.press(INPUT)
  await page.insert('/review ')
  const ghost = `document.querySelector('${INPUT}').previousElementSibling.textContent.includes('<pr-number> [--quick]')`
  await page.waitFor(ghost, 'the hint as ghost text')
  assert.equal(await page.evaluate(valueOf), '/review ', 'the hint is not part of the text')
  await themes(ctx, async (theme) => {
    await measure(ctx, `hint-${theme}`)
  })
  const at = await page.evaluate(ALIGNMENT)
  assert.ok(Math.abs(at.off) <= 2, `lined up with the typed text: ${JSON.stringify(at)}`)
  assert.ok(at.line > -4 && at.line < at.height / 2, `on the same line: ${JSON.stringify(at)}`)

  // Sent as typed.
  let from = demo.mark()
  await page.press('button[aria-label="Send"]')
  const sent = await demo.called('agent_prompt', { from })
  assert.equal(sent.args.prompt.text.trim(), '/review')

  demo.send({ scene: { status: 'ready' } })
  await page.waitFor(`${valueOf} === ''`, 'an empty box')
  await page.press(INPUT)
  await page.insert('/review ')
  await page.waitFor(ghost, 'the hint again')
  from = demo.mark()
  if (page.touch) await page.press('button', /^Fill hint$/)
  else {
    assert.equal(await page.exists('button', /^Fill hint$/), false, 'a keyboard has Tab')
    await page.key('Tab')
  }
  await page.waitFor(`${valueOf} === '/review <pr-number> [--quick]'`, 'the hint filled in')
  await sleep(100)
  const selected = `(({ selectionStart, selectionEnd, value }) => value.slice(selectionStart, selectionEnd))(document.querySelector('${INPUT}'))`
  assert.equal(await page.evaluate(selected), '<pr-number> [--quick]', 'selected, so typing replaces it')
  assert.equal(demo.calls('agent_prompt', from).length, 0)
  await measure(ctx, 'hint-filled')
  await clearInput(ctx)
}
