/** A session's figures in the chat box, each as Settings › Agents › Chat allows. */
import type { AgentEntry, AgentTask } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { tooltipAttrs } from "@/ui";
import { costLabel, workTime } from "./composerModel";
import { ContextMeter } from "./ContextMeter";
import { formatDuration } from "./conversation";
import { isBusy } from "./model";
import { QuotaMeter } from "./QuotaMeter";
import { quotaWindows } from "./quotaWindows";
import { useAgents } from "./store";
import { useNow } from "./useNow";
import styles from "./Session.module.css";

interface Props {
  task: AgentTask;
  entries: AgentEntry[] | null;
}

/** The bottom row: context use and the account's quota, when the agent reports them. */
export function Meters({ task, entries }: Props) {
  const show = useProject((s) => s.settings?.agents);
  const now = useNow(isBusy(task.status) ? 1000 : 60_000);
  const usage = show?.showContextUsage !== false ? task.usage : null;
  const reported = useAgents((s) => s.limits.get(task.id));
  const credits = useAgents((s) => s.credits.get(task.id));
  const resets = useAgents((s) => s.resetCredits.get(task.id));
  const limits = quotaWindows(task.provider, reported ?? [], now);
  return (
    <span className={styles.meters}>
      {/* The popup is asked for: it has the quota whatever the prompt shows. */}
      {usage && <ContextMeter usage={usage} model={task.model} entries={entries} quota={{ limits, credits, resets, now }} />}
      {show?.showUsageLimits !== false && (
        <QuotaMeter limits={limits} credits={credits} resets={resets} now={now} className={styles.meter} />
      )}
    </span>
  );
}

/** Cost and work time, at the top right inside the box. */
export function SessionStats({ task, entries }: Props) {
  const tx = useTx();
  const show = useProject((s) => s.settings?.agents);
  const busy = isBusy(task.status);
  const now = useNow(busy ? 1000 : 60_000);
  const cost = show?.showCost === true ? task.usage?.cost : null;
  const work = show?.showWorkTime !== false && entries ? workTime(entries, busy ? now : null) : 0;
  return (
    <>
      {cost && <span {...tooltipAttrs(tx("What the session has cost so far, as the agent reports it"), undefined, true)}>{costLabel(cost)}</span>}
      {work >= 1000 && <span {...tooltipAttrs(tx("Time the agent spent on this task"), undefined, true)}>{formatDuration(work)}</span>}
    </>
  );
}
