/** Signing in and out: nothing but the sign-in page is there without a session. */
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { REPO } from '../lib/demo.mjs'
import { go, hasText, measure } from './common.mjs'

export async function refusesStrangers({ demo, relay }) {
  const script = readdirSync(join(REPO, 'dist', 'assets')).find((name) => name.endsWith('.js'))
  const ask = (path) => fetch(`${relay.url}${path}`, { redirect: 'manual' })

  const home = await ask('/')
  assert.equal(home.status, 303)
  assert.equal(home.headers.get('location'), '/login')
  for (const path of ['/index.html', `/assets/${script}`, '/favicon.ico', '/ws', '/nothing']) {
    const answer = await ask(path)
    assert.equal(answer.status, 401, `${path} without a session`)
    assert.equal(await answer.text(), 'sign in first')
  }
  const socket = new WebSocket(`${relay.url.replace('http', 'ws')}/ws`)
  const opened = await new Promise((resolve) => {
    socket.addEventListener('open', () => resolve(true))
    socket.addEventListener('error', () => resolve(false))
  })
  assert.equal(opened, false, 'a WebSocket opened without a session')
  assert.equal(demo.log.filter((line) => line.connected).length, 0)
}

async function submit(page, username, password) {
  await page.waitFor(`!!document.querySelector('#password')`, 'the sign-in form')
  await page.evaluate(`document.querySelector('#username').value = ''`)
  await page.press('#username')
  await page.insert(username)
  await page.press('#password')
  await page.insert(password)
  await page.press('button[type="submit"]')
}

export async function signsIn(ctx) {
  const { page, demo, relay } = ctx
  await page.goto(`${relay.url}/`)
  await page.waitFor(`location.pathname === '/login'`)
  assert.equal(await page.evaluate('document.title'), 'Sign in to OmniTerm')
  await measure(ctx, 'sign-in')

  await submit(page, demo.username, `${demo.password}x`)
  await page.waitFor(hasText('Wrong username or password.'))
  assert.equal(await page.evaluate('location.pathname'), '/login')
  assert.equal(await page.exists('.web-shell'), false)
  assert.equal(demo.log.filter((line) => line.connected).length, 0)
  await measure(ctx, 'sign-in-refused')

  await submit(page, demo.username, demo.password)
  await page.see('.web-shell')
  await demo.waitFor((line) => line.connected, { what: 'the browser connecting' })
  await page.see('.web-row', /Demo shell/)
  await page.see('.web-row', /Greet the reader/)
  assert.equal(await page.evaluate(hasText('Plain shell')), false, 'a shell without an agent is not listed')
  await measure(ctx, 'sessions')
  // The refused password and the icon asked for without a session are the expected 401s.
  const expected = (p) => p.kind === 'network' && /401.*\/(login|favicon\.ico)$/.test(p.text)
  const rest = page.problems.filter((p) => !expected(p))
  page.problems.splice(0, page.problems.length, ...rest)
}

export async function signsOut(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Sessions')
  const from = demo.mark()
  await page.press('button', /^Sign Out$/)
  await page.waitFor(`location.pathname === '/login' && !!document.querySelector('#password')`)
  await demo.waitFor((line) => line.disconnected, { from, what: 'the browser leaving' })
  await measure(ctx, 'signed-out')
  const before = page.problems.length
  assert.equal(await page.evaluate(`fetch('/ws').then((r) => r.status)`), 401)
  await page.goto(`${ctx.relay.url}/`)
  await page.waitFor(`location.pathname === '/login'`)
  // Asking after signing out is refused, which the browser logs.
  page.problems.splice(before)
}
