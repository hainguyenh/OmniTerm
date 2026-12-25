import { repoName, useVcs } from '../ide/features/vcs/store'
import { usePanePresence } from '../utils/agentPresenceStore'

import { useActiveGitContext, useActiveSession } from './activeGitContext'
import { useShellPanels } from './shellPanelsStore'

export interface FooterGit {
  root: string
  /** The repository's folder name, for the tooltip. */
  repo: string
  head: string | null
  headCommit: string | null
  ahead: number
  behind: number
  linkedWorktree: boolean
  /** The repository belongs to the project, so the Branches popup can act on it. */
  inProject: boolean
}

/**
 * The repository the footer's Git widget shows. It follows what the user is looking at: the active
 * editor file, or the folder the active chat, terminal or AI agent works in, which may lie outside the
 * project; otherwise the default project's repository.
 */
export function useFooterGit(): FooterGit | null {
  const sessionId = useActiveSession()
  const presence = usePanePresence(sessionId)
  const sessionCwd = useShellPanels((state) => (sessionId ? state.sessions?.sessionCwds[sessionId] : undefined))
  const { projectRoot, externalRepo } = useActiveGitContext({
    sessionId,
    launchCwd: presence?.launchCwd,
    sessionCwd,
  })
  const roots = useVcs((state) => state.roots)
  const heads = useVcs((state) => state.heads)
  const selected = useVcs((state) => state.repo)
  const branch = useVcs((state) => state.branch)
  const available = useVcs((state) => state.available)

  if (externalRepo) {
    return { ...externalRepo, repo: repoName(externalRepo.root), inProject: false }
  }
  // Nothing in front of the user maps to a repository of its own: the default project's one.
  const root = projectRoot ?? (selected && roots.includes(selected) ? selected : (roots[0] ?? null))
  if (!available || !root) return null
  const head = heads[root]
  const detail = root === selected ? branch : null
  if (!head && !detail) return null
  return {
    root,
    repo: repoName(root),
    head: head?.head ?? detail?.head ?? null,
    headCommit: head?.headCommit ?? detail?.headCommit ?? null,
    ahead: detail?.ahead ?? 0,
    behind: detail?.behind ?? 0,
    linkedWorktree: Boolean(head?.linkedWorktree ?? detail?.linkedWorktree),
    inProject: true,
  }
}
