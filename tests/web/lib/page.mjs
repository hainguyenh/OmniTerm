/** One browser tab driven as a person would: real clicks and keys, and what it logs. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { INJECTED } from './inpage.mjs'

const KEY_CODES = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, End: 35, Home: 36, ArrowUp: 38, ArrowDown: 40 }
export const CTRL = 2

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function openPage(connection, { width, height, touch, shots }) {
  const { browserContextId } = await connection.send('Target.createBrowserContext')
  const { targetId } = await connection.send('Target.createTarget', {
    url: 'about:blank',
    browserContextId,
  })
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => connection.send(method, params, sessionId)

  /** Console errors, uncaught exceptions and policy violations, in order. */
  const problems = []
  /** A test's own handlers of DevTools events, by method. */
  const handlers = new Map()
  connection.listen(sessionId, (method, params) => {
    handlers.get(method)?.(params)
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const text = params.args.map((a) => a.description ?? String(a.value)).join(' ')
      problems.push({ kind: 'console', text })
    } else if (method === 'Runtime.exceptionThrown') {
      const thrown = params.exceptionDetails
      problems.push({ kind: 'exception', text: thrown.exception?.description ?? thrown.text })
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
      const { source, text, url } = params.entry
      problems.push({ kind: source, text: `${text} ${url ?? ''}`.trim() })
    } else if (method === 'Runtime.bindingCalled' && params.name === 'reportViolation') {
      problems.push({ kind: 'csp', text: params.payload })
    } else if (method === 'Page.javascriptDialogOpening') {
      problems.push({ kind: 'dialog', text: params.message })
      void send('Page.handleJavaScriptDialog', { accept: true })
    }
  })
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.enable')
  await send('Runtime.addBinding', { name: 'reportViolation' })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: INJECTED })
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: touch,
  })
  await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 })
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    }
    return result.value
  }

  const waitFor = async (expression, what = expression, timeout = 15_000) => {
    const end = Date.now() + timeout
    for (;;) {
      // A navigation in between destroys the context; ask again.
      const value = await evaluate(expression).catch(() => undefined)
      if (value) return value
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
      await sleep(100)
    }
  }

  const find = (css, name) =>
    `window.__t.find(${JSON.stringify(css)}, ${name ? JSON.stringify(name.source ?? name) : 'null'})`
  const exists = (css, name) => evaluate(`!!${find(css, name)}`)
  const see = (css, name, timeout) =>
    waitFor(`!!${find(css, name)}`, `${css} ${name ?? ''}`, timeout)
  const gone = (css, name) => waitFor(`!${find(css, name)}`, `${css} ${name ?? ''} to go`)

  /**
   * Taps or clicks the middle of the element, which must be the thing on top there. `count` 2 is a
   * mouse's double click.
   */
  const press = async (css, name, count = 1) => {
    const at = `window.__t.point(${find(css, name)})`
    let point
    // A finger waits for a layout that is still moving (a strip scrolling into place) to stop.
    for (let before; ; before = point) {
      point = await waitFor(at, `a reachable ${css} ${name ?? ''}`)
      if (before && before.x === point.x && before.y === point.y) break
      await sleep(100)
    }
    if (touch) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      for (let clickCount = 1; clickCount <= count; clickCount++) {
        const mouse = { ...point, button: 'left', clickCount }
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...mouse })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...mouse })
      }
    }
  }

  /** Presses at `from`, moves to `to` in steps and lets go: a finger on touch, else the mouse. */
  const drag = async (from, to, steps = 8) => {
    const at = (i) => ({
      x: Math.round(from.x + ((to.x - from.x) * i) / steps),
      y: Math.round(from.y + ((to.y - from.y) * i) / steps),
    })
    if (touch) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
      for (let i = 1; i <= steps; i++) {
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(i)] })
        await sleep(30)
      }
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      const mouse = (type, point) => send('Input.dispatchMouseEvent', { type, ...point, button: 'left', buttons: 1 })
      await mouse('mousePressed', from)
      for (let i = 1; i <= steps; i++) await mouse('mouseMoved', at(i))
      await mouse('mouseReleased', to)
    }
  }

  const insert = (text) => send('Input.insertText', { text })

  const key = async (name, modifiers = 0) => {
    const printable = name.length === 1 && !(modifiers & CTRL)
    const text = printable ? name : name === 'Enter' ? '\r' : undefined
    const code = KEY_CODES[name] ?? name.toUpperCase().charCodeAt(0)
    const event = { key: name, modifiers, windowsVirtualKeyCode: printable ? 0 : code }
    await send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      ...event,
      text,
      unmodifiedText: text,
    })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }

  const goto = async (url) => {
    await send('Page.navigate', { url })
    await waitFor(
      `location.href.startsWith(${JSON.stringify(new URL(url).origin)}) && document.readyState === 'complete'`,
      `the page at ${url}`,
    )
  }

  const shot = async (name) => {
    // Let transitions and lazy chunks settle first.
    await sleep(350)
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(shots, `${width}-${name}.png`), Buffer.from(data, 'base64'))
  }

  return {
    width,
    touch,
    problems,
    send,
    on: (method, handler) => handlers.set(method, handler),
    evaluate,
    waitFor,
    exists,
    see,
    gone,
    press,
    drag,
    insert,
    key,
    goto,
    shot,
    close: () => connection.send('Target.disposeBrowserContext', { browserContextId }),
  }
}
