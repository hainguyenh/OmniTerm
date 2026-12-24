import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { waitForGate } from '../release-gate.mjs'

const release = readFileSync(new URL('../../.github/workflows/build-release.yml', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')
const gate = readFileSync(new URL('../../.github/workflows/test-gate.yml', import.meta.url), 'utf8')
const names = [...gate.matchAll(/^    name: (.+)$/gm)].map(match => match[1])
const sha = 'a'.repeat(40)
const repoId = 42
const workflow = { path: '.github/workflows/test-gate.yml', id: 8, state: 'active' }
const run = {
  id: 33, run_number: 3, run_attempt: 1, workflow_id: workflow.id, path: workflow.path,
  event: 'push', head_branch: 'master', head_sha: sha, repository: { id: repoId },
  head_repository: { id: repoId }, status: 'completed', conclusion: 'success',
}
const jobs = names.map(name => ({
  name, run_id: run.id, head_sha: sha, status: 'completed', conclusion: 'success',
  steps: [{ name: 'Verify immutable Test Gate checkout', status: 'completed', conclusion: 'success' }],
}))

async function verify(pages, options = {}) {
  const read = async path => {
    if (path === 'actions/workflows/test-gate.yml') return options.workflow ?? workflow
    if (path === 'actions/runs/33/jobs?filter=latest&per_page=100') {
      const list = options.jobs ?? jobs
      return { jobs: list, total_count: list.length }
    }
    assert.equal(path, 'actions/workflows/8/runs?event=push&branch=master&head_sha=' + sha + '&per_page=100')
    const list = pages.length > 1 ? pages.shift() : pages[0]
    return { workflow_runs: list, total_count: options.count ?? list.length }
  }
  let elapsed = 0
  return waitForGate({
    sha, repoId, read, checkOnly: options.checkOnly, now: () => elapsed,
    sleep: async ms => {
      assert.equal(ms, 30_000)
      elapsed += options.advance ?? ms
      assert.ok(elapsed <= 90 * 60_000, 'unbounded poll')
    },
  })
}

test('waits for indexing, queued and running jobs before accepting a matching successful rerun', async () => {
  assert.equal(names.length, 5)
  const newer = { ...run, run_attempt: 2 }
  const pending = status => ({ ...newer, status, conclusion: null })
  const result = await verify([[], [pending('queued'), run], [pending('in_progress')], [newer]])
  assert.equal(result, newer)
  for (const suffix of ['@master', '@refs/heads/master']) {
    const qualified = { ...run, path: workflow.path + suffix }
    assert.equal(await verify([[qualified]]), qualified)
  }
})

test('no PR, manual, foreign, similarly named, disabled or wrong-SHA gate is acceptable', async () => {
  for (const invalid of [
    { event: 'pull_request' }, { event: 'workflow_dispatch' }, { head_sha: 'b'.repeat(40) },
    { head_branch: 'other' }, { head_repository: { id: 1 } }, { repository: { id: 2 } },
    { path: '.github/workflows/shadow.yml' }, { workflow_id: 10 }, { path: workflow.path + '@feature' },
  ]) {
    await assert.rejects(verify([[{ ...run, ...invalid }]]), /identity/)
  }
  await assert.rejects(verify([[run]], { workflow: { ...workflow, state: 'disabled_manually' } }), /active/)
  await assert.rejects(verify([[run]], { count: 101 }), /Incomplete/)
})

test('terminal failure, cancellation or a newer failed run beats an old success', async () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped', 'neutral', null]) {
    await assert.rejects(verify([[run, { ...run, id: 34, run_number: 4, conclusion }]]), /ended/)
  }
  await assert.rejects(verify([[{ ...run, status: 'unknown' }]]), /Unexpected/)
})

test('missing or running gates time out and publish never waits through a changed result', async () => {
  const queued = { ...run, status: 'queued', conclusion: null }
  await assert.rejects(verify([[]], { advance: 300_000 }), /No master push/)
  await assert.rejects(verify([[queued]], { advance: 5_400_000 }), /queued/)
  await assert.rejects(verify([[queued]], { checkOnly: true }), /queued/)
  await assert.rejects(verify([[run], [{ ...run, run_attempt: 2 }]]), /changed/)
  await assert.rejects(waitForGate({ sha, repoId, read: async () => { throw new Error('API down') } }), /API down/)
})

test('green workflow cannot conceal missing, skipped, duplicated or mismatched jobs', async () => {
  for (const list of [
    jobs.slice(1), [...jobs, jobs[0]], [{ ...jobs[0], conclusion: 'skipped' }, ...jobs.slice(1)],
    [{ ...jobs[0], head_sha: 'b'.repeat(40) }, ...jobs.slice(1)],
  ]) {
    await assert.rejects(verify([[run]], { jobs: list }), /jobs/)
  }
})

test('legacy job metadata cannot attest to a moving checkout', async () => {
  for (const steps of [undefined, [], [{ ...jobs[0].steps[0], conclusion: 'skipped' }]]) {
    await assert.rejects(verify([[run]], { jobs: [{ ...jobs[0], steps }, ...jobs.slice(1)] }), /immutable/)
  }
  for (const job of gate.split(/^    name: /m).slice(1)) {
    assert.match(job, /- name: Verify immutable Test Gate checkout\s+env:\s+EXPECTED_SHA: \${{ inputs.git_ref \|\| github.sha }}/)
    assert.ok(job.includes('run: test "$(git rev-parse HEAD)" = "$EXPECTED_SHA"'))
  }
})

test('the default-branch push and all release jobs test and build one immutable commit', () => {
  assert.match(gate, /push:\s+branches: \[master\]/)
  assert.equal(gate.match(/ref: \${{ inputs.git_ref \|\| github.sha }}/g)?.length, 5)
  assert.match(release, /on:\n  push:\n    tags:\n      - 'v\*\.\*\.\*'\n  workflow_dispatch:/)
  assert.doesNotMatch(release, /workflow_run:|ref: .*github\.ref }}/)
  assert.equal(release.match(/inputs\.git_ref/g)?.length, 1)
  assert.match(release, /git merge-base --is-ancestor "\$sha" "\$policy"/)
  assert.match(release, /git show "\$policy:scripts\/release-gate.mjs"/)
  assert.equal(release.match(/ref: \${{ needs.resolve-release-version.outputs.sha }}/g)?.length, 3)
  assert.match(release, /needs\.resolve-release-version\.result == 'success'\s+&& \(\(inputs.force_quality_gate/)
  assert.match(release, /!inputs.force_quality_gate && needs.quality-gate.result == 'skipped'/)
  const publish = release.slice(release.indexOf('  create-release-page:'))
  assert.match(publish, /needs\.resolve-release-version\.outputs\.skip == 'false'/)
  assert.equal(release.match(/contents: write/g)?.length, 1)
  assert.match(publish, /contents: write/)
  assert.match(publish, /--check-now[\s\S]+git push origin "\$TAG"[\s\S]+FETCH_HEAD\^{commit}[\s\S]+Publish GitHub release/)
  assert.match(publish, /target_commitish: \${{ needs.resolve-release-version.outputs.sha }}/)
})

test('matrix retains all native release formats and checks while avoiding full clones and recompression', () => {
  const matrix = release.split('  build-desktop-packages:')[1].split('  create-release-page:')[0]
  assert.doesNotMatch(matrix, /fetch-depth: 0/)
  assert.match(matrix, /prefix-key: omniterm-release-v1-\${{ matrix.platform.target }}/)
  assert.match(matrix, /apt-release-\${{ matrix.platform.target }}-\${{ steps.image.outputs.key }}/)
  assert.match(matrix, /pnpm install --frozen-lockfile/)
  assert.match(matrix, /sync-tauri-version.mjs validate/)
  assert.equal(matrix.match(/compression-level: [01]/g)?.length, 5)
  assert.equal(matrix.match(/if-no-files-found: error/g)?.length, 5)
  for (const file of ['.exe', '.exe.sha256', '.zip', '.zip.sha256', '.deb', '.AppImage', '.dmg', '.oiplugin']) {
    assert.ok(matrix.includes('*' + file))
    assert.ok(release.includes('release-artifacts/**/*' + file))
  }
  for (const [, action] of release.matchAll(/uses: ([^.\s]\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/)
})
