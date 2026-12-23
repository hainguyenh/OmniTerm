/** Switching plugins and built-in features reaches the server. */
import assert from 'node:assert/strict'

import { sleep } from '../lib/page.mjs'
import { go, hasText, measure } from './common.mjs'

const box = (label) => `input[aria-label="${label}"]`

export async function switchesPlugins(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Plugins')
  await page.see(box('Disable Demo Word Count'))
  await page.see(box('Disable Agent Quota'))
  await measure(ctx, 'plugins')

  await page.press(box('Disable Demo Word Count'))
  const plugin = await demo.called('plugin_set_enabled')
  assert.deepEqual(plugin.args, { id: 'demo.words', enabled: false })
  await page.see(box('Enable Demo Word Count'))

  await page.press(box('Disable Agent Quota'))
  const feature = await demo.called('omni_plugin_set_enabled')
  assert.deepEqual(feature.args, { id: 'omniterm.agent-quota', enabled: false })
  await page.see(box('Enable Agent Quota'))
  await measure(ctx, 'plugins-switched')

  // Switching off what carries this very connection asks first.
  const from = demo.mark()
  await page.press(box('Disable Web Access'))
  await page.waitFor(hasText('Switch off Web Access?'))
  await measure(ctx, 'plugins-confirm')
  await page.press('button', /^Cancel$/)
  await page.waitFor(`!${hasText('Switch off Web Access?')}`)
  await sleep(500)
  assert.equal(demo.calls('omni_plugin_set_enabled', from).length, 0)
  await page.see(box('Disable Web Access'))
}
