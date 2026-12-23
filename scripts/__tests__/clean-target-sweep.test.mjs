import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { cleanTargets, main } from '../clean-target.mjs'
import { profile, sandbox, write } from './clean-target-fixtures.mjs'

const sweepRunner = (calls, sweep = () => ({ status: 0 })) => (command, args, spawnOptions) => {
  calls.push({ command, args, options: spawnOptions })
  return args.includes('--help') ? { status: 0 } : sweep(args, spawnOptions)
}

test('cargo sweep is used when installed, aimed at the folder being cleaned', (t) => {
  const { root, target, options, calls } = sandbox(t)
  const debug = profile(target, 'debug')
  const runner = sweepRunner(calls, () => {
    fs.rmSync(path.join(debug.dir, 'deps'), { recursive: true })
    return { status: 0 }
  })
  cleanTargets({ ...options, capBytes: 3 * 1024 * 1024, runner })
  assert.equal(calls.length, 0, 'under the cap, cargo is not even probed')

  write(path.join(debug.dir, 'deps', 'libbig.rlib'), { size: 4 * 1024 * 1024 })
  cleanTargets({ ...options, capBytes: 3 * 1024 * 1024, runner })
  assert.deepEqual(calls.map((call) => call.args), [
    ['sweep', '--help'],
    ['sweep', '--maxsize', '3MiB', root],
  ])
  assert.equal(calls[1].options.env.CARGO_TARGET_DIR, target)
  assert.ok(fs.existsSync(debug.build), 'nothing else goes once sweep got under the cap')
})

test('the built-in removal follows a sweep that succeeds but leaves the folder over the cap', (t) => {
  const { target, options, calls } = sandbox(t)
  const debug = profile(target, 'debug')
  const orphan = write(path.join(debug.dir, 'deps', 'libold.rlib'))
  const runner = sweepRunner(calls, () => {
    fs.rmSync(orphan)
    return { status: 0 }
  })
  cleanTargets({ ...options, capBytes: 1, runner })
  assert.equal(calls.length, 2)
  assert.ok(!fs.existsSync(debug.deps))
  assert.ok(!fs.existsSync(debug.build))
})

test('the built-in removal replaces a cargo sweep that fails', (t) => {
  const { target, options, calls, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 1, runner: sweepRunner(calls, () => ({ status: 1 })) })
  assert.ok(!fs.existsSync(debug.deps))
  assert.match(messages.join('\n'), /cargo sweep failed/)
})

test('cargo sweep only gets --dry-run during a dry run', (t) => {
  const { target, options, calls } = sandbox(t)
  const debug = profile(target, 'debug')
  cleanTargets({ ...options, capBytes: 1, dryRun: true, runner: sweepRunner(calls) })
  assert.ok(calls[1].args.includes('--dry-run'))
  assert.ok(fs.existsSync(debug.deps))
})

test('cargo sweep is not used where it could reach target/ci-* or follow a link', (t) => {
  const withCi = sandbox(t)
  profile(withCi.target, 'debug')
  profile(path.join(withCi.target, 'ci-clippy'), 'debug')
  cleanTargets({ ...withCi.options, capBytes: 1, runner: sweepRunner(withCi.calls) })
  assert.equal(withCi.calls.length, 0)

  const withLink = sandbox(t)
  const debug = profile(withLink.target, 'debug')
  const outside = path.join(withLink.base, 'outside')
  write(path.join(outside, 'keep'))
  fs.symlinkSync(outside, path.join(debug.dir, 'linked'), 'junction')
  cleanTargets({ ...withLink.options, capBytes: 1, runner: sweepRunner(withLink.calls) })
  assert.equal(withLink.calls.length, 0)
})

test('main honours --dry-run and does nothing on an unknown argument', (t) => {
  const { target, options, messages } = sandbox(t)
  const debug = profile(target, 'debug')
  main(['--dryrun'], { ...options, capBytes: 1 })
  assert.ok(fs.existsSync(debug.deps))
  assert.match(messages.join('\n'), /unknown argument/i)
  main(['--', '--dry-run'], { ...options, capBytes: 1 })
  assert.ok(fs.existsSync(debug.deps))
  main([], { ...options, capBytes: 1 })
  assert.ok(!fs.existsSync(debug.deps))
})

test('every build entry point cleans the target folders first', () => {
  const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
  const { scripts } = JSON.parse(read('package.json'))
  assert.equal(scripts['clean:target'], 'node scripts/clean-target.mjs')
  for (const name of ['tauri:dev:basic', 'tauri:build', 'build:tauri:nsis']) {
    assert.ok(scripts[name].startsWith('pnpm clean:target && '), name)
  }
  const prePush = read('scripts/pre-push-check.mjs')
  const main = prePush.slice(prePush.indexOf('function main()'))
  assert.ok(main.indexOf('cleanTargets()') > 0 && main.indexOf('cleanTargets()') < main.indexOf('runChecks('))
  const coverage = read('scripts/run-rust-coverage.mjs')
  assert.ok(coverage.indexOf('cleanTargets(') > 0)
  assert.ok(coverage.indexOf('cleanTargets(') < coverage.indexOf("run(['llvm-cov'"))
})
