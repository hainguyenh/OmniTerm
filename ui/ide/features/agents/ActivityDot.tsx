/** The chat header's state: a dot, and words only for what the dot can't say. */
import type { AgentTask } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { tooltipAttrs } from "@/ui";
import { formatSentAt } from "./conversation";
import { statusLabel, taskActivity } from "./model";
import styles from "./Session.module.css";

type State = Pick<AgentTask, "status" | "paused" | "pauseReason" | "working">;

/** What the dot stands for, in words. */
function dotLabel(task: State): string {
  if (task.pauseReason === "resumeNeeded") return "Resume needed";
  switch (taskActivity(task)) {
    case "suspended":
      return "Suspended";
    case "waiting":
      return "Needs input";
    case "working":
      return task.status === "starting" ? "Starting" : "Running";
    default:
      return statusLabel(task.status);
  }
}

export function ActivityDot({ task }: { task: State }) {
  const tx = useTx();
  const label = tx(dotLabel(task));
  return (
    <span
      className={styles.activityMark}
      data-activity-mark=""
      role="img"
      tabIndex={0}
      aria-label={label}
      {...tooltipAttrs(label, undefined, true)}
    />
  );
}

/** "Suspended", "Usage limit · resets 14:00", "Failed"…; `null` when the dot says it all. */
export function useStatusWords(task: State & Pick<AgentTask, "resetsMs">): string | null {
  const tx = useTx();
  const held = task.paused && task.pauseReason !== "quota";
  if (task.pauseReason === "resumeNeeded") return tx("Resume needed");
  if (held) return tx("Suspended");
  if (task.status === "failed" || task.status === "archived") return tx(statusLabel(task.status));
  if (task.status !== "limited") return null;
  const resets = task.resetsMs == null ? "" : ` · ${tx`resets ${formatSentAt(task.resetsMs)}`}`;
  return `${tx(statusLabel(task.status))}${resets}`;
}
