/** A chat: open it, send a message, answer the permission it asks for. */
import assert from 'node:assert/strict'

import { go, hasText, measure } from './common.mjs'

const MESSAGE = 'Please greet the reader again.'

export async function chats(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Sessions')
  await page.press('button', /^New Chat$/)
  await page.waitFor(hasText('Make the made-up project greet people'))
  await measure(ctx, 'new-chat')
  await go(ctx, 'Sessions')
  await page.press('.web-row', /Greet the reader/)
  await page.waitFor(hasText('Hello from the demo agent.'))
  await measure(ctx, 'chat')

  await page.press('textarea[aria-label="Message"]')
  await page.insert(MESSAGE)
  await page.press('button[aria-label="Send"]')
  const sent = await demo.called('agent_prompt')
  assert.equal(sent.args.prompt.text, MESSAGE)
  await page.see('button', /^Allow Once$/)
  await measure(ctx, 'chat-permission')
  assert.equal(demo.calls('agent_respond').length, 0)

  await page.press('button', /^Allow Once$/)
  const answer = await demo.called('agent_respond')
  assert.deepEqual(answer.args, { task: 'demo-task', permission: 1, option: 'allow' })
  await page.waitFor(hasText('Done: the demo command printed hello.'))
  await page.gone('button', /^Allow Once$/)
  await measure(ctx, 'chat-answered')
}
