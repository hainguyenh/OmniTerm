import { useRef, useState } from "react";
import type { AgentCredits, AgentEntry, AgentLimit, AgentUsage } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Popup, T, tooltipAttrs } from "@/ui";
import { costLabel, usageLabel } from "./composerModel";
import { QuotaDetails } from "./QuotaMeter";
import { contextPercent, contextWindow } from "./wrapperUsage";
import styles from "./Session.module.css";
import panel from "./ContextMeter.module.css";

const COLORS = ["#4599ee", "#e67e33", "#19af92", "#ad96ee", "#c99650", "#839bb5", "#ce75ad"];
const counts = (entries?: Record<string, number> | null) =>
  Object.entries(entries ?? {}).filter(([name, n]) => name.trim() && Number.isSafeInteger(n) && n >= 0);

interface Props {
  usage: AgentUsage;
  model?: string | null;
  entries?: readonly AgentEntry[] | null;
  /** This session's account quota. */
  quota?: { limits: AgentLimit[]; credits?: AgentCredits | null; resets?: number | null; now: number };
}

function percent(n: number, total: number): string {
  if (!total) return "—";
  const ratio = (100 * n) / total;
  return ratio > 0 && ratio < 0.1 ? "<0.1%" : `${ratio.toFixed(1)}%`;
}

// Native Codex reports subsets, whereas Claude reports separate input buckets.
// Only derive reuse when the relevant fields are complete and internally consistent.
const CACHED = "Cached (included in input)";
const REASONING = "Reasoning (included in output)";
const included = (name: string) => name === CACHED || name === REASONING;
function inputReuse(parts: [string, number][], used: number) {
  const values = new Map(parts);
  const input = values.get("Input");
  const reused = values.get(CACHED);
  const read = values.get("Cache read");
  const written = values.get("Cache creation");
  if (input === undefined) return null;
  if (reused !== undefined && read === undefined && written === undefined) {
    return input > 0 && reused <= input && input <= used ? { input, reused } : null;
  }
  if (reused !== undefined || read === undefined || written === undefined) return null;
  const total = input + read + written;
  return total > 0 && total <= used ? { input: total, reused: read } : null;
}

function TranscriptCounts({ entries }: { entries: readonly AgentEntry[] }) {
  const tx = useTx();
  let messages = 0, attachments = 0, tools = 0, agents = 0;
  for (const entry of entries) {
    if (entry.type === "user") {
      messages++;
      attachments += entry.attachments.length;
    } else if (entry.type === "tool") tools++;
    else if (entry.type === "subagent") agents++;
  }
  return (
    <div className={panel.section}>
      <strong><T>Transcript activity</T></strong>
      <div className={panel.stats}>
        <span>{tx`User messages: ${messages.toLocaleString()}`}</span>
        <span>{tx`Attachments: ${attachments.toLocaleString()}`}</span>
        <span>{tx`Tool calls: ${tools.toLocaleString()}`}</span>
        <span>{tx`Subagents: ${agents.toLocaleString()}`}</span>
      </div>
      <span className={panel.muted}><T>Counts from this chat, not token estimates. Includes earlier turns.</T></span>
    </div>
  );
}

function ContextDetails({ usage, entries, model, quota }: Props) {
  const tx = useTx();
  const { used, context } = usage;
  const size = contextWindow(usage);
  const { short } = usageLabel(usage);
  const parts = counts(usage.breakdown).sort((a, b) => b[1] - a[1]);
  const deferred = counts(context?.deferred);
  const groups = Object.entries(context?.details ?? {}).map(([name, items]) => ({
    name, items: counts(items).sort((a, b) => b[1] - a[1]),
  }));
  const buffer = context?.isAutoCompactEnabled !== false ? context?.buffer : null;
  const reserved = buffer != null && buffer > 0 && Number.isSafeInteger(buffer) && buffer <= size ? buffer : 0;
  const free = Math.max(0, size - used - reserved);
  const over = Math.max(0, used - size);
  const threshold = context?.isAutoCompactEnabled !== false ? context?.autoCompactThreshold : null;
  const reuse = inputReuse(parts, used);
  const activeModel = context?.model || model;
  // Counts can overlap (or be incomplete). Keep the reported rows, but never stack
  // overlapping counts or fabricate a category to fill the remainder.
  const sum = parts.reduce((total, [name, count]) => total + (included(name) ? 0 : count), 0);
  const additive = sum <= used;
  const segments = additive
    ? parts.map(([name, n], i) => ({ n: included(name) ? 0 : n, color: COLORS[i % COLORS.length] ?? "var(--fg-subtle)" }))
    : [];
  if (!additive || used > sum) segments.push({ n: additive ? used - sum : used, color: "var(--fg-subtle)" });
  if (reserved && used < size) segments.push({ n: Math.min(reserved, size - used), color: "var(--fg-muted)" });
  const row = (label: string, n: number, color: string, kind: "used" | "other" | "deferred" = "used") => (
    <div className={panel.row} key={label}>
      <span aria-hidden="true" className={panel.dot} style={{ backgroundColor: color }} />
      <span>{label}:</span>{" "}<span>{n.toLocaleString()}</span>
      <span>{kind === "used" ? percent(n, used) : "—"}</span>
      <span>{kind !== "deferred" ? percent(n, size) : "—"}</span>
    </div>
  );
  return (
    <div className={panel.content}>
      <header className={panel.line}>
        <strong><T>Context window</T></strong>
        {activeModel && <span className={panel.muted}>{activeModel}</span>}
      </header>
      <div className={panel.line}>
        <strong>{tx`${short} used`}</strong>
        <span>{tx`${used.toLocaleString()} / ${size.toLocaleString()} tokens`}</span>
      </div>
      <div className={panel.bar} aria-hidden="true">
        {segments.filter(({ n }) => n > 0).map(({ n, color }, index) => (
          <span key={index} data-segment="" style={{ backgroundColor: color, width: `${(100 * n) / Math.max(size, used)}%` }} />
        ))}
      </div>
      {over > 0 && <strong className={panel.warning}>{tx`${over.toLocaleString()} tokens over the window`}</strong>}
      {context?.isAutoCompactEnabled === false ? (
        <span><T>Auto-compact is off</T></span>
      ) : (
        <>
          {context?.autoCompactWindow != null && context.autoCompactWindow > 0 && (
            <div className={panel.line}>
              <span><T>Auto-compact window</T></span><strong>{size.toLocaleString()}</strong>
            </div>
          )}
          {threshold != null && threshold > 0 && threshold <= size && (
            <div className={panel.line}>
              <span className={panel.muted}>{tx`Auto-compact threshold: ${threshold.toLocaleString()}`}</span>
              <strong>{tx`Until auto-compact: ${Math.max(0, threshold - used).toLocaleString()}`}</strong>
            </div>
          )}
        </>
      )}
      {size < usage.size && (
        <div className={panel.line}>
          <span className={panel.muted}>{tx`Model capacity: ${usage.size.toLocaleString()}`}</span>
          <span>{tx`${percent(size, usage.size)} of model capacity`}</span>
        </div>
      )}
      {context?.isAutoCompactEnabled != null && (
        <span className={panel.muted}><T>Estimated by the active session. Deferred tools are not counted.</T></span>
      )}
      {(usage.cost || !!quota?.limits.length) && (
        <div className={panel.section}>
          {usage.cost && (
            <div className={panel.line}>
              <span><T>Estimated cost</T></span><strong>{costLabel(usage.cost)}</strong>
            </div>
          )}
          {!!quota?.limits.length && (
            <>
              <strong><T>Quota</T></strong>
              <QuotaDetails {...quota} />
            </>
          )}
        </div>
      )}
      <div className={panel.rows}>
        <div className={panel.row}>
          <span aria-hidden="true" />
          <strong><T>Category</T></strong>
          <span><T>Tokens</T></span>
          <span><T>Of used</T></span>
          <span><T>Of window</T></span>
        </div>
        {parts.map(([name, n], i) => row(name, n,
          additive && !included(name) ? COLORS[i % COLORS.length] ?? "var(--fg-subtle)" : "var(--fg-subtle)",
        ))}
        {parts.length > 0 && used > sum && row(tx("Uncategorized"), used - sum, "var(--fg-subtle)")}
        {!additive && <span className={panel.muted}><T>Reported categories overlap and are not added together.</T></span>}
        {!parts.length && <span className={panel.muted}><T>No category breakdown reported</T></span>}
        {reserved > 0 && row(tx("Autocompact buffer"), reserved, "var(--fg-muted)", "other")}
        {row(tx("Free space"), free, "var(--border)", "other")}
        {deferred.map(([name, n]) => row(tx`${name} (deferred)`, n, "var(--fg-subtle)", "deferred"))}
      </div>
      {reuse && (
        <div className={panel.section}>
          <div className={panel.line}>
            <strong><T>Prompt cache</T></strong>
            <strong>{tx`Input reused: ${percent(reuse.reused, reuse.input)}`}</strong>
          </div>
          <div className={panel.line}>
            <span>{tx`Total input: ${reuse.input.toLocaleString()}`}</span>
            <span>{tx`New input: ${(reuse.input - reuse.reused).toLocaleString()}`}</span>
          </div>
          <span className={panel.muted}><T>Reused tokens still take up context space.</T></span>
        </div>
      )}
      {groups.map(({ name, items }) => items.length > 0 && (
        <details key={name} className={panel.details}>
          <summary>{name} ({items.length})</summary>
          {items.map(([item, count]) => (
            <div className={panel.line} key={item}><span>{item}</span><span>{count.toLocaleString()}</span></div>
          ))}
        </details>
      ))}
      {entries && entries.length > 0 && <TranscriptCounts entries={entries} />}
    </div>
  );
}

export function ContextMeter(props: Props) {
  const { usage } = props;
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const tx = useTx();
  const pct = contextPercent(usage);
  if (pct === null) return null;
  const { short, detail } = usageLabel(usage);
  const title = tx`Context window: ${short} used, ${detail}`;
  return (
    <>
      <button type="button" ref={ref} {...tooltipAttrs(title, undefined, true)} data-tooltip-focus="" aria-label={title} aria-expanded={open}
        className={styles.meter} onClick={() => setOpen(!open)}>
        <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="8" fill="none" stroke="var(--border)" strokeWidth="3" />
          <circle cx="10" cy="10" r="8" fill="none" stroke={pct > 75 ? "#ef8c28" : "currentColor"}
            strokeWidth="3" pathLength="100" strokeDasharray={`${pct} 100`} transform="rotate(-90 10 10)" />
        </svg>
        {short}
      </button>
      <Popup open={open} anchor={ref} placement="top-end" onClose={() => setOpen(false)}
        role="dialog" aria-label={tx("Context window")} className={panel.popup}>
        <ContextDetails {...props} />
      </Popup>
    </>
  );
}
