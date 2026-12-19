import type { ExternalSession } from "@/bindings";

export interface ExternalGroup {
  /** Normalised folder, or "" for sessions that name none. */
  key: string;
  /** The folder as the transcript wrote it; null for the "Other" group. */
  path: string | null;
  sessions: ExternalSession[];
  latest: number;
}

/** Windows spelling is normalised (slashes, drive letter, trailing slash); names are not case-folded. */
export function folderKey(path: string): string {
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(path)) {
    return path.replace(/\\/g, "/").replace(/\/+$/, "").replace(/^[A-Z]:/, (drive) => drive.toLowerCase());
  }
  return path.replace(/\/+$/, "") || "/";
}

export function folderName(path: string): string {
  const key = folderKey(path);
  return key.slice(key.lastIndexOf("/") + 1) || key;
}

/**
 * Groups sessions by the folder they ran in: the open project's folder first, then the folder
 * with the most recent session; sessions with no folder go last, in "Other". Rows in a group
 * stay newest first.
 */
export function groupByFolder(sessions: ExternalSession[], currentRoot: string | null): ExternalGroup[] {
  const groups = new Map<string, ExternalGroup>();
  for (const session of sessions) {
    const key = session.cwd ? folderKey(session.cwd) : "";
    let group = groups.get(key);
    if (!group) {
      group = { key, path: session.cwd ?? null, sessions: [], latest: 0 };
      groups.set(key, group);
    }
    group.sessions.push(session);
    group.latest = Math.max(group.latest, session.updatedMs ?? 0);
  }
  const current = currentRoot ? folderKey(currentRoot) : null;
  const rank = (group: ExternalGroup) => (group.key === "" ? 2 : group.key === current ? 0 : 1);
  for (const group of groups.values()) group.sessions.sort((a, b) => (b.updatedMs ?? 0) - (a.updatedMs ?? 0));
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || b.latest - a.latest);
}
