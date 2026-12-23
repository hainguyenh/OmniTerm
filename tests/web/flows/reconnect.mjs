/** The network goes away and comes back: subscriptions, replay and unsent edits survive. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { sleep } from '../lib/page.mjs'
import { go, hasText, measure, save, showTab } from './common.mjs'
import { append, EDITOR, notes, onDiskBecomes } from './files.mjs'

const LOST = 'The connection was lost. Reconnecting…'
const ROWS = `(document.querySelector('.web-terminal .xterm-rows')?.textContent ?? '')`

async function cutAndRestore(ctx, meanwhile, name) {
  const { page, demo, relay } = ctx
  const from = demo.mark()
  relay.cut()
  await page.waitFor(hasText(LOST), 'the lost-connection banner')
  await demo.waitFor((line) => line.disconnected, { from, what: 'the browser leaving' })
  await measure(ctx, name)
  await meanwhile?.()
  relay.restore()
  await demo.waitFor((line) => line.connected, { from, timeout: 30_000, what: 'a new connection' })
  await page.waitFor(`!${hasText(LOST)}`, 'the banner to go', 30_000)
  // Refused attempts while the network was away are logged by the browser itself.
  const rest = page.problems.filter((p) => !/WebSocket|ERR_EMPTY_RESPONSE|ERR_CONNECTION|ERR_SOCKET_NOT_CONNECTED/.test(p.text))
  page.problems.splice(0, page.problems.length, ...rest)
  return from
}

export async function reconnects(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Work')
  await showTab(ctx, /Mock server/)
  await page.see('.web-terminal .xterm-screen')
  await page.waitFor(`${ROWS}.includes('echo replayed')`, 'the terminal')

  const from = await cutAndRestore(ctx, null, 'reconnecting')
  await demo.called('attach_session', { from })
  await demo.called('agent_subscribe', { from })
  await page.waitFor(`${ROWS}.includes('echo replayed')`, 'the replay again')
  await sleep(500)
  assert.equal(await page.evaluate(`${ROWS}.split('replayed').length - 1`), 2, 'replayed once')
  await page.press('.web-terminal .xterm-screen')
  const typing = demo.mark()
  await page.key('x')
  await demo.waitFor((line) => line.input, { from: typing, what: 'typing after reconnecting' })
  await measure(ctx, 'reconnected')

  // Words typed while the network is away are not lost.
  await showTab(ctx, /notes\.txt/)
  await page.waitFor(`${EDITOR}.includes('Second line')`, 'the file')
  const before = readFileSync(notes(ctx), 'utf8')
  const again = await cutAndRestore(ctx, () => append(ctx, ' Typed offline.'), 'offline-edit')
  await demo.called('doc_open', { from: again })
  await page.waitFor(`${EDITOR}.includes('Typed offline.')`, 'the unsent words')
  await append(ctx, '')
  await save(ctx)
  const [first, ...rest] = before.split('\n')
  await onDiskBecomes(ctx, [`${first} Typed offline.`, ...rest].join('\n'))
}
