/**
 * How heavy a long chat is while its reply streams and a terminal prints beside it: a
 * production build in a real browser against the Web Access demo server, made-up data only.
 * Not part of the test run.
 *
 *   node tests/perf/chat-stream.mjs [--runs N] [--updates N] [--dist label=folder]...
 *        [--profile file.cpuprofile] [--shot file.png]
 *
 * Needs what `tests/web` needs: a Chromium (OMNITERM_WEB_BROWSER), the demo server
 * (`cargo build -p omniterm-web-access --example demo`) and `pnpm build:frontend`. With more
 * than one `--dist`, the runs alternate between the builds.
 */
import { writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'

import { findBrowser, launchBrowser } from '../web/lib/browser.mjs'
import { findDemo, hasBundle, startDemo } from '../web/lib/demo.mjs'
import { openPage, sleep } from '../web/lib/page.mjs'
import { BROWSER_FLAGS, buildsFrom, serveFrom, signIn } from './app.mjs'
import { chunks, END_TEXT, FIRST_TEXT, longConversation } from './scene.mjs'

const UPDATE_MS = 40
const OUTPUT_MS = 40
const TERMINAL_ROWS = `(document.querySelector('.web-terminal .xterm-rows')?.textContent ?? '')`

const { values: options } = parseArgs({
  options: {
    runs: { type: 'string', default: '1' },
    updates: { type: 'string', default: '300' },
    dist: { type: 'string', multiple: true },
    profile: { type: 'string' },
    shot: { type: 'string' },
  },
})

const builds = buildsFrom(options.dist)

/** The chat in one pane and a printing terminal beside it, both in view. */
async function arrange(page) {
  const painted = `document.body.textContent.includes(${JSON.stringify(FIRST_TEXT)})`
  await page.press('.web-row', /Demo shell/)
  await page.waitFor(`${TERMINAL_ROWS}.includes('made-up check')`, 'terminal output')
  await page.press('button[aria-label="Split Right"]')
  await page.press('.web-row', /Greet the reader/)
  await page.waitFor(painted, 'the whole conversation', 60_000)
  await page.waitFor(`[...document.querySelectorAll('.web-terminal')].some((t) => t.checkVisibility())`, 'both panes')
}

/** The number of the last line the terminal in view shows: it kept printing when this grew. */
const lastLine = (page) =>
  page.evaluate(`(() => {
    const shown = [...document.querySelectorAll('.web-terminal')].find((t) => t.checkVisibility())
    const text = shown?.querySelector('.xterm-rows')?.textContent ?? ''
    return Math.max(0, ...[...text.matchAll(/ok\\s+(\\d+)\\s+-/g)].map((found) => Number(found[1])))
  })()`)

async function reading(page) {
  await page.send('HeapProfiler.collectGarbage')
  const { metrics } = await page.send('Performance.getMetrics')
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
}

async function stream(page, demo, updates) {
  const parts = chunks(updates)
  const linesBefore = await lastLine(page)
  const before = await reading(page)
  // Set up after the forced collection above, which would otherwise count as a frame gap.
  await page.evaluate(`window.__long = [];
    new PerformanceObserver((list) => list.getEntries().forEach((e) => window.__long.push(e.duration)))
      .observe({ type: 'longtask' });
    window.__frames = [performance.now()];
    requestAnimationFrame(function frame(now) { window.__frames.push(now); requestAnimationFrame(frame) })`)
  if (options.profile) {
    await page.send('Profiler.enable')
    await page.send('Profiler.setSamplingInterval', { interval: 200 })
    await page.send('Profiler.start')
  }
  const start = performance.now()
  for (const [i, text] of parts.entries()) {
    await sleep(Math.max(0, start + i * UPDATE_MS - performance.now()))
    demo.send({ scene: { append: text } })
  }
  await page.waitFor(`document.body.textContent.includes('${END_TEXT}')`, 'the end of the reply', 120_000)
  const seconds = (performance.now() - start) / 1000
  if (options.profile) {
    const { profile } = await page.send('Profiler.stop')
    await writeFile(options.profile, JSON.stringify(profile))
  }
  const frames = await page.evaluate('window.__frames')
  const long = await page.evaluate('window.__long')
  const after = await reading(page)
  const lines = (await lastLine(page)) - linesBefore
  if (lines <= 0) throw new Error('the terminal stopped printing while the reply streamed')
  const delta = (name) => (after[name] - before[name]) * 1000
  return {
    'stream s': seconds,
    'terminal lines': lines,
    'frames drawn': frames.length - 1,
    'longest frame gap ms': Math.max(...frames.slice(1).map((now, i) => now - frames[i])),
    'long tasks': long.length,
    'longest ms': Math.max(0, ...long),
    'over 50 ms': long.reduce((sum, ms) => sum + Math.max(0, ms - 50), 0),
    'ScriptDuration ms': delta('ScriptDuration'),
    'LayoutDuration ms': delta('LayoutDuration'),
    'RecalcStyleDuration ms': delta('RecalcStyleDuration'),
    'TaskDuration ms': delta('TaskDuration'),
    'layouts': after.LayoutCount - before.LayoutCount,
    'heap start MB': before.JSHeapUsedSize / 1e6,
    'heap end MB': after.JSHeapUsedSize / 1e6,
  }
}

async function run(executable, binary, { folder }) {
  const demo = await startDemo(binary)
  let browser
  let page
  try {
    demo.send({ scene: { status: 'running', entries: longConversation() } })
    browser = await launchBrowser(executable, BROWSER_FLAGS)
    page = await openPage(browser.connection, { width: 1440, height: 900, touch: false, shots: dirname(options.shot ?? '.') })
    await page.send('Performance.enable')
    await signIn(page, demo)
    await serveFrom(page, new URL(demo.url).origin, folder)
    await page.goto(`${demo.url}/`)
    await page.see('.web-row', /Greet the reader/, 60_000)
    await arrange(page)
    // Let the earlier rows be marked as off screen and the load's work end.
    await sleep(1500)
    const result = await stream(page, demo, Number(options.updates))
    if (options.shot) {
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(options.shot, Buffer.from(data, 'base64'))
    }
    for (const problem of page.problems) {
      if (problem.kind === 'exception') console.error(`page: ${problem.text}`)
    }
    return result
  } catch (error) {
    if (page && options.shot) await page.shot('failed').catch((e) => console.error(e.message))
    for (const problem of page?.problems ?? []) console.error(`page ${problem.kind}: ${problem.text}`)
    throw error
  } finally {
    await browser?.close()
    await demo.stop()
  }
}

const median = (sorted) => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2
const round = (value) => (value >= 100 ? Math.round(value) : Math.round(value * 10) / 10)

const executable = findBrowser()
const binary = findDemo()
if (!executable || !binary || !hasBundle()) {
  throw new Error('needs a browser, the demo server and dist/: see the top of this file')
}
process.env.DEMO_OUTPUT_MS = String(OUTPUT_MS)

const results = new Map(builds.map(({ label }) => [label, []]))
for (let i = 1; i <= Number(options.runs); i++) {
  for (const build of builds) {
    const result = await run(executable, binary, build)
    results.get(build.label).push(result)
    const line = Object.entries(result).map(([name, value]) => `${name}=${round(value)}`)
    console.log(`run ${i} ${build.label}: ${line.join(', ')}`)
  }
}
for (const [label, runs] of results) {
  console.log(`\n${label}: median (min-max) of ${runs.length} run(s)`)
  for (const name of Object.keys(runs[0])) {
    const sorted = runs.map((r) => r[name]).sort((a, b) => a - b)
    console.log(`  ${name.padEnd(24)} ${round(median(sorted))} (${round(sorted[0])}-${round(sorted.at(-1))})`)
  }
}
