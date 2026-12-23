/**
 * A collapsible list of a workspace's projects (repositories), one radio each with its branch
 * below the name: the Commit tab chooses the project to commit with it, the Branches popup the
 * project its branch widget shows.
 */
import clsx from "clsx";
import { useId, type ReactNode } from "react";
import { tx } from "@/platform/i18n";
import { Icon, Radio, SplitGroup, SplitHandle, SplitPanel, tooltipAttrs, useSplitReset } from "@/ui";
import { repoLabel } from "./model";
import { useVcs } from "./store";
import styles from "./CommitView.module.css";

/** Default sizes (percent of the section under the header) of the list and the content below it. */
const SPLIT_DEFAULT = { projects: 35, content: 65 };
/** The list keeps two projects (name and branch each) visible; the content keeps a few tree rows. */
const PROJECTS_MIN_SIZE = "80px";
const CONTENT_MIN_SIZE = "80px";

export interface ProjectRadioListProps {
  /** The projects (repository roots) to choose among, in order. */
  repos: readonly string[];
  /** No target when all projects are clean in the Commit panel. */
  target: string | null;
  isDisabled?: (repo: string) => boolean;
  onChoose: (repo: string) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** Radio group name, unique per list. */
  name: string;
  /** Accessible name of the radio group. */
  label: string;
  /** Detail drawn next to a project's name (the Commit tab's change count). */
  detail?: (repo: string) => ReactNode;
  /** Test id of each project's branch line. */
  branchTestId?: string;
  /**
   * Content shown under the list (the Commit tab's Changes tree). With `splitKey` the list and
   * this content share a draggable splitter whose sizes persist under that key; the splitter
   * is gone while the list is collapsed.
   */
  children?: ReactNode;
  splitKey?: string;
}

export function ProjectRadioList({
  repos,
  target,
  isDisabled,
  onChoose,
  collapsed,
  onCollapsedChange,
  name,
  label,
  detail,
  branchTestId,
  children,
  splitKey,
}: ProjectRadioListProps) {
  const heads = useVcs((s) => s.heads);
  const projectRoot = useVcs((s) => s.root);
  const listId = useId();
  const resizable = !!splitKey && children !== undefined;
  const header = (
    <button
      type="button"
      className={styles.projectHeader}
      aria-expanded={!collapsed}
      aria-controls={listId}
      onClick={() => onCollapsedChange(!collapsed)}
    >
      <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={12} />
      <span className={styles.projectHeaderTitle}>{tx("Projects")}</span>
      <span className={styles.count}>{repos.length}</span>
      {collapsed && target && <span className={styles.projectHeaderTarget}>{repoLabel(target, projectRoot)}</span>}
    </button>
  );
  const list = (
    <div
      id={listId}
      className={clsx(styles.projectList, resizable && styles.projectListFill)}
      role="radiogroup"
      aria-label={label}
    >
      {repos.map((repo) => {
        const head = heads[repo];
        const branch = head?.head;
        return (
          <Radio
            key={repo}
            name={name}
            checked={repo === target}
            disabled={isDisabled?.(repo)}
            onChange={() => onChoose(repo)}
            className={styles.projectChoice}
            label={
              <span className={styles.projectChoiceLabel} {...tooltipAttrs(repo, undefined, true)}>
                <span className={styles.projectTitle}>
                  <span className={styles.projectName}>{repoLabel(repo, projectRoot)}</span>
                  {detail?.(repo)}
                </span>
                {(branch || head?.linkedWorktree) && (
                  <span className={styles.projectBranch} data-testid={branchTestId}>
                    {head?.linkedWorktree && (
                      <span className={styles.projectWorktree} {...tooltipAttrs(tx("Linked worktree"), undefined, true)}>
                        <Icon name="worktree" size={12} label={tx("Linked worktree")} />
                      </span>
                    )}
                    {branch && (
                      <>
                        <Icon name="branch" size={12} />
                        <span className={styles.projectBranchName}>{branch}</span>
                      </>
                    )}
                  </span>
                )}
              </span>
            }
          />
        );
      })}
    </div>
  );
  if (!splitKey || children === undefined)
    return (
      <>
        <div className={styles.projectPicker}>
          {header}
          {!collapsed && list}
        </div>
        {children}
      </>
    );
  return (
    <div className={styles.projectSection}>
      <div className={clsx(styles.projectPicker, !collapsed && styles.projectPickerOpen)}>{header}</div>
      {collapsed ? (
        <div className={styles.projectContent}>{children}</div>
      ) : (
        <ProjectSplit splitKey={splitKey} list={list}>
          {children}
        </ProjectSplit>
      )}
    </div>
  );
}

/** The list over the content, divided by a splitter that double-click resets to the defaults. */
function ProjectSplit({ splitKey, list, children }: { splitKey: string; list: ReactNode; children: ReactNode }) {
  const { groupRef, reset } = useSplitReset(splitKey, SPLIT_DEFAULT);
  return (
    <SplitGroup
      orientation="vertical"
      className={styles.split}
      storageKey={splitKey}
      defaultLayout={SPLIT_DEFAULT}
      groupRef={groupRef}
    >
      <SplitPanel id="projects" defaultSize={`${SPLIT_DEFAULT.projects}%`} minSize={PROJECTS_MIN_SIZE}>
        {list}
      </SplitPanel>
      <SplitHandle aria-label={tx("Resize projects list")} onDoubleClick={reset} />
      <SplitPanel id="content" defaultSize={`${SPLIT_DEFAULT.content}%`} minSize={CONTENT_MIN_SIZE}>
        {children}
      </SplitPanel>
    </SplitGroup>
  );
}
