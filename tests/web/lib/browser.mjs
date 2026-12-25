/** Finds an installed Edge or Chrome, starts it headless on its own profile and speaks DevTools. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const START_TIMEOUT_MS = 30_000

export function findBrowser() {
  const env = process.env
  if (env.OMNITERM_WEB_BROWSER) {
    return existsSync(env.OMNITERM_WEB_BROWSER) ? env.OMNITERM_WEB_BROWSER : null
  }
  const windows = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((root) => [
      join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ])
  const mac = [
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]
  const names = ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']
  const onPath = (env.PATH ?? '')
    .split(delimiter)
    .flatMap((dir) => names.map((name) => join(dir, name)))
  const candidates = { win32: windows, darwin: mac }[process.platform] ?? onPath
  return candidates.find((path) => existsSync(path)) ?? null
}

/** One DevTools connection to the whole browser; pages are sessions on it. */
class Connection {
  #socket
  #next = 1
  #pending = new Map()
  #listeners = new Map()

  constructor(socket) {
    this.#socket = socket
    socket.addEventListener('message', (event) => this.#receive(JSON.parse(event.data)))
    socket.addEventListener('close', () => {
      for (const { reject } of this.#pending.values()) reject(new Error('the browser went away'))
      this.#pending.clear()
    })
  }

  send(method, params = {}, sessionId) {
    const id = this.#next++
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject, method })
      this.#socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
  }

  listen(sessionId, listener) {
    this.#listeners.set(sessionId, listener)
  }

  #receive(message) {
    if (message.id === undefined) {
      this.#listeners.get(message.sessionId)?.(message.method, message.params)
      return
    }
    const call = this.#pending.get(message.id)
    this.#pending.delete(message.id)
    if (message.error) call?.reject(new Error(`${call.method}: ${message.error.message}`))
    else call?.resolve(message.result)
  }
}

/** The DevTools address Chromium prints once it listens. */
function endpointOf(child) {
  return new Promise((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => reject(new Error('the browser did not start')), START_TIMEOUT_MS)
    child.stderr.on('data', (chunk) => {
      if (text.length > 1 << 20) return
      text += chunk
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(text)
      if (!found) return
      clearTimeout(timer)
      resolve(found[1])
    })
    child.once('exit', (code) => reject(new Error(`the browser exited with ${code}`)))
  })
}

export async function launchBrowser(executable, flags = []) {
  const profile = await mkdtemp(join(tmpdir(), 'omniterm-web-browser-'))
  const child = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      // Without WebGL xterm draws its rows as text, which a test can read.
      '--disable-3d-apis',
      ...flags,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const exited = new Promise((resolve) => child.once('exit', resolve))
  const socket = new WebSocket(await endpointOf(child))
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', () => reject(new Error('no DevTools socket')), { once: true })
  })
  const connection = new Connection(socket)
  const close = async () => {
    await connection.send('Browser.close').catch(() => child.kill())
    const timer = setTimeout(() => child.kill(), 10_000)
    await exited
    clearTimeout(timer)
    socket.close()
    // Helper processes let go of the profile a moment after the main one.
    await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {})
  }
  return { connection, close }
}
