/**
 * Whether changed animations look as before: each case of `animations.mjs` drawn with the style
 * sheets of two checkouts, every animation held at the same moments, and the pictures compared.
 * Not part of the test run.
 *
 *   node tests/perf/looks.mjs --before <checkout> [--only name,name] [--out folder]
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import sharp from 'sharp'

import { findBrowser, launchBrowser } from '../web/lib/browser.mjs'
import { REPO } from '../web/lib/demo.mjs'
import { openPage, sleep } from '../web/lib/page.mjs'
import { CASES, pageOf, sheetsOf } from './animation-cases.mjs'

const { values: options } = parseArgs({
  options: { before: { type: 'string' }, only: { type: 'string' }, out: { type: 'string' } },
})
if (!options.before) throw new Error('--before <checkout> is needed')

const MOMENTS_MS = [0, 300, 700, 1100, 1600, 2600, 5300, 7200]
/** A pixel differs when a colour channel is this far off, of 255. */
const NOTICEABLE = 32

async function pictures(page, folder, name, root, entry) {
  const sheets = await sheetsOf(root, entry.files)
  const path = join(folder, `${name}.html`)
  await writeFile(path, pageOf(sheets, entry.html))
  const url = pathToFileURL(path).href
  await page.send('Page.navigate', { url })
  await page.waitFor(`document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`)
  const out = []
  for (const at of MOMENTS_MS) {
    await page.evaluate(`document.getAnimations().forEach((a) => { a.pause(); a.currentTime = ${at} })`)
    await sleep(250)
    const { data } = await page.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: 440, height: 90, scale: 1 },
    })
    out.push(Buffer.from(data, 'base64'))
  }
  return out
}

const raw = (png) => sharp(png).removeAlpha().raw().toBuffer()

/** How two pictures differ: the worst channel, the mean, and how many pixels are noticeably off. */
async function difference(a, b) {
  const [left, right] = await Promise.all([raw(a), raw(b)])
  let max = 0
  let sum = 0
  let off = 0
  for (let i = 0; i < left.length; i += 3) {
    const worst = Math.max(...[0, 1, 2].map((c) => Math.abs(left[i + c] - right[i + c])))
    max = Math.max(max, worst)
    sum += worst
    if (worst > NOTICEABLE) off++
  }
  return { max, mean: (sum / (left.length / 3)).toFixed(3), off }
}

const executable = findBrowser()
if (!executable) throw new Error('needs a browser: set OMNITERM_WEB_BROWSER')
const folder = await mkdtemp(join(tmpdir(), 'omniterm-looks-'))
const browser = await launchBrowser(executable)
try {
  const page = await openPage(browser.connection, { width: 440, height: 300, touch: false, shots: folder })
  const wanted = options.only?.split(',')
  for (const [name, entry] of Object.entries(CASES)) {
    if (wanted && !wanted.includes(name)) continue
    const before = await pictures(page, folder, `${name}-before`, options.before, entry)
    const after = await pictures(page, folder, `${name}-after`, REPO, entry)
    console.log(`\n${name}`)
    for (const [i, at] of MOMENTS_MS.entries()) {
      const found = await difference(before[i], after[i])
      console.log(`  at ${String(at).padStart(4)} ms: max ${found.max}, mean ${found.mean}, ${found.off} pixel(s) off`)
      if (options.out) {
        await writeFile(join(options.out, `${name}-${at}-before.png`), before[i])
        await writeFile(join(options.out, `${name}-${at}-after.png`), after[i])
      }
    }
  }
} finally {
  await browser.close()
  await rm(folder, { recursive: true, force: true }).catch(() => {})
}
