/** Finding files and text, and the Git screen: a diff, a commit and the history. */
import assert from 'node:assert/strict'

import { go, hasText, measure } from './common.mjs'

const FIELD = '.web-files .web-dock input'
const back = (ctx) => go(ctx, 'Files')

export async function finds(ctx) {
  const { page } = ctx
  await back(ctx)
  await page.press(FIELD)
  await page.insert('main')
  await page.see('.web-files .web-row', /main\.rs/)
  await measure(ctx, 'find-file')
  await page.press('.web-files .web-choice button', /Text/)
  await page.evaluate(`document.querySelector('${FIELD}').select()`)
  await page.insert('hello from')
  await page.press('.web-files .web-row', /main\.rs:2/)
  await page.waitFor(hasText('hello from the demo'), 'the file at the match')
  await measure(ctx, 'find-text')
  await back(ctx)
  // What was looked for is still there; the tree is back once it is cleared.
  await page.see('.web-files .web-row', /main\.rs:2/)
  await page.press('.web-files [aria-label="Clear"]')
  await page.press('[aria-label="Expand All"]')
  await page.see('[role="treeitem"]', /main\.rs/)
  await page.press('[aria-label="Collapse All"]')
  await page.waitFor(`![...document.querySelectorAll('[role="treeitem"]')].some((r) => /main\\.rs/.test(r.textContent))`, 'the folders to close')
}

export async function commits(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Git')
  await page.see('.web-git .web-row', /README\.md/)
  await measure(ctx, 'git-changes')
  await page.press('.web-git .web-row', /README\.md/)
  await page.waitFor(hasText('Made-up files for the Web Access'), 'the diff')
  await measure(ctx, 'git-diff')
  await go(ctx, 'Git')
  await page.press('.web-git textarea')
  await page.insert('Describe the demo')
  await page.press('.web-git button', /^Commit \(/)
  const call = await demo.called('vcs_commit')
  assert.equal(call.args.message, 'Describe the demo')
  await page.press('.web-git .web-choice button', /History/)
  await page.press('.web-git .web-row', /Describe the demo/)
  await page.see('.web-commit-files .web-row', /README\.md/)
  await measure(ctx, 'git-history')
}
