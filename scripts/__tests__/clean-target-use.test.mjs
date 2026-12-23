import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { cleanTargets } from '../clean-target.mjs'
import { listFiles, profile, sandbox, write } from './clean-target-fixtures.mjs'

const failure = (code) => Object.assign(new Error(code), { code })
const output = (messages) => messages.join('\n')

/** A profile as Cargo leaves it, lock files included. */
function lockedProfile(target, lockName) {
  const debug = profile(target, 'debug')
  write(path.join(debug.dir, lockName), { size: 0 })
  return debug
}

/** Windows refuses to read a lock file while its owner holds it; opening it still works. */
function heldLock(lockName, isHeld = () => true) {
  const handles = new Set()
  return {
    ...fs,
    openSync: (file, flags) => {
      const handle = fs.openSync(file, flags)
      if (path.basename(file) === lockName) handles.add(handle)
      return handle
    },
    closeSync: (handle) => {
      handles.delete(handle)
      fs.closeSync(handle)
    },
    readSync: (handle, ...rest) => {
      if (handles.has(handle) && isHeld()) throw failure('EBUSY')
      return fs.readSync(handle, ...rest)
    },
  }
}

/** Fails opening the named executable for writing, as a running program does. */
function running(name, code) {
  return {
    ...fs,
    openSync: (file, flags) => {
      if (flags === 'r+' && path.basename(file) === name) throw failure(code)
      return fs.openSync(file, flags)
    },
  }
}

for (const lockName of ['.cargo-build-lock', '.cargo-artifact-lock', '.cargo-lock']) {
  test(`a folder whose ${lockName} is held is left untouched`, (t) => {
    const { target, options, messages } = sandbox(t)
    lockedProfile(target, lockName)
    const before = listFiles(target)
    cleanTargets({ ...options, capBytes: 1, fsApi: heldLock(lockName) })
    assert.deepEqual(listFiles(target), before)
    assert.match(output(messages), /skipped .*Cargo holds its lock/)
  })
}

test('a build that starts during the clean-up stops it before the next removal', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = lockedProfile(target, '.cargo-build-lock')
  const fsApi = heldLock('.cargo-build-lock', () => !fs.existsSync(path.join(debug.dir, 'incremental')))
  cleanTargets({ ...options, capBytes: 1, fsApi })
  assert.ok(fs.existsSync(debug.fingerprint))
  assert.ok(fs.existsSync(debug.deps))
  assert.match(output(messages), /stopped cleaning .*Cargo holds its lock/)
})

for (const folder of ['deps', 'examples']) {
  test(`a running binary in ${folder} leaves the whole folder untouched`, (t) => {
    const { target, options, messages } = sandbox(t)
    const debug = profile(target, 'debug')
    write(path.join(debug.dir, folder, 'app-0123456789abcdef.exe'))
    const before = listFiles(target)
    const fsApi = running('app-0123456789abcdef.exe', 'EBUSY')
    cleanTargets({ ...options, capBytes: 1, fsApi })
    assert.deepEqual(listFiles(target), before)
    assert.match(output(messages), /skipped .*binary is in use/)
  })
}

/** /proc/locks as Linux prints it, holding one flock on `file`. */
function procLocks(file) {
  return {
    ...fs,
    readFileSync: (name, encoding) => {
      if (name !== '/proc/locks') return fs.readFileSync(name, encoding)
      if (!file) return ''
      const { ino } = fs.statSync(file, { bigint: true })
      return `1: FLOCK  ADVISORY  WRITE 4242 08:01:${ino} 0 EOF\n`
    },
  }
}

test('Linux: a lock listed in /proc/locks leaves the folder untouched', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = lockedProfile(target, '.cargo-build-lock')
  const before = listFiles(target)
  const fsApi = procLocks(path.join(debug.dir, '.cargo-build-lock'))
  cleanTargets({ ...options, capBytes: 1, platform: 'linux', fsApi })
  assert.deepEqual(listFiles(target), before)
  assert.match(output(messages), /skipped .*Cargo holds its lock/)
})

test('Linux: a running test binary without an extension is seen as in use', (t) => {
  const { target, options } = sandbox(t)
  const debug = profile(target, 'debug')
  write(path.join(debug.dir, 'deps', 'app-0123456789abcdef'))
  const before = listFiles(target)
  const fsApi = { ...procLocks(null), openSync: running('app-0123456789abcdef', 'ETXTBSY').openSync }
  cleanTargets({ ...options, capBytes: 1, platform: 'linux', fsApi })
  assert.deepEqual(listFiles(target), before)
})

test('Linux: without /proc/locks use cannot be told, so nothing is removed', (t) => {
  const { target, options, messages } = sandbox(t)
  lockedProfile(target, '.cargo-build-lock')
  const before = listFiles(target)
  const fsApi = {
    ...fs,
    readFileSync: () => {
      throw failure('ENOENT')
    },
  }
  cleanTargets({ ...options, capBytes: 1, platform: 'linux', fsApi })
  assert.deepEqual(listFiles(target), before)
  assert.match(output(messages), /skipped .*cannot tell/)
})

const lsof = (result) => (command) => (command === 'lsof' ? result : { status: 101 })

test('macOS: lsof decides, and no answer means nothing is removed', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  const before = listFiles(target)
  const clean = (result) =>
    cleanTargets({ ...options, capBytes: 1, platform: 'darwin', runner: lsof(result) })
  clean({ status: 0, stdout: '4242\n', stderr: '' })
  clean({ error: failure('ENOENT') })
  clean({ status: 1, stdout: '', stderr: 'lsof: status error' })
  assert.deepEqual(listFiles(target), before)
  assert.match(output(messages), /in use/)
  assert.match(output(messages), /cannot tell/)
  clean({ status: 1, stdout: '', stderr: '' })
  assert.ok(!fs.existsSync(debug.deps))
})

test('macOS: lsof is bounded in time and only asked about the profiles', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  const ci = profile(path.join(target, 'ci-test'), 'debug')
  const asked = []
  const runner = (command, args, spawnOptions) => {
    asked.push({ args, spawnOptions })
    return { error: failure('ETIMEDOUT'), status: null, stdout: '', stderr: '' }
  }
  cleanTargets({ ...options, capBytes: 1, platform: 'darwin', runner })
  assert.equal(asked.length, 1)
  assert.deepEqual(asked[0].args, ['-w', '-t', '+D', debug.dir])
  assert.ok(asked[0].spawnOptions.timeout > 0 && asked[0].spawnOptions.timeout <= 60_000)
  assert.ok(fs.existsSync(debug.deps), 'a timeout means skip')
  assert.ok(fs.existsSync(ci.deps))
  assert.match(output(messages), /cannot tell/)
})

/** The named operation fails for good on paths ending in `suffix`. */
const failingOn = (operation, suffix) => ({
  ...fs,
  [operation]: (file, ...rest) => {
    if (file.endsWith(suffix)) throw failure('EPERM')
    return fs[operation](file, ...rest)
  },
})

const leftovers = (dir) => fs.readdirSync(dir).filter((name) => name !== '.cargo-build-lock')

test('a removal that failed on deps is finished by the next run, even under the cap', (t) => {
  const { target, options } = sandbox(t)
  const debug = profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 1, fsApi: failingOn('renameSync', 'deps') })
  assert.ok(fs.existsSync(debug.deps), 'deps is kept whole')
  assert.ok(!fs.existsSync(path.join(debug.dir, '.fingerprint')), 'Cargo cannot call it fresh')
  cleanTargets({ ...options, capBytes: 1024 ** 3 })
  assert.deepEqual(leftovers(debug.dir), [])
})

test('a removal interrupted while deleting is finished by the next run', (t) => {
  const { target, options } = sandbox(t)
  const debug = profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 1, fsApi: failingOn('rmSync', 'deps.clean-target-trash') })
  assert.ok(!fs.existsSync(path.join(debug.dir, 'deps')), 'Cargo sees no partial deps')
  cleanTargets({ ...options, capBytes: 1024 ** 3 })
  assert.deepEqual(leftovers(debug.dir), [])
})

test('finishing never removes what Cargo has rebuilt since the interruption', (t) => {
  const { target, options } = sandbox(t)
  const debug = profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 1, fsApi: failingOn('rmSync', 'deps.clean-target-trash') })
  const rebuilt = profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 1024 ** 3 })
  assert.ok(fs.existsSync(rebuilt.deps))
  assert.ok(fs.existsSync(rebuilt.fingerprint))
  assert.ok(!fs.readdirSync(debug.dir).some((name) => name.endsWith('.clean-target-trash')))
})

test('a profile that lost its .fingerprint is still known by its Cargo lock file', (t) => {
  const { target, options } = sandbox(t)
  const release = path.join(target, 'release')
  write(path.join(release, '.cargo-build-lock'), { size: 0 })
  write(path.join(release, 'deps', 'liba.rlib'))
  cleanTargets({ ...options, capBytes: 1 })
  assert.ok(!fs.existsSync(path.join(release, 'deps')))
})

test('only Cargo markers make a profile, and never inside another one', (t) => {
  const { target, options } = sandbox(t)
  const debug = profile(target, 'debug')
  const lookalikes = [
    path.join(target, 'tmp', 'x'),
    path.join(target, 'debug', 'bundle', 'app'),
    path.join(target, 'debug', 'builtin-plugins', 'p'),
    path.join(target, 'debug', 'builtinThemes', 't'),
    path.join(target, 'other', 'bundle', 'app'),
    path.join(target, 'other', 'builtin-plugins', 'p'),
  ]
  // Shipped content may use Cargo's folder names, and even carry its markers.
  const kept = lookalikes.flatMap((dir) => [
    write(path.join(dir, 'deps', 'shipped.bin')),
    write(path.join(dir, 'build', 'shipped.js')),
    write(path.join(dir, 'incremental', 'shipped.dat')),
  ])
  for (const dir of lookalikes.slice(1)) {
    kept.push(write(path.join(dir, '.fingerprint', 'shipped')))
    kept.push(write(path.join(dir, '.cargo-lock'), { size: 0 }))
  }
  cleanTargets({ ...options, capBytes: 1 })
  assert.ok(!fs.existsSync(debug.deps), 'the real profile is cleaned')
  for (const file of kept) assert.ok(fs.existsSync(file), path.relative(target, file))
})

test('a brief Windows lock is retried, a bounded number of times', (t) => {
  const { target, options } = sandbox(t)
  const debug = profile(target, 'debug')
  let renames = 0
  const removals = []
  const fsApi = {
    ...fs,
    renameSync: (from, to) => {
      renames += 1
      if (renames === 1) throw failure('EPERM')
      return fs.renameSync(from, to)
    },
    rmSync: (dir, rmOptions) => {
      removals.push(rmOptions)
      return fs.rmSync(dir, rmOptions)
    },
  }
  cleanTargets({ ...options, capBytes: 1, fsApi })
  assert.ok(!fs.existsSync(debug.deps))
  assert.ok(removals.every(({ maxRetries }) => maxRetries > 0 && maxRetries <= 10))

  let attempts = 0
  const stuck = {
    ...fs,
    renameSync: () => {
      attempts += 1
      throw failure('EPERM')
    },
  }
  profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 1, fsApi: stuck })
  assert.ok(attempts > 1 && attempts <= 10, `${attempts} attempts`)
})

test('a folder that vanishes during the scan reads as a running build', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  write(path.join(debug.dir, 'deps', 'rmetaXyZ', 'full.rmeta'))
  const before = listFiles(target)
  const fsApi = {
    ...fs,
    readdirSync: (dir, readOptions) => {
      if (dir.endsWith('rmetaXyZ')) throw failure('ENOENT')
      return fs.readdirSync(dir, readOptions)
    },
  }
  cleanTargets({ ...options, capBytes: 1, fsApi })
  assert.deepEqual(listFiles(target), before)
  assert.match(output(messages), /skipped .*build may be running/)
})

test('a target that is itself a junction is cleaned where it points', (t) => {
  const { base, target, options } = sandbox(t)
  const elsewhere = path.join(base, 'other-drive')
  const debug = profile(elsewhere, 'debug')
  fs.rmdirSync(target)
  fs.symlinkSync(elsewhere, target, 'junction')
  cleanTargets({ ...options, capBytes: 1 })
  assert.ok(!fs.existsSync(debug.deps))
})
