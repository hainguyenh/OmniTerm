import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const tauriRoot = new URL('../../src-tauri/', import.meta.url)

async function nsisConfig(file) {
  const config = JSON.parse(await readFile(new URL(file, tauriRoot), 'utf8'))
  return config.bundle?.windows?.nsis
}

test('the NSIS finish page offers the desktop shortcut unchecked without changing Run OmniTerm', async () => {
  const nsis = {
    ...await nsisConfig('tauri.conf.json'),
    ...await nsisConfig('tauri.windows.conf.json'),
  }
  assert.ok(nsis.installerHooks, 'Tauri must include the NSIS finish page override')
  assert.equal(nsis.template, undefined, 'keep Tauri’s standard install, upgrade and shortcut behavior')
  const source = await readFile(new URL(nsis.installerHooks, tauriRoot), 'utf8')
  assert.match(source, /^!define[ \t]+MUI_FINISHPAGE_SHOWREADME_NOTCHECKED[ \t]*\r?$/m)
  assert.doesNotMatch(source, /^!define[ \t]+MUI_FINISHPAGE_RUN_NOTCHECKED\b/m)
})
