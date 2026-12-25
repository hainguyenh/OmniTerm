/** A tablet or desktop: the side panel hides, and Split Right ends the tab strip of its pane. */
import assert from 'node:assert/strict'

import { sleep } from '../lib/page.mjs'
import { DESKTOP, PHONE, TOUCH_TARGET, go, measure, showTab } from './common.mjs'

/** Narrower panes keep their tabs instead of the button (EditorArea.module.css). */
const ROOM_FOR_SPLIT = 200
const PANEL = `document.querySelector('aside.web-side')`
const WIDTH = `Math.round(document.querySelector('.web-work').getBoundingClientRect().width)`
const PANES = `document.querySelectorAll('.web-work [data-pane-id]').length`
const TOOLTIP = `(document.querySelector('[role="tooltip"]')?.textContent ?? '')`

const expanded = (name) =>
  `document.querySelector('.web-rail button[aria-label="${name}"]').getAttribute('aria-expanded')`

/** Each pane with its own Split Right, and where that button is. */
const SPLITS = `[...document.querySelectorAll('.web-work [data-pane-id]')].map((pane) => {
  const list = pane.querySelector('[role="tablist"]')
  const button = list.parentElement.querySelector('button[aria-label="Split Right"]')
  const box = button.getBoundingClientRect()
  const outer = pane.getBoundingClientRect()
  const strip = list.parentElement.getBoundingClientRect()
  const others = [...list.parentElement.querySelectorAll('button')].filter((b) => b !== button && b.checkVisibility())
  return {
    pane: Math.round(outer.width),
    shown: button.checkVisibility(),
    width: Math.round(box.width),
    height: Math.round(box.height),
    fromRight: Math.round(outer.right - box.right),
    inStrip: box.top >= strip.top - 1 && box.bottom <= strip.bottom + 1,
    overlaps: others.concat(list).some((other) => {
      const o = other.getBoundingClientRect()
      const scrolled = other.closest('[role="tablist"]') && other !== list
      return !scrolled && o.left < box.right - 1 && o.right > box.left + 1 && o.top < box.bottom && o.bottom > box.top
    }),
    floating: !!pane.querySelector('[role="tabpanel"] button[aria-label="Split Right"]'),
  }
})`

async function checkSplits({ page }, count) {
  await page.waitFor(`${PANES} === ${count}`, `${count} panes`)
  const splits = await page.evaluate(SPLITS)
  for (const split of splits) {
    const where = `in a ${split.pane}px pane: ${JSON.stringify(split)}`
    assert.equal(split.floating, false, `nothing floats over the text ${where}`)
    assert.equal(split.shown, split.pane >= ROOM_FOR_SPLIT, `shown only with room for it ${where}`)
    if (!split.shown) continue
    assert.ok(split.inStrip && !split.overlaps, `on the tab strip, over nothing ${where}`)
    assert.ok(split.fromRight >= 0 && split.fromRight <= 16, `at the right end ${where}`)
    if (page.touch) assert.ok(Math.min(split.width, split.height) >= TOUCH_TARGET, `large enough ${where}`)
  }
}

/** How far below the top of the editor the first line starts, and whether a button covers it. */
const FIRST_LINE = `(() => {
  const host = [...document.querySelectorAll('.web-work [data-editor-host]')].find((h) => h.checkVisibility())
  const line = host?.querySelector('.cm-line')?.getBoundingClientRect()
  if (!line) return null
  // In the editor's corner, or in a box of their own where the editor has none.
  const buttons = [...host.closest('[role="tabpanel"]').querySelectorAll('[aria-label="Editor actions"] button')]
  return {
    below: Math.round(line.top - host.getBoundingClientRect().top),
    buttons: buttons.length,
    covered: buttons.some((b) => b.getBoundingClientRect().bottom > line.top + 1),
  }
})()`

async function openFile({ page }, name) {
  await page.press('[role="treeitem"]', name, page.touch ? 1 : 2)
  await showTab({ page }, name)
}

export async function hidesTheSidePanel(ctx) {
  const { page } = ctx
  if (page.width < PHONE) return
  await go(ctx, 'Files')
  assert.equal(await page.evaluate(`document.querySelector('.web-rail').innerText.trim()`), '', 'icons only')
  assert.equal(await page.evaluate(expanded('Files')), 'true')
  const beside = await page.evaluate(WIDTH)

  await page.press('.web-rail button', /^Files$/)
  await page.waitFor(`!${PANEL}`, 'the panel to fold away')
  assert.equal(await page.evaluate(expanded('Files')), 'false')
  assert.ok((await page.evaluate(WIDTH)) >= beside + 290, 'the editor takes its room')
  // A finger leaves no tooltip behind over the editor.
  if (page.touch) {
    await sleep(800)
    assert.equal(await page.evaluate(TOOLTIP), '', 'no tooltip stays after a tap')
  }
  await measure(ctx, 'panel-hidden')

  // The same browser, loading the page again.
  await page.goto(`${ctx.relay.url}/`)
  await page.see('.web-rail')
  assert.equal(await page.evaluate(`!!${PANEL}`), false, 'the choice is remembered')
  assert.equal(await page.evaluate(expanded('Sessions')), 'false')

  // By keyboard: the rail stays, so the panel can be had back, and a button is named on focus.
  await page.evaluate(`document.querySelector('.web-rail button[aria-label="Sessions"]').focus()`)
  await page.key('Tab')
  await page.waitFor(`${TOOLTIP} === 'Files'`, 'the name of the focused button')
  await page.key('Enter')
  await page.waitFor(`!!${PANEL}`, 'the panel to come back')
  assert.equal(await page.evaluate(expanded('Files')), 'true')
}

export async function splitsFromTheTabStrip(ctx) {
  const { page } = ctx
  if (page.width < PHONE) return
  await go(ctx, 'Files')
  await openFile(ctx, /README\.md/)
  // A file with buttons of its own over it (the preview layout) still starts below them on a
  // tablet. At a desktop width they float over the first line, as in the desktop app.
  await page.waitFor(`(${FIRST_LINE})?.buttons > 0`, 'the layout buttons')
  if (page.width < DESKTOP) {
    assert.equal((await page.evaluate(FIRST_LINE)).covered, false, 'they do not cover the first line')
  }

  await openFile(ctx, /notes\.txt/)
  await page.waitFor(`(${FIRST_LINE})?.buttons === 0`, 'nothing over a plain file')
  assert.ok((await page.evaluate(FIRST_LINE)).below < 16, 'no row is kept for buttons that are not there')
  await checkSplits(ctx, 1)

  for (const count of [2, 3]) {
    await page.press('button[aria-label="Split Right"]')
    await checkSplits(ctx, count)
    await measure(ctx, `${count}-panes`)
  }

  // With the panel folded away every pane has room again, on these widths.
  await page.press('.web-rail button', /^Files$/)
  await page.waitFor(`!${PANEL}`, 'the panel to fold away')
  await checkSplits(ctx, 3)
  await measure(ctx, '3-panes-wide')
  await page.press('.web-rail button', /^Files$/)
  await page.waitFor(`!!${PANEL}`, 'the panel to come back')
}
