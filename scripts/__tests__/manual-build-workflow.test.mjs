import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const workflow = readFileSync(new URL('../../.github/workflows/manual-build.yml', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')
const steps = workflow.split('      - name: ')
const planner = steps.find((step) => step.startsWith('Select desktop targets\n'))
const flags = [...planner.matchAll(/^ +([A-Z_]+): \$\{\{ inputs\.(\w+) \}\}$/gm)]

function checkboxDefault(input) {
  const field = workflow.split(`      ${input}:\n`)[1]?.split(/\n      \w+:|\n\n/)[0]
  assert.match(field, /type: boolean\n +default: (true|false)\b/)
  return /^ +default: true$/m.test(field)
}

test('manual builds default to Windows installer and portable ZIP only', () => {
  assert.equal(flags.length, 8)
  for (const [, key, input] of flags) assert.equal(key, input.toUpperCase())
  const checked = flags.map(([, , input]) => input).filter(checkboxDefault)
  assert.deepEqual(checked, ['build_windows', 'windows_installer', 'windows_portable_zip'])
})

// Run the actual Ubuntu planner, not an independent copy of its branching logic.
test('manual builds compile once per selected platform and skip disabled formats', {
  skip: process.platform === 'win32',
}, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'omniterm-manual-build-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const script = planner.split('run: |\n')[1]
  let run = 0
  function plan(...enabled) {
    const fields = Object.fromEntries(flags.map(([, key, input]) => [key, String(enabled.includes(input))]))
    const output = `plan-${run++}`
    const result = spawnSync('bash', ['-c', script], {
      cwd,
      env: { ...process.env, ...fields, GITHUB_OUTPUT: output },
      encoding: 'utf8',
    })
    if (result.status !== 0) return result.stdout + result.stderr
    const [matrix, count] = readFileSync(join(cwd, output), 'utf8').split('\n')
    const { include } = JSON.parse(matrix.slice('matrix='.length))
    assert.equal(count, `count=${include.length}`)
    return include.map(({ id, tauri_args: args }) => [id, args])
  }

  const inputs = flags.map(([, , name]) => name)
  assert.deepEqual(plan(...inputs.filter(checkboxDefault)), [['windows', '--bundles nsis']])

  // All explicit checkbox combinations, including invalid enabled-without-format
  // choices and children still checked under a disabled platform.
  for (let mask = 0; mask < 2 ** inputs.length; mask++) {
    const enabled = inputs.filter((_, i) => mask & (1 << i))
    const on = new Set(enabled)
    const label = enabled.join(', ') || 'no checkboxes'
    const linuxFormats = ['appimage', 'deb'].filter((format) => on.has(`linux_${format}`))
    const actual = plan(...enabled)
    if (on.has('build_windows') && ![
      'windows_installer', 'windows_portable_exe', 'windows_portable_zip'
    ].some((name) => on.has(name))) {
      assert.match(actual, /Select at least one Windows format/, label)
    } else if (on.has('build_linux') && !linuxFormats.length) {
      assert.match(actual, /Select at least one Linux format/, label)
    } else if (!['build_windows', 'build_linux', 'build_macos'].some((name) => on.has(name))) {
      assert.match(actual, /No build target selected/, label)
    } else {
      const expected = []
      if (on.has('build_windows')) expected.push(['windows', on.has('windows_installer') ? '--bundles nsis' : '--no-bundle'])
      if (on.has('build_linux')) expected.push(['linux', `--bundles ${linuxFormats.join(',')}`])
      if (on.has('build_macos')) expected.push(['macos', '--target aarch64-apple-darwin'])
      assert.deepEqual(actual, expected, label)
    }
  }
})

test('each optional artifact and its checksum follow the same format switch', () => {
  const formats = {
    windows_installer: ['direct/windows-installer/*.exe'],
    windows_portable_exe: ['portable/*.exe', 'portable/*.exe.sha256'],
    windows_portable_zip: ['portable/*.zip', 'portable/*.zip.sha256'],
    linux_appimage: ['direct/linux-appimage/*.AppImage'],
    linux_deb: ['direct/linux-deb/*.deb'],
  }
  for (const [input, paths] of Object.entries(formats)) {
    for (const path of paths) {
      const upload = steps.find((step) => step.includes(`path: artifacts/${path}\n`))
      assert.ok(upload?.includes(`if: matrix.id == '${input.split('_')[0]}' && inputs.${input}\n`), path)
    }
  }
})
