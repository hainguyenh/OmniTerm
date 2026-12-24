/** Signing a second device in by QR code: the link, the code typed on the desktop, then the app. */
import assert from 'node:assert/strict'

import { hasText, measure } from './common.mjs'

const codeShown = `document.querySelector('#code')?.textContent ?? ''`

/** Runs signed out. The demo stands in for the desktop: it makes the link and takes the code. */
export async function pairsByQr(ctx) {
  const { page, demo, relay } = ctx
  let from = demo.mark()
  demo.send({ pair: true })
  const { pairing } = await demo.waitFor((line) => line.pairing, { from, what: 'the desktop making a link' })
  const link = pairing.link.replace(demo.url, relay.url)
  assert.ok(link.startsWith(`${relay.url}/pair#`), 'the token is in the fragment')

  from = demo.mark()
  await page.goto(link)
  await page.waitFor(`/^\\d{6}$/.test(${codeShown})`, 'the code to type on the desktop')
  const code = await page.evaluate(codeShown)
  assert.equal(await page.evaluate('location.hash'), '', 'the token is gone from the address bar')
  await measure(ctx, 'pairing-code')

  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
  demo.send({ confirm: { id: pairing.id, code: wrong } })
  const refused = await demo.waitFor((line) => line.confirmed, { from, what: 'the wrong code' })
  assert.equal(refused.confirmed.state, 'connected')
  assert.equal(refused.confirmed.attemptsLeft, 4)
  assert.ok(await page.evaluate(hasText('Type this code into OmniTerm')), 'still waiting')
  assert.equal(demo.log.slice(from).filter((line) => line.connected).length, 0, 'not signed in yet')

  demo.send({ confirm: { id: pairing.id, code } })
  await page.see('.web-shell')
  assert.equal(await page.evaluate('location.pathname'), '/')
  await demo.waitFor((line) => line.connected, { from, what: 'the paired device connecting' })
}
