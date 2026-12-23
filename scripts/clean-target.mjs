#!/usr/bin/env node
/**
 * clean-target.mjs — keep Cargo target folders under a size cap (default 30 GB each).
 *
 * Runs before builds, or as `pnpm clean:target [--dry-run]`. Only the intermediates of a Cargo
 * profile are ever removed (incremental, .fingerprint, build, deps). Everything a build hands over
 * stays: bundle/ (installers and .sig), the binaries and libraries at the profile root and the
 * resources staged next to them. A clean-up problem warns and never fails the build.
 *
 * A folder in use is left alone (see clean-target-use.mjs). Node cannot take Cargo's lock itself,
 * so use is checked before the first removal and again before each following one.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { INTERMEDIATE_DIRS, scanFolder, TRASH } from './clean-target-scan.mjs'
import { findUse } from './clean-target-use.mjs'
import { isMain } from './is-main.mjs'

const GIB = 1024 ** 3
const MIB = 1024 ** 2
const DEFAULT_CAP_GB = 30
const ACTIVE_WINDOW_MINUTES = 5
const IN_USE_CODES = new Set(['EACCES', 'EBUSY', 'ENOTEMPTY', 'EPERM', 'ETXTBSY'])
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ATTEMPTS = 5
const RETRY_MS = 100

const gigabytes = (bytes) => `${(bytes / GIB).toFixed(2)} GB`

export function capFromEnv(env = process.env, warn = console.warn) {
  const raw = env.OMNITERM_TARGET_CAP_GB
  if (!raw) return DEFAULT_CAP_GB * GIB
  const value = Number(raw)
  if (Number.isFinite(value) && value > 0) return value * GIB
  warn(`clean-target: ignoring OMNITERM_TARGET_CAP_GB=${raw}, using ${DEFAULT_CAP_GB} GB.`)
  return DEFAULT_CAP_GB * GIB
}

/** target/ci-* belongs to local CI runs and is never cleaned. */
function isCiFolder(root, folder) {
  const [first] = path.relative(path.join(root, 'target'), folder).split(path.sep)
  return /^ci-/i.test(first)
}

export function targetFolders({ root = REPO_ROOT, env = process.env, tempRoot = tmpdir() } = {}) {
  const own = env.CARGO_TARGET_DIR
    ? path.resolve(root, env.CARGO_TARGET_DIR)
    : path.join(root, 'target')
  const folders = new Set([
    own,
    path.join(tempRoot, 'omniterm-cargo-target'),
    path.join(tempRoot, 'omniterm-rust-coverage-target'),
  ])
  return [...folders].filter((folder) => !isCiFolder(root, folder))
}

/**
 * cargo-sweep is optional. It searches the whole target folder for profiles, so it is only used
 * where that search cannot reach target/ci-* or follow a link. It does sweep the profile root
 * too, but only removes names that end in a 16-digit hex hash. bundle/, the profile-root binaries
 * and the staged resources have no such suffix, which is why they stay.
 */
function trySweep(folder, { root, env, capBytes, dryRun, runner, warn }) {
  const probe = runner('cargo', ['sweep', '--help'], { stdio: 'ignore' })
  if (probe.error || probe.status !== 0) return false
  const maxSize = `${Math.max(1, Math.floor(capBytes / MIB))}MiB`
  const args = ['sweep', ...(dryRun ? ['--dry-run'] : []), '--maxsize', maxSize, root]
  const result = runner('cargo', args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...env, CARGO_TARGET_DIR: folder },
  })
  if (!result.error && result.status === 0) return true
  warn('clean-target: cargo sweep failed, using the built-in removal.')
  return false
}

/** Groups of folders to remove together: incremental data first, then whole profiles by age. */
function removalSteps(profiles) {
  const lastUsed = (profile) =>
    Math.max(0, ...[...profile.units.values()].map((unit) => unit.newestMs))
  const oldestFirst = [...profiles].sort((a, b) => lastUsed(a) - lastUsed(b))
  const steps = [['incremental'], INTERMEDIATE_DIRS].flatMap((names) =>
    oldestFirst.map((profile) => names.map((name) => profile.units.get(name)).filter(Boolean)),
  )
  return steps.filter((units) => units.length > 0)
}

/**
 * Counts the unit's links as gone and returns the bytes that frees: a hard link that survives
 * elsewhere keeps the data on disk.
 */
function takeFreedBytes(unit) {
  let freed = 0
  for (const inode of unit.files) {
    inode.links -= 1
    if (inode.links === 0) freed += inode.size
  }
  return freed
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** Windows refuses a rename for as long as a scanner or indexer has a file inside open. */
function renameWithRetry(fsApi, from, to) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      fsApi.renameSync(from, to)
      return
    } catch (error) {
      if (attempt === ATTEMPTS || !IN_USE_CODES.has(error.code)) throw error
      sleep(RETRY_MS)
    }
  }
}

function deleteTree(dir, fsApi) {
  const retries = { maxRetries: ATTEMPTS, retryDelay: RETRY_MS }
  fsApi.rmSync(dir, { recursive: true, force: true, ...retries })
}

/** Removes folders that go together. All are renamed, in order, before the first is deleted. */
function removeUnits(units, { dryRun, fsApi, log }) {
  if (!dryRun) {
    const trash = units.map((unit) => {
      renameWithRetry(fsApi, unit.path, unit.path + TRASH)
      return unit.path + TRASH
    })
    for (const dir of trash) deleteTree(dir, fsApi)
  }
  return units.reduce((total, unit) => {
    const freed = takeFreedBytes(unit)
    log(`clean-target: ${dryRun ? 'would remove' : 'removed'} ${unit.path} (${gigabytes(freed)})`)
    return total + freed
  }, 0)
}

/** Completes a removal an earlier run could not, whatever the size of the folder is now. */
function finishInterrupted(profiles, options) {
  const { dryRun, fsApi, log } = options
  let freed = 0
  for (const profile of profiles) {
    for (const unit of profile.trash) {
      if (!dryRun) deleteTree(unit.path, fsApi)
      freed += takeFreedBytes(unit)
      log(`clean-target: ${dryRun ? 'would remove' : 'removed'} leftover ${unit.path}`)
    }
    // .fingerprint was taken and Cargo has not rebuilt it: build and deps were to follow.
    const taken = profile.trash.some((unit) => unit.name === '.fingerprint')
    if (!taken || profile.units.has('.fingerprint')) continue
    const rest = INTERMEDIATE_DIRS.map((name) => profile.units.get(name)).filter(Boolean)
    freed += removeUnits(rest, options)
    for (const unit of rest) profile.units.delete(unit.name)
  }
  return freed
}

function cleanFolder(folder, options) {
  const { capBytes, dryRun, fsApi, now, log, warn } = options
  if (!fsApi.existsSync(folder)) return
  let scan = scanFolder(folder, fsApi)
  const interrupted = scan.profiles.some((profile) => profile.trash.length > 0)
  if (!interrupted && scan.bytes <= capBytes) {
    if (dryRun) log(`clean-target: ${folder} is ${gigabytes(scan.bytes)}, under the cap.`)
    return
  }
  if (scan.changing || now() - scan.newestMs < ACTIVE_WINDOW_MINUTES * 60_000) {
    log(
      `clean-target: skipped ${folder}: written in the last ${ACTIVE_WINDOW_MINUTES} minutes, ` +
        'a build may be running.',
    )
    return
  }
  const use = findUse(scan, options)
  if (use) {
    log(`clean-target: skipped ${folder}: ${use}.`)
    return
  }
  log(`clean-target: ${folder} is ${gigabytes(scan.bytes)}, cap ${gigabytes(capBytes)}.`)

  let remaining = scan.bytes - (interrupted ? finishInterrupted(scan.profiles, options) : 0)
  if (remaining <= capBytes) return
  if (!scan.hasCi && !scan.hasLink && trySweep(folder, options)) {
    if (dryRun) {
      log('clean-target: built-in removal follows only if cargo sweep leaves it over the cap.')
      return
    }
    scan = scanFolder(folder, fsApi)
    remaining = scan.bytes
  }

  for (const units of removalSteps(scan.profiles)) {
    if (remaining <= capBytes) return
    // A build may have started since the last look.
    const started = dryRun ? null : findUse(scan, options)
    if (started) {
      warn(`clean-target: stopped cleaning ${folder}: ${started}.`)
      return
    }
    remaining -= removeUnits(units, options)
  }
  if (remaining > capBytes) {
    warn(`clean-target: ${folder} stays at ${gigabytes(remaining)}; the rest is built output.`)
  }
}

export function cleanTargets({
  root = REPO_ROOT,
  env = process.env,
  tempRoot = tmpdir(),
  capBytes,
  dryRun = false,
  fsApi = fs,
  runner = spawnSync,
  platform = process.platform,
  now = Date.now,
  log = console.log,
  warn = console.warn,
} = {}) {
  const options = {
    root,
    env,
    capBytes: capBytes ?? capFromEnv(env, warn),
    dryRun,
    fsApi,
    runner,
    platform,
    now,
    log,
    warn,
  }
  for (const folder of targetFolders({ root, env, tempRoot })) {
    try {
      cleanFolder(folder, options)
    } catch (error) {
      const reason = IN_USE_CODES.has(error.code) ? 'a file is in use' : 'clean-up failed'
      warn(`clean-target: stopped cleaning ${folder}, ${reason}: ${error.message}`)
    }
  }
}

export function main(argv, options = {}) {
  const warn = options.warn ?? console.warn
  // pnpm forwards a literal `--` in front of script arguments.
  const args = argv.filter((arg) => arg !== '--')
  const unknown = args.find((arg) => arg !== '--dry-run')
  if (unknown) {
    warn(`clean-target: unknown argument ${unknown}, nothing removed.`)
    return
  }
  cleanTargets({ ...options, dryRun: args.includes('--dry-run') })
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2))
}
