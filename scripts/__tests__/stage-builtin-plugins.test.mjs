import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { builtinPluginIds } from '../stage-builtin-plugins.mjs'

test('the bundle ships the built-in and the optional plugins', () => {
  const source = [
    'pub(crate) const BUILTIN_PLUGINS: &[&str] = &[\n    "todo-finder",\n    "csv-editor",\n];',
    'pub(crate) const OPTIONAL_PLUGINS: &[&str] = &["git-toolbox", "solidity"];',
  ].join('\n')
  assert.deepEqual(builtinPluginIds(source), ['todo-finder', 'csv-editor', 'git-toolbox', 'solidity'])
})

test('a missing list is an error, not an empty bundle', () => {
  assert.throws(() => builtinPluginIds('pub(crate) const BUILTIN_PLUGINS: &[&str] = &["a"];'), /OPTIONAL_PLUGINS/)
})

test('Markdown Explorer is bundled at first start with no plugin-runtime permissions', () => {
  const root = new URL('../../', import.meta.url)
  const source = readFileSync(new URL('src-tauri/src/builtin_plugins.rs', root), 'utf8')
  const builtin = /BUILTIN_PLUGINS: &\[&str\] = &\[([^\]]*)\]/.exec(source)?.[1]
  assert.match(builtin ?? '', /"markdown-explorer"/)
  const manifest = readFileSync(new URL('plugins/official/markdown-explorer/plugin.toml', root), 'utf8')
  const bundled = readFileSync(new URL('src-tauri/builtin-plugins/markdown-explorer/plugin.toml', root), 'utf8')
  assert.equal(bundled, manifest)
  assert.match(manifest, /^id = "omniterm\.markdown-explorer"$/m)
  assert.doesNotMatch(manifest, /^(?:wasm\s*=|\[capabilities\])/m)
})
