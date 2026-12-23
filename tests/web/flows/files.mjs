/** A file: open, edit and save it, then change it under the editor and choose. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { sleep } from '../lib/page.mjs'
import { DESKTOP, PHONE, go, hasText, measure, save } from './common.mjs'

const REFUSED = 'This file changed on disk. Your edits are not saved.'
export const EDITOR = `(document.querySelector('.cm-content')?.innerText ?? '')`

const ACTIONS = `[role="toolbar"][aria-label="Editor actions"]`
const COVERED = `document.querySelector('${ACTIONS}').getBoundingClientRect().bottom >
  document.querySelector('.cm-line').getBoundingClientRect().top + 1`

export const notes = ({ demo }) => join(demo.folder, 'notes.txt')
const onDisk = (ctx) => readFileSync(notes(ctx), 'utf8')

export async function onDiskBecomes(ctx, expected) {
  for (let waited = 0; waited < 10_000 && onDisk(ctx) !== expected; waited += 100) await sleep(100)
  assert.equal(onDisk(ctx), expected)
}

/** Puts the caret at the end of the first line and types there. A wrapped line takes End twice. */
export async function append({ page }, text) {
  await page.press('.cm-line')
  await page.key('End')
  await page.key('End')
  await page.insert(text)
}

export async function edits(ctx) {
  const { page, demo } = ctx
  await go(ctx, 'Files')
  await page.see('[role="treeitem"]', /notes\.txt/)
  await measure(ctx, 'files')
  // A mouse opens with a double click, as in the desktop app; a finger with one tap.
  await page.press('[role="treeitem"]', /notes\.txt/, page.touch ? 1 : 2)
  await page.waitFor(`${EDITOR}.includes('First line of the notes.')`, 'the file in the editor')
  await measure(ctx, 'editor')
  // A phone has one pane, so there is no Split Right over the text.
  if (page.width >= PHONE && page.width < DESKTOP) {
    await page.waitFor(`!!document.querySelector('${ACTIONS} button')`, 'the buttons over the editor')
    assert.equal(await page.evaluate(COVERED), false, 'the buttons do not cover the first line')
  }

  await append(ctx, ' Edited in the browser.')
  await save(ctx)
  await demo.called('doc_save')
  await onDiskBecomes(ctx, 'First line of the notes. Edited in the browser.\nSecond line of the notes.\n')
  await measure(ctx, 'editor-saved')
}

async function refusedSave(ctx, choice) {
  const { page, demo } = ctx
  await go(ctx, 'Work')
  await page.waitFor(`${EDITOR}.includes('Second line')`, 'the file in the editor')
  const external = `Changed outside, before ${choice}.\nSecond line.\n`
  const from = demo.mark()
  await append(ctx, ` Mine for ${choice}.`)
  writeFileSync(notes(ctx), external)
  await save(ctx)
  await page.waitFor(hasText(REFUSED), 'the choice')
  // Trying again, by leaving the editor, must not overwrite either.
  await page.evaluate('document.activeElement?.blur()')
  await sleep(1000)
  assert.equal(onDisk(ctx), external, 'nothing is overwritten before the user chooses')
  assert.equal(demo.calls('doc_overwrite', from).length, 0)
  assert.equal(demo.calls('doc_reload', from).length, 0)
  await measure(ctx, `conflict-${choice}`)
  return { external, from }
}

export async function loadsDiskVersion(ctx) {
  const { page, demo } = ctx
  const { external, from } = await refusedSave(ctx, 'load')
  await page.press('button', /^Load Disk Version$/)
  await demo.called('doc_reload', { from })
  await page.waitFor(`${EDITOR}.includes('Changed outside, before load.')`, 'the disk version')
  assert.equal(await page.evaluate(`${EDITOR}.includes('Mine for load')`), false)
  await page.waitFor(`!${hasText(REFUSED)}`, 'the banner to go')
  assert.equal(onDisk(ctx), external)
  assert.equal(demo.calls('doc_overwrite', from).length, 0)
}

export async function overwritesDiskVersion(ctx) {
  const { page, demo } = ctx
  const before = onDisk(ctx)
  const { from } = await refusedSave(ctx, 'overwrite')
  await page.press('button', /^Overwrite Disk Version$/)
  await demo.called('doc_overwrite', { from })
  // The editor's version: what it held before the outside change, with the new words.
  const [first, ...rest] = before.split('\n')
  await onDiskBecomes(ctx, [`${first} Mine for overwrite.`, ...rest].join('\n'))
  await page.waitFor(`!${hasText(REFUSED)}`, 'the banner to go')
  assert.equal(demo.calls('doc_reload', from).length, 0)
  await measure(ctx, 'conflict-settled')
}
