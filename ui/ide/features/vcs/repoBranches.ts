/** Branches popup model for a project with several repositories (pure). */
import type { Branch, Worktree } from "@/bindings";
import { tx } from "@/platform/i18n";
import { fuzzyMatch } from "@/ui/match";
import { rootOf } from "./model";
import { pathKey } from "./worktrees";
import {
  actionRows,
  defaultFolderOpen,
  filterWorktreeEntries,
  isFavoriteBranch,
  partitionLocalWorktrees,
  prefixTreeRows,
  recentLocal,
  sortLocal,
  sortRemote,
  sortTags,
  type BranchTreeOptions,
  type PopupAction,
  type PrefixItem,
} from "./branches";

export interface RepoEntry {
  root: string;
  name: string;
  /** Current branch; `null` when HEAD is detached. */
  head: string | null;
  headCommit: string | null;
}

/**
 * The current repository, shown by the branch widget and the lower part of the Branches
 * popup: the one holding the active editor's file, else the selected one, else the first.
 */
export function currentRepoFor(
  activePath: string | null,
  roots: readonly string[],
  selected: string | null,
): string | null {
  const ofFile = activePath ? rootOf(activePath, roots) : null;
  return ofFile ?? (selected && roots.includes(selected) ? selected : null) ?? roots[0] ?? null;
}

/**
 * Whether the branch widget names the repository besides the branch: only with several
 * repositories that are not all on the same branch.
 */
export function widgetShowsRepo(repos: readonly Pick<RepoEntry, "head">[]): boolean {
  if (repos.length < 2) return false;
  const first = repos[0]!.head;
  return !first || repos.some((r) => r.head !== first);
}

export interface CommonBranch {
  name: string;
  remote: boolean;
  /** Checked out in every repository. */
  current: boolean;
  favorite: boolean;
  /** Tracks a remote branch in some repository. */
  upstream: boolean;
}

/** Branches present in every repository (by name), local and remote, sorted like the single-repository lists. */
export function commonBranches(
  branchesByRepo: readonly (readonly Branch[])[],
  favorites: readonly string[] | null = null,
): { local: CommonBranch[]; remote: CommonBranch[] } {
  if (!branchesByRepo.length) return { local: [], remote: [] };
  const pick = (sorted: (list: readonly Branch[]) => Branch[]): CommonBranch[] => {
    const [first, ...rest] = branchesByRepo;
    const others = rest.map((list) => new Map(list.map((b) => [`${b.remote}:${b.name}`, b])));
    return sorted(first!).flatMap((b) => {
      const all = others.map((m) => m.get(`${b.remote}:${b.name}`));
      if (all.some((x) => !x)) return [];
      return [
        {
          name: b.name,
          remote: b.remote,
          current: b.current && all.every((x) => x!.current),
          favorite: isFavoriteBranch(b, favorites),
          upstream: !!b.upstream || all.some((x) => !!x!.upstream),
        },
      ];
    });
  };
  const byRank = (a: CommonBranch, b: CommonBranch) =>
    Number(b.current) - Number(a.current) || Number(b.favorite) - Number(a.favorite);
  return {
    local: pick((l) => sortLocal(l, favorites)).sort(byRank),
    remote: pick((l) => sortRemote(l, favorites)).sort(byRank),
  };
}

export type BranchGroupKind = "recent" | "local" | "remote";

export type RepoRow =
  /** Section header; an empty label draws a separator. */
  | { type: "section"; key: string; label: string }
  /** A warning above the branches (not selectable): the repositories are on different branches. */
  | { type: "notice"; key: string; label: string; detail: string }
  | { type: "action"; key: string; action: PopupAction; matches: number[] | null }
  /** Collapsible group (common branches, or one of the current repository's lists), prefix / remote folder, or Worktrees. */
  | { type: "group"; key: string; label: string; expanded: boolean; depth: number; icon?: string; count?: number }
  | {
      type: "common";
      key: string;
      branch: CommonBranch;
      /** Shown name: the last segment inside a folder. */
      label: string;
      depth: number;
      matches: number[] | null;
    }
  /** A branch of one repository. */
  | {
      type: "branch";
      key: string;
      repo: RepoEntry;
      branch: Branch;
      group: BranchGroupKind;
      label: string;
      depth: number;
      matches: number[] | null;
      favorite: boolean;
    }
  | {
      type: "worktree";
      key: string;
      repo: RepoEntry;
      worktree: Worktree;
      name: string;
      branch: Branch | null;
      depth: number;
      matches: number[] | null;
      branchMatches: number[] | null;
    }
  | { type: "tag"; key: string; repo: RepoEntry; tag: string; depth: number; matches: number[] | null };

export interface MultiRepoInput extends Omit<BranchTreeOptions, "expanded" | "worktrees" | "repoRoot"> {
  repos: readonly RepoEntry[];
  /** Root → its branches (missing while loading). */
  branches: Readonly<Record<string, readonly Branch[]>>;
  /** Root → its linked worktrees (missing when none). */
  worktrees?: Readonly<Record<string, readonly Worktree[]>>;
  query: string;
  actions: readonly PopupAction[];
  /** Groups / folders the user expanded or collapsed (`common:local`, `repo:remote`, `repo:folder:local:feat`…). */
  expanded: ReadonlyMap<string, boolean>;
  favorites?: readonly string[] | null;
  /** The current repository (of the active file), whose lists are shown when the repositories' branches differ. */
  current?: string | null;
  /** Recently checked-out branches (newest first). */
  recent?: readonly string[];
  /** Tags of the current repository. */
  tags?: readonly string[];
  /** Branch operations act on all repositories (the setting): the common branches are listed. */
  sync: boolean;
  /**
   * The roots branch operations on all repositories act on (the current root project's); the
   * notice and the common branches concern these only. All of `repos` when absent.
   */
  scope?: readonly string[];
}

/**
 * Rows of the Branches popup with several repositories (the popup's project list chooses the
 * current one): actions; then, with `sync`, the branches common to all of them (acting on all of
 * them; a notice when the repositories are on different branches), otherwise the current
 * repository's recent, local and remote branches and tags, in collapsible groups (Recent open,
 * Local open only without Recent). A query
 * filters actions and branches, expands every group, and adds the other repositories' matching
 * branches.
 */
export function buildMultiRepoRows({
  repos,
  branches,
  worktrees = {},
  query,
  actions,
  expanded,
  favorites = null,
  current = null,
  recent = [],
  tags = [],
  groupByPrefix = true,
  showRecent = true,
  showTags = true,
  sync,
  scope,
}: MultiRepoInput): RepoRow[] {
  const q = query.trim();
  const synced = scope ? repos.filter((r) => scope.includes(r.root)) : repos;
  const match = (text: string): number[] | null | false => (q ? (fuzzyMatch(text, q) ?? false) : null);
  const open = (key: string, byDefault: boolean) => !!q || (expanded.get(key) ?? byDefault);
  const blocks: RepoRow[][] = [];

  blocks.push(actionRows(actions, match, !q));

  /** A group row followed (when expanded) by its children; nothing when it has none. */
  const group = (out: RepoRow[], key: string, label: string, children: RepoRow[], byDefault: boolean) => {
    if (!children.length) return;
    const expandedNow = open(key, byDefault);
    out.push({ type: "group", key, label, expanded: expandedNow, depth: 0 });
    if (expandedNow) out.push(...children);
  };
  const folder = (r: { key: string; label: string; depth: number; expanded: boolean }): RepoRow => ({
    type: "group",
    key: r.key,
    label: r.label,
    expanded: r.expanded,
    depth: r.depth,
  });
  const branchRows = (
    repo: RepoEntry,
    list: readonly Branch[],
    kind: BranchGroupKind,
    depth: number,
    grouped = groupByPrefix,
  ): RepoRow[] => {
    const items = list.flatMap((b): PrefixItem<Branch>[] => {
      const m = match(b.name);
      return m === false
        ? []
        : [{ item: b, name: b.name, matches: m, pinned: b.current || isFavoriteBranch(b, favorites) }];
    });
    return prefixTreeRows(items, {
      keyPrefix: `repo:folder:${kind}:`,
      depth,
      grouped,
      isOpen: (k, path, inner) =>
        open(
          k,
          defaultFolderOpen(
            kind,
            path,
            inner.some((i) => i.item.current),
          ),
        ),
    }).map((r): RepoRow =>
      r.type === "folder"
        ? folder(r)
        : {
            type: "branch",
            key: `branch:${repo.root}:${kind}:${r.item.name}`,
            repo,
            branch: r.item,
            group: kind,
            label: r.label,
            depth: r.depth,
            matches: r.matches,
            favorite: isFavoriteBranch(r.item, favorites),
          },
    );
  };
  const commonRows = (list: readonly CommonBranch[], kind: "local" | "remote", depth = 1): RepoRow[] => {
    const items = list.flatMap((b): PrefixItem<CommonBranch>[] => {
      const m = match(b.name);
      return m === false ? [] : [{ item: b, name: b.name, matches: m, pinned: b.current || b.favorite }];
    });
    return prefixTreeRows(items, {
      keyPrefix: `common:folder:${kind}:`,
      depth,
      grouped: groupByPrefix,
      isOpen: (k, path, inner) =>
        open(
          k,
          defaultFolderOpen(
            kind,
            path,
            inner.some((i) => i.item.current),
          ),
        ),
    }).map((r): RepoRow =>
      r.type === "folder"
        ? folder(r)
        : {
            type: "common",
            key: `common:${r.item.name}`,
            branch: r.item,
            label: r.label,
            depth: r.depth,
            matches: r.matches,
          },
    );
  };

  const branchesSubgroup = (groupKey: string, rows: RepoRow[], count: number): RepoRow[] => {
    if (!rows.length) return [];
    const expandedNow = open(groupKey, true);
    return [
      {
        type: "group",
        key: groupKey,
        label: tx("Branches"),
        expanded: expandedNow,
        depth: 1,
        icon: "branch",
        count,
      },
      ...(expandedNow ? rows : []),
    ];
  };

  const worktreeGroupRows = (
    items: ReadonlyArray<{ repo: RepoEntry; entries: ReturnType<typeof filterWorktreeEntries> }>,
    groupKey: string,
    depth: number,
  ): RepoRow[] => {
    const flat = items.flatMap(({ repo, entries }) => entries.map((m) => ({ repo, ...m })));
    if (!flat.length) return [];
    const expandedNow = open(groupKey, false);
    const out: RepoRow[] = [
      {
        type: "group",
        key: groupKey,
        label: tx("Worktrees"),
        expanded: expandedNow,
        depth,
        icon: "worktree",
        count: flat.length,
      },
    ];
    if (expandedNow) {
      for (const item of flat) {
        out.push({
          type: "worktree",
          key: `worktree:${item.repo.root}:${item.entry.worktree.path}`,
          repo: item.repo,
          worktree: item.entry.worktree,
          name: item.entry.name,
          branch: item.entry.branch,
          depth: depth + 1,
          matches: item.matches,
          branchMatches: item.branchMatches,
        });
      }
    }
    return out;
  };

  const groups: RepoRow[] = [];
  if (sync && widgetShowsRepo(synced))
    groups.push({
      type: "notice",
      key: "notice:diverged",
      label: tx("Branches have diverged"),
      detail: tx("Check out the same branch in all repositories to operate on them together."),
    });
  let shown = new Set<string>();
  const currentRepo = repos.find((r) => r.root === current) ?? repos[0];
  if (sync) {
    const loaded = synced.every((r) => branches[r.root]);
    const common = loaded
      ? commonBranches(
          synced.map((r) => branches[r.root]!),
          favorites,
        )
      : { local: [], remote: [] };
    shown = new Set([...common.local, ...common.remote].map((b) => `${b.remote}:${b.name}`));
    const seenWorktrees = new Set<string>();
    let hasWorktrees = false;
    const syncedWorktrees = synced.flatMap((repo) => {
      const local = sortLocal(branches[repo.root] ?? [], favorites);
      const { worktreeEntries } = partitionLocalWorktrees(local, worktrees[repo.root] ?? [], repo.root);
      const unique = worktreeEntries.filter((e) => {
        const key = pathKey(e.worktree.path);
        if (seenWorktrees.has(key)) return false;
        seenWorktrees.add(key);
        return true;
      });
      if (unique.length) hasWorktrees = true;
      return [{ repo, entries: filterWorktreeEntries(unique, match) }];
    });
    const matchedCommon = common.local.filter((b) => match(b.name) !== false).length;
    const localChildren = hasWorktrees
      ? [
          ...branchesSubgroup("common:local:branches", commonRows(common.local, "local", 2), matchedCommon),
          ...worktreeGroupRows(syncedWorktrees, "common:local:worktrees", 1),
        ]
      : commonRows(common.local, "local", 1);
    group(
      groups,
      "common:local",
      hasWorktrees ? tx("Common Local Branches/Worktrees") : tx("Common Local Branches"),
      localChildren,
      true,
    );
    group(groups, "common:remote", tx("Common Remote Branches"), commonRows(common.remote, "remote"), false);
  } else if (currentRepo) {
    const list = branches[currentRepo.root] ?? [];
    const { localBranches, worktreeEntries } = partitionLocalWorktrees(
      sortLocal(list, favorites),
      worktrees[currentRepo.root] ?? [],
      currentRepo.root,
    );
    const hasWorktrees = worktreeEntries.length > 0;
    const matchedWorktrees = filterWorktreeEntries(worktreeEntries, match);
    const recentList = q || !showRecent ? [] : recentLocal(localBranches, recent);
    const name = currentRepo.name;
    const recentRows = branchRows(currentRepo, recentList, "recent", 1);
    const matchedLocal = localBranches.filter((b) => match(b.name) !== false).length;
    const localRows = branchRows(currentRepo, localBranches, "local", hasWorktrees ? 2 : 1);
    const localChildren = hasWorktrees
      ? [
          ...branchesSubgroup("repo:local:branches", localRows, matchedLocal),
          ...worktreeGroupRows([{ repo: currentRepo, entries: matchedWorktrees }], "repo:local:worktrees", 1),
        ]
      : localRows;
    group(groups, "repo:recent", tx`Recent Branches in ${name}`, recentRows, true);
    group(
      groups,
      "repo:local",
      hasWorktrees ? tx`Local Branches/Worktrees in ${name}` : tx`Local Branches in ${name}`,
      localChildren,
      !recentRows.length,
    );
    group(
      groups,
      "repo:remote",
      tx`Remote Branches in ${name}`,
      branchRows(currentRepo, sortRemote(list, favorites), "remote", 1),
      false,
    );
    if (showTags) {
      const tagRows = sortTags(tags).flatMap((t): RepoRow[] => {
        const m = match(t);
        return m === false
          ? []
          : [{ type: "tag", key: `tag:${currentRepo.root}:${t}`, repo: currentRepo, tag: t, depth: 1, matches: m }];
      });
      group(groups, "repo:tags", tx`Tags in ${name}`, tagRows, false);
    }
  }
  blocks.push(groups);

  if (q) {
    for (const repo of repos) {
      if (!sync && repo === currentRepo) continue;
      const list = branches[repo.root] ?? [];
      const own = (l: Branch[]) => l.filter((b) => !shown.has(`${b.remote}:${b.name}`));
      const { localBranches, worktreeEntries } = partitionLocalWorktrees(
        own(sortLocal(list, favorites)),
        worktrees[repo.root] ?? [],
        repo.root,
      );
      const wtRows = filterWorktreeEntries(worktreeEntries, match).map(
        ({ entry, matches, branchMatches }): RepoRow => ({
          type: "worktree",
          key: `worktree:${repo.root}:${entry.worktree.path}`,
          repo,
          worktree: entry.worktree,
          name: entry.name,
          branch: entry.branch,
          depth: 0,
          matches,
          branchMatches,
        }),
      );
      const rows = [
        ...branchRows(repo, localBranches, "local", 0, false),
        ...wtRows,
        ...branchRows(repo, own(sortRemote(list, favorites)), "remote", 0, false),
      ];
      if (rows.length) blocks.push([{ type: "section", key: `section:${repo.root}`, label: repo.name }, ...rows]);
    }
  }

  const rows: RepoRow[] = [];
  for (const block of blocks) {
    if (!block.length) continue;
    if (rows.length && block[0]!.type !== "section")
      rows.push({ type: "section", key: `separator:${rows.length}`, label: "" });
    rows.push(...block);
  }
  return rows;
}
