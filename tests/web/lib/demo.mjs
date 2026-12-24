/**
 * The demo server (crates/web-access/examples/demo.rs) as a child process, its log of what reached
 * the backend, and a TCP relay in front of it that a test can cut like a network.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const REPO = fileURLToPath(new URL('../../../', import.meta.url))

export function findDemo() {
  const name = process.platform === 'win32' ? 'demo.exe' : 'demo'
  if (process.env.OMNITERM_WEB_DEMO) {
    return existsSync(process.env.OMNITERM_WEB_DEMO) ? process.env.OMNITERM_WEB_DEMO : null
  }
  const target = process.env.CARGO_TARGET_DIR ?? join(REPO, 'target')
  const path = join(target, 'debug', 'examples', name)
  return existsSync(path) ? path : null
}

export const hasBundle = () => existsSync(join(REPO, 'dist', 'index.html'))

export async function startDemo(binary) {
  // Made for this run and never written anywhere.
  const username = `demo-${randomBytes(4).toString('hex')}`
  const password = randomBytes(18).toString('base64url')
  const child = spawn(binary, [], {
    env: { ...process.env, DEMO_USER: username, DEMO_PASSWORD: password },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const log = []
  const waiting = new Set()
  let errors = ''
  child.stderr.on('data', (chunk) => (errors += chunk))
  createInterface({ input: child.stdout }).on('line', (line) => {
    log.push(JSON.parse(line))
    for (const check of waiting) check()
  })
  const exited = new Promise((resolve) => child.once('exit', resolve))

  /** The first line from `from` on that matches. */
  const waitFor = (matches, { from = 0, timeout = 15_000, what = 'a log line' } = {}) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const found = log.slice(from).find(matches)
        if (!found) return
        waiting.delete(check)
        clearTimeout(timer)
        resolve(found)
      }
      const timer = setTimeout(() => {
        waiting.delete(check)
        reject(new Error(`the server never saw ${what}`))
      }, timeout)
      waiting.add(check)
      check()
    })

  const ready = await Promise.race([
    waitFor((line) => line.ready, { timeout: 60_000, what: 'its own start' }),
    exited.then((code) => Promise.reject(new Error(`the demo exited with ${code}: ${errors}`))),
  ])

  return {
    url: ready.url,
    /** The real folder behind the made-up path the browser is told. */
    folder: ready.folder,
    username,
    password,
    log,
    mark: () => log.length,
    /** Asks the demo for what the desktop app would do, one JSON line on its stdin. */
    send: (message) => child.stdin.write(`${JSON.stringify(message)}\n`),
    calls: (command, from = 0) => log.slice(from).filter((line) => line.invoke === command),
    called: (command, options = {}) =>
      waitFor((line) => line.invoke === command, { what: command, ...options }),
    waitFor,
    /** Closing stdin is how it is told to leave; true when it did so by itself. */
    async stop() {
      let killed = false
      child.stdin.end()
      const timer = setTimeout(() => {
        killed = true
        child.kill()
      }, 10_000)
      await exited
      clearTimeout(timer)
      return !killed
    },
  }
}

export async function startRelay(url) {
  const target = new URL(url)
  const sockets = new Set()
  let cut = false
  const server = createServer((client) => {
    if (cut) return client.destroy()
    const upstream = connect(Number(target.port), target.hostname)
    const both = [client, upstream]
    for (const socket of both) {
      sockets.add(socket)
      socket.on('error', () => both.forEach((s) => s.destroy()))
      socket.on('close', () => {
        sockets.delete(socket)
        both.forEach((s) => s.destroy())
      })
    }
    client.pipe(upstream)
    upstream.pipe(client)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const drop = () => sockets.forEach((socket) => socket.destroy())
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    /** Every connection is lost, and new ones are refused until `restore`. */
    cut() {
      cut = true
      drop()
    },
    restore() {
      cut = false
    },
    close() {
      drop()
      return new Promise((resolve) => server.close(resolve))
    },
  }
}
