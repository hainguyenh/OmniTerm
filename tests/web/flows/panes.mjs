/** Split panes: a phone gathers their tabs in one pane, where each can be closed. */
import assert from 'node:assert/strict'

import { PHONE, go, measure, showTab } from './common.mjs'

const TABS = `document.querySelectorAll('[role="tab"]').length`
const STRIPS = `document.querySelectorAll('.web-work [role="tablist"]').length`

const resize = ({ page }, width, height) =>
  page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true })

export async function keepsOnePane(ctx) {
  const { page } = ctx
  if (page.width >= PHONE) return
  await go(ctx, 'Work')
  await showTab(ctx, /notes\.txt/)
  assert.equal(await page.exists('button[aria-label="Split Right"]'), false)
  const before = await page.evaluate(TABS)
  // The same window made wide (a phone turned on its side), split, and narrow again.
  await resize(ctx, 844, 844)
  await page.press('button[aria-label="Split Right"]')
  await page.waitFor(`${STRIPS} === 2`, 'two panes')
  await resize(ctx, page.width, 844)
  await page.waitFor(`${STRIPS} === 1`, 'one pane')
  assert.equal(await page.evaluate(TABS), before)
  await measure(ctx, 'one-pane')
  await page.press('[role="tab"][aria-selected="true"] ~ [data-tab-close] button')
  await page.waitFor(`${TABS} === ${before - 1}`, 'the tab closed')
}
