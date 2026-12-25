/** What an idle page costs: CPU of the whole browser, the main thread's share and repaints. */
import { sleep } from '../web/lib/page.mjs'

async function cpuSeconds(connection) {
  const { processInfo } = await connection.send('SystemInfo.getProcessInfo')
  return processInfo.reduce((sum, { cpuTime }) => sum + cpuTime, 0)
}

async function metrics(page) {
  const found = await page.send('Performance.getMetrics')
  return Object.fromEntries(found.metrics.map(({ name, value }) => [name, value]))
}

export async function measure(connection, page, seconds) {
  let paints = 0
  page.on('Tracing.dataCollected', ({ value }) => {
    paints += value.filter((event) => event.name === 'Paint' && event.ph !== 'E').length
  })
  const done = new Promise((resolve) => page.on('Tracing.tracingComplete', resolve))
  const cpu = await cpuSeconds(connection)
  const before = await metrics(page)
  await page.send('Tracing.start', { categories: '-*,devtools.timeline', transferMode: 'ReportEvents' })
  await sleep(seconds * 1000)
  await page.send('Tracing.end')
  const after = await metrics(page)
  const used = (await cpuSeconds(connection)) - cpu
  await done
  const perSecond = (name) => ((after[name] - before[name]) * 1000) / seconds
  return {
    'cpu ms/s': (used * 1000) / seconds,
    'main ms/s': perSecond('TaskDuration'),
    'style ms/s': perSecond('RecalcStyleDuration'),
    'layout ms/s': perSecond('LayoutDuration'),
    'paints/s': paints / seconds,
  }
}

/** "median (min-max)" of the values. */
export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2
  return `${middle.toFixed(1)} (${sorted[0].toFixed(1)}-${sorted.at(-1).toFixed(1)})`
}
