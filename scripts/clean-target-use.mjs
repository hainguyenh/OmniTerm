/**
 * Is anything using a Cargo target folder right now? Cargo holds a lock in the profile directory
 * while it builds; test binaries and programs run after that lock is released.
 *
 * - Windows: a held lock makes reading the file fail with EBUSY (cargo 1.96 holds
 *   .cargo-build-lock and .cargo-artifact-lock, older releases .cargo-lock). A running binary
 *   cannot be opened for writing (EBUSY).
 * - Linux: locks are advisory, so they are looked up by inode in /proc/locks. A running binary
 *   cannot be opened for writing (ETXTBSY).
 * - macOS and others: lsof lists open and running files in the profiles. Without a timely answer
 *   from it, or without /proc/locks on Linux, the folder counts as in use and is left alone.
 */
import path from 'node:path'

export const isCargoLock = (name) => /^\.cargo(-artifact|-build)?-lock$/.test(name)

/** Executables and libraries: .exe/.dll on Windows, no extension for Unix programs. */
export const isRunnable = (name) => /\.(exe|dll)$/i.test(name) || path.extname(name) === ''

const LOCKED = 'Cargo holds its lock, a build is running'
const RUNNING = 'a built binary is in use'
const LSOF_LIMIT_MS = 30_000

function isReadBlocked(file, fsApi) {
  let handle
  try {
    handle = fsApi.openSync(file, 'r')
    fsApi.readSync(handle, Buffer.alloc(1), 0, 1, 0)
    return false
  } catch (error) {
    if (error.code === 'EBUSY') return true
    if (error.code === 'ENOENT') return false
    throw error
  } finally {
    if (handle !== undefined) fsApi.closeSync(handle)
  }
}

function isListedInProcLocks(lockFiles, fsApi) {
  const table = fsApi.readFileSync('/proc/locks', 'utf8')
  const held = new Set([...table.matchAll(/[0-9a-f]+:[0-9a-f]+:(\d+)/gi)].map((match) => match[1]))
  return lockFiles.some((file) => held.has(String(fsApi.statSync(file, { bigint: true }).ino)))
}

/** Opening for writing changes nothing and fails while the file is being executed. */
function isExecuting(file, fsApi) {
  try {
    fsApi.closeSync(fsApi.openSync(file, 'r+'))
    return false
  } catch (error) {
    return error.code === 'EBUSY' || error.code === 'ETXTBSY'
  }
}

/** Asked about the profiles only: that is all that gets removed, and it leaves target/ci-* out. */
function askLsof(profiles, runner) {
  // Without a +D lsof would list every open file on the machine.
  if (profiles.length === 0) return null
  const args = ['-w', '-t', ...profiles.flatMap(({ dir }) => ['+D', dir])]
  const limit = { timeout: LSOF_LIMIT_MS, killSignal: 'SIGKILL' }
  const result = runner('lsof', args, { encoding: 'utf8', ...limit })
  const answered =
    !result.error && (result.status === 0 || (result.status === 1 && !result.stderr?.trim()))
  if (!answered) return 'cannot tell whether it is in use (lsof gave no answer)'
  return result.stdout?.trim() ? 'a file in it is in use' : null
}

/** Why the folder must not be touched now, or null when nothing is using it. */
export function findUse({ profiles, lockFiles, runnables }, { fsApi, platform, runner }) {
  if (platform !== 'win32' && platform !== 'linux') return askLsof(profiles, runner)
  if (platform === 'win32') {
    if (lockFiles.some((file) => isReadBlocked(file, fsApi))) return LOCKED
  } else {
    try {
      if (isListedInProcLocks(lockFiles, fsApi)) return LOCKED
    } catch (error) {
      return `cannot tell whether it is in use (${error.message})`
    }
  }
  return runnables.some((file) => isExecuting(file, fsApi)) ? RUNNING : null
}
