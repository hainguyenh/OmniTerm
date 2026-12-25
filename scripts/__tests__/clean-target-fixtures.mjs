import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HOUR = 60 * 60 * 1000
export const BLOCK = 10_000

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniterm-clean-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Write `size` bytes and backdate the file, so it does not look like a running build. */
export function write(file, { size = BLOCK, ageHours = 24 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x'.repeat(size))
  const then = new Date(Date.now() - ageHours * HOUR)
  fs.utimesSync(file, then, then)
  return file
}

/** One Cargo profile directory with a file in each intermediate folder. */
export function profile(target, name, { ageHours = 24 } = {}) {
  const dir = path.join(target, name)
  write(path.join(dir, '.cargo-build-lock'), { size: 0, ageHours })
  return {
    dir,
    fingerprint: write(path.join(dir, '.fingerprint', 'a-1', 'lib-a'), { size: 100, ageHours }),
    build: write(path.join(dir, 'build', 'a-1', 'out.rs'), { ageHours }),
    deps: write(path.join(dir, 'deps', 'liba-1.rlib'), { ageHours }),
    incremental: write(path.join(dir, 'incremental', 'a-1', 's', 'dep.bin'), { ageHours }),
  }
}

export function listFiles(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort()
}

/** A repository with its own target/ and a private temp root, plus captured messages. */
export function sandbox(t) {
  const base = tempDir(t)
  const root = path.join(base, 'repo')
  const tempRoot = path.join(base, 'tmp')
  const target = path.join(root, 'target')
  fs.mkdirSync(target, { recursive: true })
  fs.mkdirSync(tempRoot)
  const messages = []
  const calls = []
  const options = {
    root,
    tempRoot,
    env: {},
    // One platform everywhere; the Linux and macOS probes have their own tests.
    platform: 'win32',
    log: (line) => messages.push(line),
    warn: (line) => messages.push(line),
    // No cargo-sweep unless a test says otherwise.
    runner: (command, args, spawnOptions) => {
      calls.push({ command, args, options: spawnOptions })
      return { status: 101 }
    },
  }
  return { base, root, tempRoot, target, messages, calls, options }
}
