/** The chat header and rename, the rewind list, run details, and the figures in the chat box. */
import assert from 'node:assert/strict'

import { sleep } from '../lib/page.mjs'
import { PHONE, go, hasText, measure } from './common.mjs'
import { INPUT, clearInput, openChat, themes } from './scene.mjs'

const HEADER = `[...document.querySelectorAll('[role="group"][aria-label="Session controls"]')].find((g) => g.checkVisibility())`
const headerText = `${HEADER}.textContent`
const TAB = `[...document.querySelectorAll('[role="tab"][aria-selected="true"]')].map((tab) => tab.textContent).join()`

/** The panel of an open popup or dialog, against the screen. */
const PANEL = (label) => `(() => {
  const panel = [...document.querySelectorAll('[role="dialog"]')].find((d) =>
    (d.getAttribute('aria-label') ?? '') === '${label}' || d.textContent.startsWith('${label}'))
  const { left, right, top, bottom, width } = panel.getBoundingClientRect()
  return { left, right, top, bottom, width, screen: innerWidth, height: innerHeight,
    sideways: [panel, ...panel.querySelectorAll('*')].filter((e) =>
      /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).length }
})()`

async function fits({ page }, label) {
  const at = await page.evaluate(PANEL(label))
  const where = `${label}: ${JSON.stringify(at)}`
  assert.ok(at.left >= 0 && at.right <= at.screen + 0.5 && at.top >= 0 && at.bottom <= at.height + 0.5, `on screen ${where}`)
  assert.equal(at.sideways, 0, `nothing scrolls sideways in ${where}`)
  return at
}

async function rename(ctx, name) {
  const { page, demo } = ctx
  const from = demo.mark()
  await page.press('[aria-label="Session controls"] button[aria-label="Rename"]')
  await page.see('[role="dialog"] input')
  await page.evaluate(`document.querySelector('[role="dialog"] input').select()`)
  if (name) await page.insert(name)
  else await page.key('Backspace')
  await page.key('Enter')
  const call = await demo.called('agent_rename', { from })
  assert.deepEqual(call.args, { task: 'demo-task', title: name })
}

export async function namesTheChat(ctx) {
  const { page, demo } = ctx
  demo.send({ scene: { status: 'running' } })
  await openChat(ctx)
  await page.waitFor(`/\\bwork\\b/.test(${headerText})`, 'the profile name')
  assert.doesNotMatch(await page.evaluate(headerText), /\b(Running|Ready)\b/, 'the dot says it')
  assert.doesNotMatch(await page.evaluate(headerText), /Claude Code|Local checkout/, 'the icons say it')
  assert.equal(await page.evaluate(`${HEADER}.querySelector('[data-activity-mark]').getAttribute('aria-label')`), 'Running')
  await themes(ctx, async (theme) => {
    await measure(ctx, `header-${theme}`)
  })

  await rename(ctx, 'Mock chat name')
  await page.waitFor(`${headerText}.includes('Mock chat name')`, 'the name in the header')
  await page.waitFor(`${TAB}.includes('Mock chat name')`, 'the name on the tab')
  await measure(ctx, 'header-renamed')
  await go(ctx, 'Sessions')
  await page.see('.web-row', /Mock chat name/)
  await openChat(ctx)

  await rename(ctx, '')
  await page.waitFor(`!${headerText}.includes('Mock chat name')`, 'the header without it')
  await page.waitFor(`${TAB}.includes('Greet the reader')`, 'the original name on the tab')
  await go(ctx, 'Sessions')
  await page.see('.web-row', /Greet the reader/)
}

const OPTIONS = `[...document.querySelectorAll('[role="listbox"][aria-label="Rewind"] [role="option"]')]`

export async function listsRewindPoints(ctx) {
  const { page, demo } = ctx
  demo.send({ scene: { status: 'ready' } })
  await openChat(ctx)
  await themes(ctx, async (theme) => {
    await page.press('button[aria-label="Rewind"]')
    await page.waitFor(`${OPTIONS}.length === 3`, 'the three messages')
    await measure(ctx, `rewind-${theme}`)
    const at = await fits(ctx, 'Rewind')
    assert.ok(at.width >= Math.min(420, at.screen - 12) - 1, `a fixed width: ${JSON.stringify(at)}`)
    await page.key('Escape')
    await page.gone('[role="listbox"][aria-label="Rewind"]')
  })
  await page.press('button[aria-label="Rewind"]')
  const rows = await page.evaluate(`${OPTIONS}.map((o) => o.textContent)`)
  assert.match(rows[0], /\d.*\+3 −2/, 'newest first, with its time and lines')
  assert.match(rows[1], /\+128 −17/)
  assert.doesNotMatch(rows[2], /[+−]\d/, 'no lines where none are known')
  const overflowing = `${OPTIONS}.filter((o) => [...o.querySelectorAll('*')].some((e) => e.getBoundingClientRect().right > o.getBoundingClientRect().right + 1)).length`
  assert.equal(await page.evaluate(overflowing), 0, 'long words wrap')
  await page.press('[role="dialog"] input[aria-label="Search messages"]')
  await page.insert('languages comment')
  await page.waitFor(`${OPTIONS}.length === 1`, 'the search to narrow the list')
  await measure(ctx, 'rewind-search')
  await page.key('Escape')
  await page.gone('[role="listbox"][aria-label="Rewind"]')
  assert.equal(demo.calls('agent_rewind_files').length, 0, 'nothing was rewound')
}

const DETAILS = `[...document.querySelectorAll('[role="dialog"]')].find((d) => d.querySelector('section[aria-label="Output"]'))`

export async function showsRunDetails(ctx) {
  const { page, demo } = ctx
  demo.send({ scene: { status: 'running' } })
  await openChat(ctx)
  const open = () => page.press('button[aria-haspopup="dialog"]', /made-up test suite/)
  await themes(ctx, async (theme) => {
    await open()
    await page.see('[role="dialog"] section[aria-label="Output"]')
    await measure(ctx, `run-details-${theme}`)
    await fits(ctx, 'Run details')
    await page.press('[role="dialog"] button', /^Close$/)
    await page.gone('[role="dialog"] section[aria-label="Output"]')
  })
  await open()
  const shape = await page.evaluate(`(() => {
    const dialog = ${DETAILS}
    const inner = dialog.querySelector('section').parentElement
    const output = dialog.querySelector('section[aria-label="Output"] pre')
    return {
      padding: parseFloat(getComputedStyle(inner).paddingLeft),
      sections: [...dialog.querySelectorAll('section')].map((s) => s.getAttribute('aria-label')),
      scrolls: output.scrollHeight > output.clientHeight,
      wide: output.scrollWidth > output.clientWidth + 1,
    }
  })()`)
  assert.ok(shape.padding >= 12, 'padded')
  assert.deepEqual(shape.sections, ['Command', 'Output'])
  assert.ok(shape.scrolls && !shape.wide, `the output scrolls down and wraps: ${JSON.stringify(shape)}`)
  await page.press('[role="dialog"] button[aria-label="Copy output"]')
  await page.see('[role="dialog"] button[aria-label="Copied"]')
  await page.press('[role="dialog"] button', /^Close$/)
}

const STATS = `document.querySelector('[data-stats]')`
/** Where the figures are, whether they show, and whether any typed glyph lies under them. */
const FIGURES = `(() => {
  const stats = ${STATS}
  const box = stats.parentElement.getBoundingClientRect()
  const at = stats.getBoundingClientRect()
  const area = document.querySelector('${INPUT}')
  const range = document.createRange()
  range.selectNodeContents(area.previousElementSibling)
  const frame = area.getBoundingClientRect()
  const under = [...range.getClientRects()].some((r) => r.width > 1 && r.right > at.left && r.left < at.right
    && Math.min(r.bottom, frame.bottom) > at.top && Math.max(r.top, frame.top) < at.bottom)
  return { shown: getComputedStyle(stats).visibility !== 'hidden', text: stats.textContent, under: area.value ? under : false,
    fromRight: box.right - at.right, fromTop: at.top - box.top, inside: at.left >= box.left }
})()`

/** The context and usage buttons against the @ button, in the row under the message. */
const METERS = `(() => {
  const at = (label) => document.querySelector('button[aria-label^="' + label + '"]').getBoundingClientRect()
  const [context, quota, mention] = [at('Context window:'), at('Usage limits.'), at('Reference a File')]
  const middle = (box) => box.top + box.height / 2
  return { offLine: Math.max(...[context, quota].map((box) => Math.abs(middle(box) - middle(mention)))),
    inOrder: context.right <= quota.left + 1 && quota.right <= mention.left + 1, gap: mention.left - quota.right }
})()`

export async function keepsFiguresOutOfTheWay(ctx) {
  const { page, demo } = ctx
  demo.send({ scene: { status: 'ready' } })
  await openChat(ctx)
  await clearInput(ctx)
  await page.waitFor(`${STATS}.textContent.includes('12.34')`, 'the cost')
  const empty = await page.evaluate(FIGURES)
  const where = JSON.stringify(empty)
  assert.ok(empty.shown && empty.inside && empty.fromRight < 24 && empty.fromTop < 16, `top right inside: ${where}`)
  assert.match(empty.text, /12\.34.*\d+m/, 'cost and time worked')
  await themes(ctx, async (theme) => {
    await measure(ctx, `figures-${theme}`)
  })
  // Regression: a narrow message box put them on a row of their own.
  const meters = await page.evaluate(METERS)
  assert.ok(meters.offLine < 4 && meters.inOrder && meters.gap < 16, `left of the @ button: ${JSON.stringify(meters)}`)

  // Typed word by word until the text reaches them: never over a glyph on the way.
  await page.press(INPUT)
  let hidden = false
  for (let word = 0; word < 40 && !hidden; word++) {
    await page.insert('greet ')
    await sleep(60)
    const now = await page.evaluate(FIGURES)
    assert.ok(!(now.shown && now.under), `never over the text: ${JSON.stringify(now)}`)
    hidden = !now.shown
  }
  assert.ok(hidden, 'gone once the text reaches them')
  await measure(ctx, 'figures-hidden')
  await clearInput(ctx)
  await page.waitFor(`getComputedStyle(${STATS}).visibility !== 'hidden'`, 'the figures back')

  // The quota, in the context window's dialog and by its own button.
  await themes(ctx, async (theme) => {
    await page.press('button[aria-label^="Context window:"]')
    await page.see('[role="dialog"][aria-label="Context window"]')
    await measure(ctx, `context-${theme}`)
    await fits(ctx, 'Context window')
    await page.key('Escape')
    await page.gone('[role="dialog"][aria-label="Context window"]')
    await page.press('button[aria-label^="Usage limits."]')
    await page.see('[role="dialog"][aria-label="Usage limits"]')
    await measure(ctx, `quota-${theme}`)
    await fits(ctx, 'Usage limits')
    await page.key('Escape')
    await page.gone('[role="dialog"][aria-label="Usage limits"]')
  })
  await page.press('button[aria-label^="Context window:"]')
  await page.see('[role="dialog"][aria-label="Context window"]')
  const context = await page.evaluate(`document.querySelector('[role="dialog"][aria-label="Context window"]').textContent`)
  for (const part of ['12.34', 'Quota', '42% used', '87% used', '25.00 USD', 'Usage resets left']) {
    assert.ok(context.includes(part), `${part} in the context window dialog`)
  }
  await page.key('Escape')
  if (page.width < PHONE) assert.equal(await page.evaluate(hasText('42%/87%')), true)
}
