import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { capFromEnv, cleanTargets, targetFolders } from '../clean-target.mjs'
import { BLOCK, listFiles, profile, sandbox, write } from './clean-target-fixtures.mjs'

test('the cap defaults to 30 GB and can be overridden by the environment', () => {
  const warnings = []
  const warn = (line) => warnings.push(line)
  assert.equal(capFromEnv({}, warn), 30 * 1024 ** 3)
  assert.equal(capFromEnv({ OMNITERM_TARGET_CAP_GB: '2.5' }, warn), 2.5 * 1024 ** 3)
  assert.equal(warnings.length, 0)
  for (const bad of ['nope', '0', '-4']) {
    assert.equal(capFromEnv({ OMNITERM_TARGET_CAP_GB: bad }, warn), 30 * 1024 ** 3)
  }
  assert.equal(warnings.length, 3)
})

test('the cleaned folders are the repository target and the two temporary targets', () => {
  const root = path.resolve('repo')
  const tempRoot = path.resolve('tmp')
  const temporary = [
    path.join(tempRoot, 'omniterm-cargo-target'),
    path.join(tempRoot, 'omniterm-rust-coverage-target'),
  ]
  assert.deepEqual(targetFolders({ root, tempRoot, env: {} }), [path.join(root, 'target'), ...temporary])

  const elsewhere = path.resolve('elsewhere')
  assert.deepEqual(
    targetFolders({ root, tempRoot, env: { CARGO_TARGET_DIR: elsewhere } }),
    [elsewhere, ...temporary],
  )
  assert.deepEqual(targetFolders({ root, tempRoot, env: { CARGO_TARGET_DIR: temporary[0] } }), temporary)
})

test('a CARGO_TARGET_DIR inside target/ci-* is never cleaned', () => {
  const root = path.resolve('repo')
  const folders = targetFolders({
    root,
    tempRoot: path.resolve('tmp'),
    env: { CARGO_TARGET_DIR: path.join(root, 'target', 'ci-test') },
  })
  assert.ok(!folders.some((folder) => folder.includes('ci-test')))
})

test('a folder under the cap is left alone', (t) => {
  const { target, options, calls } = sandbox(t)
  profile(target, 'debug')
  const before = listFiles(target)
  cleanTargets({ ...options, capBytes: 10 * BLOCK })
  assert.deepEqual(listFiles(target), before)
  assert.equal(calls.length, 0)
})

test('incremental data goes first and the clean-up stops once under the cap', (t) => {
  const { target, options } = sandbox(t)
  const debug = profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 2 * BLOCK + 500 })
  assert.ok(!fs.existsSync(path.join(debug.dir, 'incremental')))
  assert.ok(fs.existsSync(debug.deps))
  assert.ok(fs.existsSync(debug.build))
  assert.ok(fs.existsSync(debug.fingerprint))
})

test('the oldest profile loses deps, build and .fingerprint together', (t) => {
  const { target, options } = sandbox(t)
  const stale = profile(target, 'release', { ageHours: 100 })
  const fresh = profile(target, 'debug', { ageHours: 2 })
  cleanTargets({ ...options, capBytes: 2 * BLOCK + 500 })
  for (const name of ['.fingerprint', 'build', 'deps', 'incremental']) {
    assert.ok(!fs.existsSync(path.join(stale.dir, name)), `${name} of the oldest profile`)
  }
  assert.ok(fs.existsSync(fresh.deps))
  assert.ok(fs.existsSync(fresh.build))
  assert.ok(fs.existsSync(fresh.fingerprint))
})

test('profiles under a target triple or a coverage folder are found', (t) => {
  const { target, options } = sandbox(t)
  const triple = profile(target, path.join('wasm32-wasip2', 'release'))
  const coverage = profile(target, path.join('llvm-cov-target', 'x86_64-pc-windows-msvc', 'debug'))
  cleanTargets({ ...options, capBytes: 1 })
  assert.ok(!fs.existsSync(triple.deps))
  assert.ok(!fs.existsSync(coverage.deps))
})

test('necessary built files survive even a cap nothing can meet', (t) => {
  const { target, options } = sandbox(t)
  const release = profile(target, 'release')
  const kept = [
    write(path.join(release.dir, 'bundle', 'nsis', 'OmniTerm_setup.exe')),
    write(path.join(release.dir, 'bundle', 'nsis', 'OmniTerm_setup.exe.sig')),
    write(path.join(release.dir, 'omniterm.exe')),
    write(path.join(release.dir, 'libomniterm.rlib')),
    write(path.join(release.dir, 'builtin-plugins', 'plugin', 'plugin.wasm')),
    write(path.join(release.dir, 'builtinThemes', 'dark.json')),
  ]
  // Cargo hard-links profile-root binaries to their copy in deps.
  const linked = path.join(release.dir, 'omniterm-cli.exe')
  write(path.join(release.dir, 'deps', 'omniterm_cli-2.exe'))
  fs.linkSync(path.join(release.dir, 'deps', 'omniterm_cli-2.exe'), linked)
  cleanTargets({ ...options, capBytes: 1 })
  for (const file of [...kept, linked]) assert.ok(fs.existsSync(file), file)
  assert.ok(!fs.existsSync(path.join(release.dir, 'deps')))
  assert.equal(fs.readFileSync(linked, 'utf8').length, BLOCK)
})

test('removing a hard link that stays at the profile root frees nothing', (t) => {
  const { target, options } = sandbox(t)
  const stale = path.join(target, 'release')
  const binary = write(path.join(stale, 'deps', 'app-1.exe'), { size: 4 * BLOCK, ageHours: 100 })
  fs.mkdirSync(path.join(stale, '.fingerprint'), { recursive: true })
  fs.linkSync(binary, path.join(stale, 'app.exe'))
  const fresh = path.join(target, 'debug')
  write(path.join(fresh, '.fingerprint', 'a-1', 'lib-a'), { size: 100, ageHours: 2 })
  write(path.join(fresh, 'deps', 'liba-1.rlib'), { size: 2 * BLOCK, ageHours: 2 })
  // 6 blocks on disk. Counting the deps link as 4 freed blocks would wrongly stop at `release`.
  cleanTargets({ ...options, capBytes: 5 * BLOCK })
  assert.ok(!fs.existsSync(path.join(fresh, 'deps')))
  assert.ok(fs.existsSync(path.join(stale, 'app.exe')))
})

test('target/ci-* is neither counted nor touched', (t) => {
  const { target, options } = sandbox(t)
  const ci = profile(path.join(target, 'ci-test'), 'debug', { ageHours: 500 })
  const debug = profile(target, 'debug')
  const before = listFiles(target)
  cleanTargets({ ...options, capBytes: 4 * BLOCK })
  assert.deepEqual(listFiles(target), before, 'ci-* does not count towards the cap')
  cleanTargets({ ...options, capBytes: 1 })
  assert.ok(!fs.existsSync(debug.deps))
  for (const file of [ci.fingerprint, ci.build, ci.deps, ci.incremental]) assert.ok(fs.existsSync(file))
})

test('a folder written in the last few minutes is skipped with a message', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  write(path.join(debug.dir, 'deps', 'libfresh.rlib'), { ageHours: 0 })
  const before = listFiles(target)
  cleanTargets({ ...options, capBytes: 1 })
  assert.deepEqual(listFiles(target), before)
  assert.match(messages.join('\n'), /skipped .*target.*build may be running/)
})

test('a folder with a locked binary is skipped with a message', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  write(path.join(debug.dir, 'omniterm.exe'))
  const before = listFiles(target)
  const fsApi = {
    ...fs,
    openSync: (file, flags) => {
      if (file.endsWith('omniterm.exe')) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      return fs.openSync(file, flags)
    },
  }
  cleanTargets({ ...options, capBytes: 1, fsApi })
  assert.deepEqual(listFiles(target), before)
  assert.match(messages.join('\n'), /skipped .*in use/)
})

test('a locked file during removal warns and keeps the profile consistent', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  const fsApi = {
    ...fs,
    renameSync: (from, to) => {
      if (from.endsWith('.fingerprint')) throw Object.assign(new Error('locked'), { code: 'EPERM' })
      return fs.renameSync(from, to)
    },
  }
  assert.doesNotThrow(() => cleanTargets({ ...options, capBytes: 1, fsApi }))
  // .fingerprint goes first, so deps and build are never removed from under it.
  assert.ok(fs.existsSync(debug.deps))
  assert.ok(fs.existsSync(debug.build))
  assert.match(messages.join('\n'), /in use/)
})

test('an unreadable folder warns and never fails the build', (t) => {
  const { target, options, messages } = sandbox(t)
  profile(target, 'debug')
  const fsApi = {
    ...fs,
    readdirSync: () => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' })
    },
  }
  assert.doesNotThrow(() => cleanTargets({ ...options, capBytes: 1, fsApi }))
  assert.match(messages.join('\n'), /denied/)
})

test('missing folders are ignored', (t) => {
  const { options, messages } = sandbox(t)
  cleanTargets({ ...options, root: path.join(options.root, 'absent'), capBytes: 1 })
  assert.deepEqual(messages, [])
})

test('links and junctions are never followed out of the folder', (t) => {
  const { base, target, options } = sandbox(t)
  const outside = path.join(base, 'outside')
  const precious = write(path.join(outside, 'deps', 'precious.txt'))
  write(path.join(outside, '.fingerprint', 'keep'))
  const debug = profile(target, 'debug')
  fs.symlinkSync(outside, path.join(target, 'linked-profile'), 'junction')
  fs.symlinkSync(outside, path.join(debug.dir, 'deps', 'linked'), 'junction')
  cleanTargets({ ...options, capBytes: 1 })
  assert.ok(!fs.existsSync(debug.deps))
  assert.ok(fs.existsSync(precious))
  assert.ok(fs.existsSync(path.join(outside, '.fingerprint', 'keep')))
})

test('--dry-run prints what would go and removes nothing', (t) => {
  const { target, options, messages } = sandbox(t)
  profile(target, 'debug')
  const before = listFiles(target)
  cleanTargets({ ...options, capBytes: 1, dryRun: true })
  assert.deepEqual(listFiles(target), before)
  const output = messages.join('\n')
  for (const name of ['incremental', '.fingerprint', 'build', 'deps']) {
    assert.ok(output.includes(`would remove ${path.join(target, 'debug', name)}`), name)
  }
})
