/** An agent running in a terminal OmniTerm did not start: its live terminal and its conversation. */
import assert from 'node:assert/strict'

import { sleep } from '../lib/page.mjs'
import { go, hasText, measure } from './common.mjs'

const typed = (demo, from) => demo.log.slice(from).flatMap((line) => (line.outside === undefined ? [] : [line.outside]))

async function received(demo, from, expected) {
  for (let waited = 0; waited < 10_000 && typed(demo, from).length < expected.length; waited += 100) await sleep(100)
  assert.deepEqual(typed(demo, from), expected)
}

export async function controlsOutsideAgent(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Sessions')
  await page.see('button[aria-label="Take Control"]')
  await measure(ctx, 'running-elsewhere')
  assert.equal(demo.calls('outside_agent_attach').length, 0, 'nothing is joined before Take Control')
  await page.press('button[aria-label="Take Control"]')
  await demo.called('outside_agent_attach')
  const tab = `[...document.querySelectorAll('.xterm-rows')].some((rows) => rows.textContent.includes('The notes are tidy.'))`
  await page.waitFor(tab, 'the screen of the other terminal')
  await measure(ctx, 'outside-terminal')

  const keys = demo.mark()
  if (page.touch) {
    await page.press('.web-keys button[aria-label="Up arrow"]')
    await received(demo, keys, ['\u001b[A'])
  }

  await page.press('button[aria-label="Chat"]')
  await page.waitFor(hasText('Reply to the agent') + ` || !!document.querySelector('textarea[placeholder="Reply to the agent"]')`)
  await page.press('textarea[aria-label="Message"]')
  const from = demo.mark()
  await page.insert('Thank you')
  await page.press('button[aria-label="Send"]')
  await received(demo, from, ['Thank you', '\r'])
  await measure(ctx, 'outside-chat')
  await page.press('[role="tab"][aria-selected="true"] ~ [data-tab-close] button')
  await demo.called('outside_agent_detach')
}
