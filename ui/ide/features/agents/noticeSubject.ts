import type { AgentProvider, AgentTask } from "@/bindings";
import type { AgentSubject } from "@/workbench/agentNotifications";

/** Who and where a chat's notice is about. A worktree's own folder name is generated, so its project's is used. */
export function noticeSubject(task: AgentTask, providers: readonly AgentProvider[]): AgentSubject {
  return {
    agent: providers.find((p) => p.id === task.provider)?.name ?? task.provider,
    // Null or absent is the default profile or an unknown one; a named profile's id is its name.
    profile: task.provider === "claude" ? task.profileId : null,
    folder: task.isolation === "worktree" ? (task.projectRoot ?? task.cwd) : task.cwd,
  };
}
