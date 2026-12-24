/** This browser's sound when an agent finishes: switched in Sessions, without any permission. */
import assert from 'node:assert/strict'

import { go, measure } from './common.mjs'

const LABEL = 'Sound When an Agent Finishes'
const BUTTON = `button[aria-label="${LABEL}"]`
const STATE = `[document.querySelector('${BUTTON}').getAttribute('aria-pressed'), localStorage.getItem('omniterm.web.agentSound')].join()`

/** Counts the sounds that start while the browser lets the page be heard. */
const COUNT = `(() => {
  window.__sounds = 0
  window.__asked = 0
  const start = OscillatorNode.prototype.start
  OscillatorNode.prototype.start = function (...args) {
    if (this.context.state === 'running') window.__sounds += 1
    return start.apply(this, args)
  }
  Notification.requestPermission = async () => ((window.__asked += 1), 'denied')
})()`

export async function soundsWhenDone(ctx) {
  const { page, demo } = ctx
  await page.evaluate(COUNT)
  await go(ctx, 'Sessions')
  await page.press(BUTTON)
  await page.waitFor(`${STATE} === 'false,off'`, 'the sound off')
  await measure(ctx, 'sound-off')
  assert.equal(await page.evaluate('window.__sounds'), 0)
  await page.press(BUTTON)
  await page.waitFor(`${STATE} === 'true,on' && window.__sounds === 1`, 'the sound on, and heard')
  await measure(ctx, 'sound-on')

  await page.press('.web-row', /Greet the reader/)
  const from = demo.mark()
  await page.press('textarea[aria-label="Message"]')
  await page.insert('Finish once more.')
  await page.press('button[aria-label="Send"]')
  await demo.called('agent_prompt', { from })
  await page.press('button', /^Allow Once$/)
  await page.waitFor('window.__sounds === 2', 'one sound for the finished chat')
  assert.equal(await page.evaluate('window.__asked'), 0)
}
