/**
 * The browser UI in a real browser against the real Web Access server with made-up data
 * (spec ER-7, ER-8, ER-9). Needs, and skips without:
 *   - Edge or Chrome (or OMNITERM_WEB_BROWSER)
 *   - `cargo build -p omniterm-web-access --example demo` (or OMNITERM_WEB_DEMO)
 *   - a built frontend in dist/ (`pnpm build:frontend`)
 * Screenshots go to OMNITERM_WEB_SHOTS, or `omniterm-web-shots` in the temp folder.
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

import { findBrowser, launchBrowser } from './lib/browser.mjs'
import { findDemo, hasBundle, startDemo, startRelay } from './lib/demo.mjs'
import { openPage } from './lib/page.mjs'
import { chats } from './flows/chat.mjs'
import { controlsOutsideAgent } from './flows/elsewhere.mjs'
import { edits, loadsDiskVersion, overwritesDiskVersion } from './flows/files.mjs'
import { commits, finds } from './flows/git.mjs'
import { hidesTheSidePanel, splitsFromTheTabStrip } from './flows/layout.mjs'
import { pairsByQr } from './flows/pair.mjs'
import { keepsOnePane } from './flows/panes.mjs'
import { hintsTheArgument, queuesMessages } from './flows/queue.mjs'
import { switchesPlugins } from './flows/plugins.mjs'
import { reconnects } from './flows/reconnect.mjs'
import { keepsFiguresOutOfTheWay, listsRewindPoints, namesTheChat, showsRunDetails } from './flows/screens.mjs'
import { refusesStrangers, signsIn, signsOut } from './flows/session.mjs'
import { soundsWhenDone } from './flows/sound.mjs'
import { terminals } from './flows/terminal.mjs'

const SIZES = [
  { width: 390, height: 844, touch: true },
  { width: 820, height: 1180, touch: true },
  { width: 1440, height: 900, touch: false },
]

const executable = findBrowser()
const binary = findDemo()
const skip =
  (!executable && 'no Edge or Chrome found (set OMNITERM_WEB_BROWSER)') ||
  (!binary && 'the demo server is not built: cargo build -p omniterm-web-access --example demo') ||
  (!hasBundle() && 'dist/ is missing: pnpm build:frontend') ||
  false
const shots = process.env.OMNITERM_WEB_SHOTS ?? join(tmpdir(), 'omniterm-web-shots')

const list = (found) => [...found].join('\n')

for (const size of SIZES) {
  describe(`Web Access at ${size.width}px`, { skip, timeout: 600_000 }, () => {
    const ctx = { sideways: new Set(), small: new Set() }
    let browser

    before(async () => {
      mkdirSync(shots, { recursive: true })
      ctx.demo = await startDemo(binary)
      ctx.relay = await startRelay(ctx.demo.url)
      browser = await launchBrowser(executable)
      ctx.page = await openPage(browser.connection, { ...size, shots })
    })

    after(async () => {
      await browser?.close()
      await ctx.relay?.close()
      if (ctx.demo) assert.ok(await ctx.demo.stop(), 'the demo exits when its stdin closes')
    })

    const step = (name, flow) =>
      it(name, { timeout: 120_000 }, async (t) => {
        try {
          await flow(ctx)
        } catch (error) {
          await ctx.page.shot(`failed-${name.replaceAll(/\W+/g, '-')}`).catch(() => {})
          for (const problem of ctx.page.problems) t.diagnostic(`${problem.kind}: ${problem.text}`)
          throw error
        }
      })

    step('serves only the sign-in page without a session', refusesStrangers)
    step('refuses a wrong password and accepts the right one', signsIn)
    step('opens a chat, sends a message and answers the permission', chats)
    step('plays a sound when an agent finishes, as this browser chose', soundsWhenDone)
    step('shows a terminal replay and types into it byte for byte', terminals)
    step('shows an agent of another terminal, types into it and replies in its chat', controlsOutsideAgent)
    step('opens, edits and saves a file', edits)
    step('offers the choice on a disk conflict: load the disk version', loadsDiskVersion)
    step('offers the choice on a disk conflict: overwrite it', overwritesDiskVersion)
    step('finds files and text, and folds the tree', finds)
    step('shows a diff and commits', commits)
    step('switches plugins and built-in features', switchesPlugins)
    step('reconnects after the connection drops', reconnects)
    step('reorders and merges queued messages', queuesMessages)
    step('hints a command argument without sending it', hintsTheArgument)
    step('names the chat in its header, tab and list', namesTheChat)
    step('lists the messages to rewind to', listsRewindPoints)
    step('shows the details of a background run', showsRunDetails)
    step('keeps cost, time and quota clear of the text', keepsFiguresOutOfTheWay)
    step('shows one pane on a phone and closes its tabs', keepsOnePane)
    step('hides the side panel, remembers that and brings it back', hidesTheSidePanel)
    step('splits a pane from the end of its tab strip', splitsFromTheTabStrip)
    step('signs out to the sign-in page', signsOut)
    step('signs a device in by QR link once its code is typed on the desktop', pairsByQr)

    it('is nowhere wider than the screen', () => assert.equal(list(ctx.sideways), ''))
    it('has touch targets of at least 40px', { skip: !size.touch && 'no touch at this width' }, () =>
      assert.equal(list(ctx.small), ''),
    )
    it('violates no content security policy', () =>
      assert.deepEqual(
        ctx.page.problems.filter((p) => p.kind === 'csp'),
        [],
      ),
    )
    it('logs no console errors', (t) => {
      const unanswered = new Set(ctx.demo.log.filter((l) => l.unanswered).map((l) => l.unanswered))
      if (unanswered.size) t.diagnostic(`commands the demo did not answer: ${[...unanswered]}`)
      t.diagnostic(`screenshots: ${shots}`)
      assert.deepEqual(
        ctx.page.problems.filter((p) => p.kind !== 'csp'),
        [],
      )
    })
  })
}
