import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { changelogSection, commitRange, contributorLogins, describeFile, releaseNotes } from '../release-notes.mjs'

const workflow = readFileSync(new URL('../../.github/workflows/build-release.yml', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')
const page = (extra = {}) => releaseNotes({
  tag: 'v1.2.0',
  repo: 'acme/app',
  changelog: '### Added\n- A thing.',
  logins: ['octo-dev'],
  files: [
    { name: 'App_1.2.0_x64-setup.exe', size: 2 * 1024 * 1024 },
    { name: 'App_1.2.0_x64-setup.exe.sha256', size: 64 },
    { name: 'acme.csv-editor-0.3.0.oiplugin', size: 2048 },
  ],
  pluginNames: new Map([['acme.csv-editor', 'CSV Editor']]),
  ...extra,
})

test('the page lists plugin packages with their names', () => {
  assert.match(page(), /### Windows\n\n[^#]*App_1\.2\.0_x64-setup\.exe`/)
  assert.ok(page().includes(
    '| [`acme.csv-editor-0.3.0.oiplugin`](https://github.com/acme/app/releases/download/v1.2.0/acme.csv-editor-0.3.0.oiplugin) | CSV Editor | 2.00 KB |',
  ))
  assert.doesNotMatch(page(), /sha256/)
  assert.doesNotMatch(page({ files: [] }), /### (?:Windows|Plugins)/)
})

// Regression: GitHub shows its own Contributors block, so a section on the page was a second one.
test('contributors are mentioned once, inside the folded changelog, with no section of their own', () => {
  assert.doesNotMatch(page(), /#+ Contributors/)
  assert.match(page(), /<details>[\s\S]*Thanks to @octo-dev\.\n\n<\/details>/)
  assert.equal(page().match(/@octo-dev/g).length, 1)
  assert.match(page({ changelog: '' }), /^Thanks to @octo-dev\./)
  assert.doesNotMatch(page({ logins: [] }), /Thanks to/)
})

test('only accounts are contributors: no plain names, bots or repeats', () => {
  assert.deepEqual(contributorLogins([
    'Some Person|person@example.com',
    'Some Person|12+octo-dev@users.noreply.github.com',
    'octo-dev|dev@example.com',
    'dependabot[bot]|1+dependabot[bot]@users.noreply.github.com',
    'github-actions|actions@example.com',
  ].join('\n')), ['octo-dev'])
})

test('the changelog section and the commits are those of the released tag', () => {
  const changelog = '# Changelog\n\n## [Unreleased]\n- next\n\n## [v1.2.0] — 2030-01-01\n- this\n\n## [1.1.0]\n- old'
  assert.equal(changelogSection(changelog, 'v1.2.0'), '- this')
  assert.equal(changelogSection(changelog, 'v1.1.0'), '- old')
  assert.equal(changelogSection(`${changelog}\n\n## [v1.2.0]\n- stale`, 'v1.2.0'), '- this')
  assert.equal(changelogSection(changelog, 'v9.0.0'), '- next')
  assert.equal(commitRange(['v1.2.0', 'v1.1.0'], 'v1.2.0'), 'v1.1.0..v1.2.0')
  assert.equal(commitRange(['v1.1.0'], 'v1.2.0'), 'v1.1.0..HEAD')
  assert.equal(commitRange([], 'v1.2.0'), 'HEAD')
})

test('no version has two sections in the changelog', () => {
  const headings = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8').match(/^## \[[^\]]+\]/gm)
  assert.deepEqual(headings, [...new Set(headings)])
})

test('each kind of file has its table', () => {
  const group = (name) => describeFile(name)?.group
  assert.deepEqual(
    ['a-portable.exe', 'a-portable.zip', 'a.AppImage', 'a.deb', 'a.dmg', 'a.b-1.0.0.oiplugin', 'a.txt'].map(group),
    ['Windows', 'Windows', 'Linux', 'Linux', 'macOS', 'Plugins', undefined],
  )
})

test('the release workflow packs, uploads and publishes the plugin packages', () => {
  assert.match(workflow, /for staged in \S+builtin-plugins\/\*\/; do\n\s+"\$tool" pack "\S+plugins\/official\/\$\(basename "\$staged"\)"/)
  assert.match(workflow, /name: OmniTerm-plugins\n\s+path: artifacts\/plugins\/\*\.oiplugin\n\s+if-no-files-found: error/)
  assert.match(workflow, /pattern: OmniTerm-\*/)
  assert.match(workflow, /release-artifacts\/\*\*\/\*\.oiplugin/)
  assert.match(workflow, /run: node scripts\/release-notes\.mjs/)
})
