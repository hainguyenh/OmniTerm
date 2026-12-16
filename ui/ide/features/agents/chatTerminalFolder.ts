import type { AgentTask, ProjectInfo } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { isRemoteWindow } from "@/platform/remote";
import { useProject } from "@/platform/project";
import { localTerminalPath } from "../../../platform/terminalFolder";
import { useAgents } from "./store";
import { draftFolder } from "./model";

type TaskFolder = Pick<AgentTask, "id" | "cwd" | "isolation" | "projectRoot">;
export type ChatTerminalTarget = { kind: "draft"; folder: string } | { kind: "task"; task: TaskFolder };

function member(project: ProjectInfo, folder: string): boolean {
  return project.workspace ? project.workspace.projects.includes(folder) : project.root === folder;
}

function folderOf(target: ChatTerminalTarget): string {
  return target.kind === "draft" ? target.folder : target.task.cwd;
}

/** Lexical UI gate only. Terminal launch always needs fresh native validation. */
export function canOpenChatTerminal(project: ProjectInfo | null, target: ChatTerminalTarget): boolean {
  const folder = folderOf(target);
  if (isRemoteWindow() || !project?.trusted || !localTerminalPath(folder)) return false;
  if (target.kind === "draft" || target.task.isolation === "local") return member(project, folder);
  const original = target.task.projectRoot ?? project.root;
  return target.task.isolation === "worktree" && member(project, original);
}

export function isCurrentChatTerminalTarget(project: ProjectInfo, target: ChatTerminalTarget): boolean {
  if (target.kind === "draft") return draftFolder(project, useAgents.getState().draft.projectRoot) === target.folder;
  const task = useAgents.getState().tasks.get(target.task.id);
  return !!task && task.cwd === target.task.cwd && task.projectRoot === target.task.projectRoot
    && task.isolation === target.task.isolation;
}

/** Runs only on click. Use the same native trusted task/worktree check as transcript links. */
export async function resolveChatTerminalFolder(target: ChatTerminalTarget, stillCurrent: () => boolean): Promise<string | null> {
  const { project } = useProject.getState();
  if (!project || !canOpenChatTerminal(project, target) || !isCurrentChatTerminalTarget(project, target)) return null;
  const current = () => !isRemoteWindow() && stillCurrent() && useProject.getState().project === project && isCurrentChatTerminalTarget(project, target);
  const folder = folderOf(target);
  try {
    // The host's draft form accepts only an exact canonical member on disk. The
    // task form proves the live task owns its canonical checkout or worktree.
    const id = target.kind === "draft" ? "" : target.task.id;
    if (target.kind === "task" && !id) return null;
    const result = await call(commands.fsResolveAgentPath(id, folder, folder));
    const resolved = result?.[1] === "dir" ? localTerminalPath(result[0]) : null;
    return resolved === localTerminalPath(folder) && current() ? resolved : null;
  } catch {
    return null;
  }
}
