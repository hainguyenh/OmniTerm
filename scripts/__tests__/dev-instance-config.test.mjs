import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { DEV_PORT } from '../free-dev-port.mjs'

const root = path.resolve(import.meta.dirname, '..', '..')
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const devConfig = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.dev.conf.json'), 'utf8'))
const viteConfig = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8')

test('development Tauri commands use an isolated application identifier', () => {
  assert.equal(devConfig.identifier, 'com.omniterm.dev')
  assert.notEqual(devConfig.identifier, 'com.omniterm.app')
  for (const scriptName of ['tauri:dev:basic']) {
    assert.match(packageJson.scripts[scriptName], /--config src-tauri\/tauri\.dev\.conf\.json/)
  }
})

test('the dev server has a port of its own, the same everywhere', () => {
  const tauriConfig = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'))
  assert.notEqual(DEV_PORT, 5173, "Vite's default port belongs to the developer's other projects")
  assert.match(viteConfig, new RegExp(`port: ${DEV_PORT},`))
  assert.equal(tauriConfig.build.devUrl, `http://localhost:${DEV_PORT}`)
  const ports = [...tauriConfig.app.security.devCsp.matchAll(/(?:ws|http):\/\/localhost:(\d+)/g)]
  assert.deepEqual(ports.map((match) => Number(match[1])), [DEV_PORT, DEV_PORT])
})

test('dev scripts name the TypeScript config, not a vite.config.js left by tsc -b', () => {
  for (const scriptName of ['dev', 'dev:frontend']) {
    assert.match(packageJson.scripts[scriptName], /vite --config vite\.config\.ts$/)
  }
})

test('Vite dev watcher ignores patch artifacts', () => {
  assert.match(viteConfig, /watch:\s*\{[\s\S]*ignored:\s*\[[^\]]*['"]\*\*\/\*\.patch['"]/m)
})

test('Vite dev watcher ignores cargo target artifacts so EBUSY does not crash HMR', () => {
  // The `**/target/**` glob is silently dropped by anymatch in Vite 8's bundled
  // chokidar on Windows absolute paths; the exclude for cargo's target tree is a
  // function (`isCargoTarget`) so anymatch preserves it verbatim.
  assert.match(viteConfig, /watch:\s*\{[\s\S]*ignored:\s*\[[^\]]*isCargoTarget/m)
})
