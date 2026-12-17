/**
 * The Commit tab's project choice in a workspace of several repositories: one radio per
 * project, including clean ones. A commit covers exactly one project; the tree shows only its changes.
 */
import { useMemo, type ReactNode } from "react";
import type { FileStatus } from "@/bindings";
import { tx } from "@/platform/i18n";
import { commitTarget, groupOf } from "./changes";
import { setProjectsCollapsed, useCommit } from "./commitStore";
import { rootOf } from "./model";
import { ProjectRadioList } from "./ProjectRadioList";
import { useVcs } from "./store";
import styles from "./CommitView.module.css";

/** The project the Commit tab works on (`null` with a single repository). */
export function useCommitTarget(): string | null {
  const status = useVcs((s) => s.status);
  const roots = useVcs((s) => s.roots);
  const chosen = useCommit((s) => s.commitRepo);
  return useMemo(() => commitTarget(status, roots, chosen), [status, roots, chosen]);
}

/** Every workspace repository in root order, with its count of visible changes. */
export function projectChoices(
  status: readonly FileStatus[],
  roots: readonly string[],
): { repo: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const f of status) {
    if (!groupOf(f)) continue;
    const repo = rootOf(f.path, roots);
    if (repo) counts.set(repo, (counts.get(repo) ?? 0) + 1);
  }
  return roots.map((repo) => ({ repo, count: counts.get(repo) ?? 0 }));
}

/** Persisted sizes of the project list and the Changes tree below it (one per tool window, not per project). */
export const PROJECTS_SPLIT_KEY = "omniterm.commit.projectsSplit";

/**
 * The project choice under a collapsible header (the Changes tree keeps its room with many
 * projects; the collapsed state is remembered). Each project shows its branch below its
 * name, with a worktree marker when it is a linked worktree rather than the main one.
 *
 * `children` is the Changes tree. With `resizable` the list and the tree share a draggable,
 * persisted splitter; without projects to choose among, only the tree is shown.
 */
export function CommitProjectPicker({
  enabled = true,
  resizable,
  children,
}: {
  /** `false`: no project choice at all (the Git window's Local Changes), only the tree. */
  enabled?: boolean;
  resizable?: boolean;
  children?: ReactNode;
}) {
  const status = useVcs((s) => s.status);
  const roots = useVcs((s) => s.roots);
  const collapsed = useCommit((s) => s.projectsCollapsed);
  const target = useCommitTarget();
  const choices = useMemo(() => projectChoices(status, roots), [status, roots]);
  const counts = useMemo(() => new Map(choices.map(({ repo, count }) => [repo, count])), [choices]);
  if (!enabled || choices.length < 2) return <>{children}</>;
  return (
    <ProjectRadioList
      repos={roots}
      isDisabled={(repo) => counts.get(repo) === 0}
      target={target}
      onChoose={(repo) => useCommit.setState({ commitRepo: repo })}
      collapsed={collapsed}
      onCollapsedChange={setProjectsCollapsed}
      name="commit-project"
      label={tx("Project to commit")}
      detail={(repo) => <span className={styles.count}>{counts.get(repo) ?? 0}</span>}
      branchTestId="commit-project-branch"
      splitKey={resizable ? PROJECTS_SPLIT_KEY : undefined}
    >
      {children}
    </ProjectRadioList>
  );
}
