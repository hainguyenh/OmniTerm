import type { AgentTask } from "@/bindings";
import { projectFolder } from "@/platform/project";
import { historyFolderKey } from "./SessionHistory";

/** Prefer the active file's member, then the last task's member, then manifest order. */
export function defaultTaskProject(
  project: Parameters<typeof projectFolder>[0],
  activePath: string | null,
  last: string | null | undefined,
): string | null {
  const members = project?.workspace?.projects;
  if (!members?.length) return project?.root ?? null;
  const active = activePath ? projectFolder(project, activePath)?.root : null;
  return active ?? (last && members.includes(last) ? last : (members[0] ?? null));
}

/**
 * The folder a new session started from `task` opens in: the project the task works in. A chat
 * imported from the CLI's history records the window's folder as its project, so its working
 * directory decides; a worktree lies outside the projects and belongs to the one it was made from.
 */
export function sameFolderProject(
  project: Parameters<typeof projectFolder>[0],
  task: Pick<AgentTask, "cwd" | "projectRoot">,
): string {
  // The CLI may have recorded the drive letter or separators differently.
  const cwd = historyFolderKey(task.cwd);
  const member = project?.workspace?.projects
    .filter((root) => `${cwd}/`.startsWith(`${historyFolderKey(root)}/`))
    .sort((a, b) => b.length - a.length)[0];
  return member || (task.projectRoot ?? task.cwd);
}
