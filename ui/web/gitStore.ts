/** What the Git screen shows and does. Kept outside it: a message survives a look at a diff. */
import { create } from 'zustand'

import { effectiveKind } from '../ide/features/vcs/model'
import { renamedFromPath } from '../ide/features/vcs/changes'
import { commitFileDiffData, diffInput, type DiffData } from '../ide/features/vcs/diffInput'
import {
  call, commands, type ChangedFile, type Commit_Serialize, type FileStatus, type VcsRoot,
} from '../ide/platform/ipc'
import { useProject } from '../ide/platform/project'
import { editorService, maybeEditorService } from '../ide/workbench/contributions'
import { errorText } from './webTerminals'

export type Commit = Commit_Serialize
export const HISTORY_LIMIT = 50

interface WebGitState {
  roots: VcsRoot[]
  /** The repository chosen; the project's own one while it is null or gone. */
  chosen: string | null
  status: FileStatus[]
  commits: Commit[]
  /** Files ticked or cleared by hand; the others follow `ticked`. */
  picks: ReadonlyMap<string, boolean>
  message: string
  loaded: boolean
  committing: boolean
  problem: string | null
}

const INITIAL: WebGitState = {
  roots: [], chosen: null, status: [], commits: [], picks: new Map(), message: '',
  loaded: false, committing: false, problem: null,
}

export const useWebGit = create<WebGitState>(() => ({ ...INITIAL }))

export const resetWebGit = () => useWebGit.setState({ ...INITIAL })

// Another project: nothing typed or ticked for the old one may be committed to it.
useProject.subscribe((now, before) => {
  if (now.project?.root !== before.project?.root) resetWebGit()
})

const inside = (path: string, root: string) => path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`)

export function currentRoot({ roots, chosen }: Pick<WebGitState, 'roots' | 'chosen'>): VcsRoot | undefined {
  return roots.find((root) => root.root === chosen) ?? roots[0]
}

/** The changed files of `root`, leaving out those of a repository nested in it. */
export function changesOf(status: readonly FileStatus[], roots: readonly VcsRoot[], root: string): FileStatus[] {
  return status.filter((file) => {
    const owner = roots.map((r) => r.root).filter((r) => inside(file.path, r)).sort((a, b) => b.length - a.length)[0]
    const kind = effectiveKind(file)
    return owner === root && kind !== null && kind !== 'ignored'
  })
}

/** New files wait to be ticked, so that nothing is committed by surprise. */
export function ticked(file: FileStatus, picks: ReadonlyMap<string, boolean>): boolean {
  return picks.get(file.path) ?? effectiveKind(file) !== 'untracked'
}

let latest = 0

export async function refreshGit(): Promise<void> {
  const turn = ++latest
  try {
    const roots = await call(commands.vcsRoots())
    const root = currentRoot({ roots, chosen: useWebGit.getState().chosen })
    const [status, commits] = root
      ? await Promise.all([
          call(commands.vcsStatus()),
          // A repository without a commit has no history to read.
          root.headCommit
            ? call(commands.vcsLog(root.root, {
                branch: 'HEAD', path: null, author: null, text: null, skip: 0, limit: HISTORY_LIMIT,
              }))
            : [],
        ])
      : [[], []]
    if (turn === latest) useWebGit.setState({ roots, status, commits, loaded: true, problem: null })
  } catch (error) {
    if (turn === latest) useWebGit.setState({ loaded: true, problem: errorText(error) })
  }
}

export function chooseRepository(root: string): void {
  useWebGit.setState({ chosen: root, commits: [] })
  void refreshGit()
}

export function pick(files: readonly FileStatus[], on: boolean): void {
  const picks = new Map(useWebGit.getState().picks)
  for (const file of files) picks.set(file.path, on)
  useWebGit.setState({ picks })
}

/** Commits the ticked files as they are now; what else is staged stays staged. */
export async function commitTicked(): Promise<void> {
  const { roots, status, picks, message, committing } = useWebGit.getState()
  const root = currentRoot(useWebGit.getState())
  if (!root || committing || !message.trim()) return
  const files = changesOf(status, roots, root.root)
  const chosen = files.filter((file) => ticked(file, picks))
  if (chosen.length === 0) return
  useWebGit.setState({ committing: true, problem: null })
  try {
    await maybeEditorService()?.saveAll()
    await call(commands.vcsCommit(root.root, message, {
      amend: false, signOff: false, author: null, runHooks: true,
      stage: chosen.flatMap((file) => [file.path, renamedFromPath(file)].filter((path) => path !== null)),
      exclude: files.filter((file) => file.staged && !ticked(file, picks)).map((file) => file.path),
    }))
    useWebGit.setState({ message: '', picks: new Map() })
    await refreshGit()
  } catch (error) {
    useWebGit.setState({ problem: errorText(error) })
  }
  useWebGit.setState({ committing: false })
}

/** The last commit against the file as it is now. */
export function changeDiff(file: FileStatus): DiffData {
  const kind = effectiveKind(file)
  const fresh = kind === 'untracked' || kind === 'added'
  return {
    path: file.path,
    left: fresh
      ? { type: 'text', text: '', label: '(does not exist)' }
      : { type: 'rev', rev: 'HEAD', path: renamedFromPath(file) ?? undefined },
    right: kind === 'deleted' ? { type: 'text', text: '', label: '(deleted)' } : { type: 'worktree' },
  }
}

export const commitDiff = (root: string, commit: Commit, file: ChangedFile): DiffData =>
  commitFileDiffData({ ...commit, repo: root }, file)

/** Two columns do not fit a phone: `narrow` shows the changes in one. */
export function showDiff(data: DiffData, narrow: boolean): void {
  void editorService().openInput(diffInput(narrow ? { ...data, mode: 'unified' } : data), { focus: true })
}
