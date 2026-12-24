/**
 * A long chat that is working while no text streams: what it costs in a production build, and how
 * much of that each running animation is (cancelled one name at a time). Not part of the test run.
 *
 *   node tests/perf/chat-idle.mjs [--runs N] [--seconds N] [--dist label=folder]...
 *
 * Needs what `chat-stream.mjs` needs.
 */
import { parseArgs } from 'node:util'

import { findBrowser, launchBrowser } from '../web/lib/browser.mjs'
import { findDemo, hasBundle, startDemo } from '../web/lib/demo.mjs'
import { openPage, sleep } from '../web/lib/page.mjs'
import { BROWSER_FLAGS, buildsFrom, serveFrom, signIn } from './app.mjs'
import { measure, median } from './measure.mjs'
import { FIRST_TEXT, waitingConversation } from './scene.mjs'

const { values: options } = parseArgs({
  options: {
    runs: { type: 'string', default: '3' },
    seconds: { type: 'string', default: '5' },
    dist: { type: 'string', multiple: true },
  },
})

/** Running animations by name, without the build's suffix. */
const RUNNING = `document.getAnimations().filter((a) => a.playState === 'running')
  .map((a) => a.animationName ?? 'transition')`

async function run(executable, binary, { folder }) {
  const demo = await startDemo(binary)
  let browser
  try {
    demo.send({ scene: { status: 'running', entries: waitingConversation() } })
    browser = await launchBrowser(executable, BROWSER_FLAGS)
    const page = await openPage(browser.connection, { width: 1440, height: 900, touch: false, shots: '.' })
    await page.send('Performance.enable')
    await signIn(page, demo)
    await serveFrom(page, new URL(demo.url).origin, folder)
    await page.goto(`${demo.url}/`)
    await page.press('.web-row', /Greet the reader/)
    await page.waitFor(`document.body.textContent.includes('${FIRST_TEXT}')`, 'the whole conversation', 60_000)
    await sleep(2000)
    const sample = () => measure(browser.connection, page, Number(options.seconds))
    const running = await page.evaluate(RUNNING)
    const results = { 'as built': await sample() }
    // One name more cancelled at each step, so each step's drop is that animation's cost.
    for (const name of new Set(running)) {
      await page.evaluate(`document.getAnimations().filter((a) => a.animationName === ${JSON.stringify(name)})
        .forEach((a) => a.cancel())`)
      await sleep(500)
      results[`without ${name} too`] = await sample()
    }
    return { running, results }
  } finally {
    await browser?.close()
    await demo.stop()
  }
}

const executable = findBrowser()
const binary = findDemo()
if (!executable || !binary || !hasBundle()) {
  throw new Error('needs a browser, the demo server and dist/: see the top of chat-stream.mjs')
}
const builds = buildsFrom(options.dist)
const all = new Map(builds.map(({ label }) => [label, []]))
for (let i = 0; i < Number(options.runs); i++) {
  for (const build of builds) all.get(build.label).push(await run(executable, binary, build))
}
for (const [label, runs] of all) {
  console.log(`\n${label}: median (min-max) of ${runs.length} run(s); running: ${runs[0].running.join(', ')}`)
  for (const step of Object.keys(runs[0].results)) {
    console.log(`  ${step}`)
    for (const metric of Object.keys(runs[0].results[step])) {
      console.log(`    ${metric.padEnd(12)} ${median(runs.map((r) => r.results[step][metric]))}`)
    }
  }
}
