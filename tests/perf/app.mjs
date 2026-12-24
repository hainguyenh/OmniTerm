/**
 * The signed-in browser UI for the performance measurements: the demo server's page, served from
 * any build of the frontend.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'

import { REPO } from '../web/lib/demo.mjs'

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' }

/** `label=folder` arguments as builds; this checkout's `dist/` when there are none. */
export const buildsFrom = (values) =>
  (values ?? [`dist=${join(REPO, 'dist')}`]).map((value) => {
    const at = value.indexOf('=')
    const folder = resolve(value.slice(at + 1))
    if (!existsSync(join(folder, 'index.html'))) throw new Error(`no index.html in ${folder}`)
    return { label: at < 0 ? folder : value.slice(0, at), folder }
  })

/** A page answered from a folder counts as public to Chromium, which would refuse the socket. */
export const BROWSER_FLAGS = ['--disable-features=LocalNetworkAccessChecks']

/** What the server adds to `index.html`, so the frontend talks to it rather than to Tauri. */
const MARKER = '<head><meta name="omniterm-web" content="1">'

function contents(file) {
  const bytes = readFileSync(file)
  return extname(file) === '.html' ? Buffer.from(bytes.toString().replace('<head>', MARKER)) : bytes
}

/** The signed-in page is loaded from `folder`, so builds can be compared without moving `dist/`. */
export async function serveFrom(page, origin, folder) {
  page.on('Fetch.requestPaused', ({ requestId, request }) => {
    const path = decodeURIComponent(new URL(request.url).pathname)
    const file = join(folder, normalize(path === '/' ? 'index.html' : path))
    const found = request.method === 'GET' && file.startsWith(folder) && existsSync(file) && statSync(file).isFile()
    const answered = found
      ? page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: TYPES[extname(file)] ?? 'application/octet-stream' }],
          body: contents(file).toString('base64'),
        })
      : page.send('Fetch.continueRequest', { requestId })
    // The page can drop a request while it is answered (a reload).
    answered.catch(() => {})
  })
  await page.send('Fetch.enable', { patterns: [{ urlPattern: `${origin}/*` }] })
}

export async function signIn(page, demo) {
  await page.goto(`${demo.url}/`)
  await page.waitFor(`!!document.querySelector('#password')`, 'the sign-in form')
  await page.press('#username')
  await page.insert(demo.username)
  await page.press('#password')
  await page.insert(demo.password)
  await page.press('button[type="submit"]')
  await page.see('.web-shell', undefined, 60_000)
}
