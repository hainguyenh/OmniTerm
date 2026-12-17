// Standalone: the release workflow extracts this file from a pinned master commit, not an input ref.
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const WORKFLOW = '.github/workflows/test-gate.yml'
// GitHub run payloads may include a ref suffix; never match by display name or by prefix alone.
const RUN_PATHS = new Set([WORKFLOW, WORKFLOW + '@master', WORKFLOW + '@refs/heads/master'])
const REQUIRED_JOBS = [
  'JS — Lint, Types & Security',
  'JS — Tests & Coverage',
  'Rust — Clippy & Tests',
  'Rust — Coverage (llvm-cov)',
  'Coverage — full source 85%',
]
const PENDING = new Set(['requested', 'waiting', 'pending', 'queued', 'in_progress'])

function assertGate(ok, message) {
  if (!ok) throw new Error(message)
}

function latestRun(page, workflowId, { repoId, sha }) {
  const runs = page.workflow_runs
  assertGate(Array.isArray(runs) && page.total_count === runs.length, 'Incomplete Test Gate run list')
  for (const run of runs) {
    assertGate(
      run.repository?.id === repoId && run.head_repository?.id === repoId &&
      run.event === 'push' && run.head_branch === 'master' && run.head_sha === sha &&
      run.workflow_id === workflowId && RUN_PATHS.has(run.path) &&
      Number.isSafeInteger(run.id) && Number.isSafeInteger(run.run_number) &&
      Number.isSafeInteger(run.run_attempt),
      'Unexpected Test Gate run identity',
    )
  }
  // Do not filter to green/completed: an older success must not conceal a newer pending or failed run.
  return runs.sort((a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt)[0]
}

// Legacy runs were recorded against a SHA but could actually check out a moving github.ref.
// Require the explicit HEAD comparison in every job, not just the run's event metadata.
function verifiedCheckout(job) {
  return job.steps?.some(step => step.name === 'Verify immutable Test Gate checkout' &&
    step.status === 'completed' && step.conclusion === 'success')
}

async function verifyJobs(read, run) {
  // Do not assemble green jobs across attempts. Rerun all jobs if the latest set is incomplete.
  const { jobs, total_count: total } = await read(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`)
  assertGate(
    Array.isArray(jobs) && total === jobs.length &&
    jobs.every(job => job.run_id === run.id && job.head_sha === run.head_sha &&
      job.status === 'completed' && job.conclusion === 'success' && verifiedCheckout(job)) &&
    REQUIRED_JOBS.every(name => jobs.filter(job => job.name === name).length === 1),
    'Test Gate jobs missing, failed, skipped or lacking immutable checkout verification',
  )
}

export async function waitForGate({ read, repoId, sha, checkOnly = false, now = Date.now, sleep = delay }) {
  assertGate(Number.isSafeInteger(repoId) && repoId > 0 && /^[0-9a-f]{40}$/.test(sha), 'Bad release identity')
  const started = now()
  const workflow = await read('actions/workflows/test-gate.yml')
  assertGate(workflow.path === WORKFLOW && workflow.state === 'active' && Number.isSafeInteger(workflow.id),
    'Expected an active Test Gate workflow')
  const query = `actions/workflows/${workflow.id}/runs?event=push&branch=master&head_sha=${sha}&per_page=100`
  const latest = async () => latestRun(await read(query), workflow.id, { repoId, sha })
  while (true) {
    const run = await latest()
    if (run?.status === 'completed') {
      assertGate(run.conclusion === 'success', `Test Gate run ${run.id} ended: ${run.conclusion}`)
      await verifyJobs(read, run)
      // A rerun could have started between listing the runs and inspecting the jobs.
      const current = await latest()
      assertGate(current?.id === run.id && current.run_attempt === run.run_attempt &&
        current.status === 'completed' && current.conclusion === 'success', 'Test Gate changed during verification')
      return run
    }

    assertGate(!run || PENDING.has(run.status), 'Unexpected Test Gate state')
    const limit = (run ? 90 : 5) * 60_000
    const reason = run ? `Test Gate run ${run.id} is ${run.status}` : `No master push Test Gate for ${sha}`
    assertGate(!checkOnly && now() - started < limit, reason)
    process.stdout.write(`${reason}; checking again in 30 seconds.\n`)
    await sleep(30_000)
  }
}

async function main() {
  const {
    GITHUB_API_URL: api, GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_ID: id,
    GH_TOKEN: token, RELEASE_SHA: sha,
  } = process.env
  assertGate(api && repo && token, 'Missing GitHub API configuration')
  const read = async path => {
    const response = await fetch(`${api}/repos/${repo}/${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    assertGate(response.ok, `Cannot verify Test Gate: HTTP ${response.status}`)
    return response.json()
  }
  const run = await waitForGate({ read, repoId: Number(id), sha, checkOnly: process.argv[2] === '--check-now' })
  process.stdout.write(`Test Gate ${run.id} (attempt ${run.run_attempt}) passed for ${sha}.\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
