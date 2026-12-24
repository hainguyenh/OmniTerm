/**
 * What each endless decorative animation costs while nothing else happens: the real CSS file in a
 * small local page, with the animation on and off in turn. CPU time is of the whole browser
 * (renderer, compositor and GPU processes), so work off the main thread counts too.
 * Not part of the test run.
 *
 *   node tests/perf/animations.mjs [--runs N] [--seconds N] [--only name,name] [--css label=folder]...
 *
 * `--css` reads the style sheets of another checkout; with several, the runs alternate between
 * them, to compare a change with what was there.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import { findBrowser, launchBrowser } from '../web/lib/browser.mjs'
import { REPO } from '../web/lib/demo.mjs'
import { openPage, sleep } from '../web/lib/page.mjs'
import { CASES, pageOf, sheetsOf } from './animation-cases.mjs'
import { measure, median } from './measure.mjs'

const { values: options } = parseArgs({
  options: {
    runs: { type: 'string', default: '3' },
    seconds: { type: 'string', default: '4' },
    only: { type: 'string' },
    css: { type: 'string', multiple: true, default: [`on=${REPO}`] },
  },
})

const sources = options.css.map((value) => {
  const at = value.indexOf('=')
  return { label: value.slice(0, at), root: value.slice(at + 1) }
})

async function write(folder, name, root, { files, html }) {
  const sheets = await sheetsOf(root, files)
  const path = join(folder, `${name}.html`)
  await writeFile(path, pageOf(sheets, html))
  return pathToFileURL(path).href
}

const executable = findBrowser()
if (!executable) throw new Error('needs a browser: set OMNITERM_WEB_BROWSER')
const folder = await mkdtemp(join(tmpdir(), 'omniterm-animations-'))
const browser = await launchBrowser(executable)
try {
  const page = await openPage(browser.connection, { width: 1440, height: 900, touch: false, shots: folder })
  await page.send('Performance.enable')
  const wanted = options.only?.split(',')
  for (const [name, entry] of Object.entries(CASES)) {
    if (wanted && !wanted.includes(name)) continue
    const states = []
    for (const { label, root } of sources) {
      states.push({ label, url: await write(folder, `${name}-${label}`, root, entry) })
    }
    states.push({ label: 'off', url: states[0].url, off: true })
    const results = new Map(states.map(({ label }) => [label, []]))
    for (let run = 0; run < Number(options.runs); run++) {
      for (const { label, url, off } of states) {
        await page.send('Page.navigate', { url })
        await page.waitFor(`document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`)
        if (off) {
          await page.evaluate(`document.head.appendChild(document.createElement('style'))
            .textContent = '*, *::before, *::after { animation: none !important }'`)
        }
        await sleep(800)
        results.get(label).push(await measure(browser.connection, page, Number(options.seconds)))
      }
    }
    console.log(`\n${name}`)
    for (const metric of Object.keys(results.get('off')[0])) {
      const of = ([label, runs]) => `${label} ${median(runs.map((result) => result[metric]))}`
      console.log(`  ${metric.padEnd(12)} ${[...results].map(of).join('   ')}`)
    }
  }
} finally {
  await browser.close()
  await rm(folder, { recursive: true, force: true }).catch(() => {})
}
