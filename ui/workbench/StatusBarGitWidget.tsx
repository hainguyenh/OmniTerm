import { showBranchesPopupFromStatus } from '../ide/features/vcs/BranchWidget'
import { focusRepo } from '../ide/features/vcs/store'
import { BarButton, Icon } from '../ide/ui'

import { useFooterGit } from './useFooterGit'

/**
 * Status bar Git widget (bottom right): the branch of the repository the active file, chat,
 * terminal or AI agent belongs to (see `useFooterGit`). A repository of the project opens the Branches popup
 * above it; one outside the project is shown for reference only.
 */
export function StatusBarGitWidget() {
  const git = useFooterGit()
  if (!git) return null
  const name = git.head ?? git.headCommit?.slice(0, 8) ?? 'No commits'
  const checkoutKind = git.linkedWorktree ? 'worktree' : git.head ? 'local' : 'detached'
  const checkoutDesc = git.linkedWorktree
    ? 'Checkout: Linked worktree'
    : git.head
      ? 'Checkout: Local branch'
      : 'Checkout: Detached HEAD'
  const sync = [git.behind > 0 ? `↓${git.behind}` : '', git.ahead > 0 ? `↑${git.ahead}` : ''].filter(Boolean).join(' ')
  const tooltip = [
    `Repository: ${git.repo}`,
    checkoutDesc,
    `Git branch: ${name}`,
    git.inProject ? '' : 'Outside the project',
  ].filter(Boolean).join('\n')
  return (
    <BarButton
      tooltip={tooltip}
      onClick={git.inProject ? () => void focusRepo(git.root).then(showBranchesPopupFromStatus) : undefined}
      data-status-branches-widget=""
      data-testid="status-bar-git-widget"
    >
      <Icon name={git.linkedWorktree ? 'worktree' : git.head ? 'branch' : 'commit'} size={14} />
      <span data-testid="status-bar-git-kind" className="rounded bg-[var(--bg-hover)] px-1 text-[10px] text-[var(--fg-muted)]">
        {checkoutKind}
      </span>
      <span>{name}</span>
      {sync && <span aria-hidden="true">{sync}</span>}
    </BarButton>
  )
}
