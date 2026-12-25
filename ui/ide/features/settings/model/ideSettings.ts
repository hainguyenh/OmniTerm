/**
 * OmniTerm: "Show IDE settings". Off (the default), the Settings tree leaves out the top-level
 * groups that only matter for working on code; they keep their values, stay searchable, and a page
 * opened by a link is listed while it is shown. Which groups those are is the host's policy
 * (`setIdeSettingsGroups`); without one the dialog has no such switch.
 */
import { create } from "zustand";
import { groupKey, type PageNode } from "./pages";

const STORAGE_KEY = "omniterm.settings.showIdeSettings";

function stored(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export const useIdeSettings = create<{ shown: boolean }>(() => ({ shown: stored() }));

export function setShowIdeSettings(shown: boolean): void {
  useIdeSettings.setState({ shown });
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, shown ? "1" : "0");
  } catch {
    // The choice then lasts for this window only.
  }
}

let ideGroups: ReadonlySet<string> | null = null;

/** Sets the groups (by title) the switch hides; returns a disposer restoring none. */
export function setIdeSettingsGroups(groups: readonly string[]): () => void {
  const keys: ReadonlySet<string> = new Set(groups.map(groupKey));
  ideGroups = keys;
  return () => {
    if (ideGroups === keys) ideGroups = null;
  };
}

export function hasIdeSettings(): boolean {
  return ideGroups !== null;
}

/** `node` cut down to the branch leading to `key` (with what is below `key`), or null. */
function branchTo(node: PageNode, key: string): PageNode | null {
  if (node.key === key) return node;
  for (const child of node.children) {
    const branch = branchTo(child, key);
    if (branch) return { ...node, children: [branch] };
  }
  return null;
}

/** The tree without the IDE groups; `keep` (the page being shown) stays listed wherever it is. */
export function withoutIdeGroups(roots: readonly PageNode[], keep?: string): PageNode[] {
  const hidden = ideGroups;
  if (!hidden) return [...roots];
  return roots.flatMap((root) => {
    if (!hidden.has(root.key)) return [root];
    const branch = keep ? branchTo(root, keep) : null;
    return branch ? [branch] : [];
  });
}
