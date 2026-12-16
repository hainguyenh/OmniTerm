import { useRef, useState } from "react";
import type { AgentUsage } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Popup, T } from "@/ui";
import { usageLabel } from "./composerModel";
import { contextPercent, contextWindow } from "./wrapperUsage";
import styles from "./Session.module.css";
import panel from "./ContextMeter.module.css";

const COLORS = ["#4599ee", "#e67e33", "#19af92", "#ad96ee", "#c99650", "#839bb5", "#ce75ad"];
const counts = (entries?: Record<string, number> | null) =>
  Object.entries(entries ?? {}).filter(([name, n]) => name.trim() && Number.isSafeInteger(n) && n >= 0);

function ContextDetails({ usage }: { usage: AgentUsage }) {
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
  const pct = (n: number) => `${((100 * n) / size).toFixed(1)}%`;
  // Counts can overlap (or be incomplete). Keep the reported rows, but never stack
  // overlapping counts or fabricate a category to fill the remainder.
  const sum = parts.reduce((total, [, count]) => total + count, 0);
  const additive = sum <= used;
  const segments = additive
    ? parts.map(([, n], i) => ({ n, color: COLORS[i % COLORS.length] ?? "var(--fg-subtle)" }))
    : [];
  if (!additive || used > sum) segments.push({ n: additive ? used - sum : used, color: "var(--fg-subtle)" });
  if (reserved && used < size) segments.push({ n: Math.min(reserved, size - used), color: "var(--fg-muted)" });
  const row = (label: string, n: number, color: string, isDeferred = false) => (
    <div className={panel.row} key={label}>
      <span aria-hidden="true" className={panel.dot} style={{ backgroundColor: color }} />
      <span>{label}:</span>{" "}<span>{n.toLocaleString()}</span>
      <span>{isDeferred ? "—" : pct(n)}</span>
    </div>
  );
  return (
    <div className={panel.content}>
      <header className={panel.line}>
        <strong><T>Context window</T></strong>
        {context?.model && <span className={panel.muted}>{context.model}</span>}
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
          {context?.autoCompactThreshold != null && context.autoCompactThreshold > 0 && (
            <span className={panel.muted}>{tx`Auto-compact threshold: ${context.autoCompactThreshold.toLocaleString()}`}</span>
          )}
        </>
      )}
      {size < usage.size && <span className={panel.muted}>{tx`Model capacity: ${usage.size.toLocaleString()}`}</span>}
      {context?.isAutoCompactEnabled != null && (
        <span className={panel.muted}><T>Estimated by the active session. Deferred tools are not counted.</T></span>
      )}
      <div className={panel.rows}>
        {parts.map(([name, n], i) => row(name, n, additive ? COLORS[i % COLORS.length] ?? "var(--fg-subtle)" : "var(--fg-subtle)"))}
        {!parts.length && <span className={panel.muted}><T>No category breakdown reported</T></span>}
        {reserved > 0 && row(tx("Autocompact buffer"), reserved, "var(--fg-muted)")}
        {row(tx("Free space"), free, "var(--border)")}
        {deferred.map(([name, n]) => row(tx`${name} (deferred)`, n, "var(--fg-subtle)", true))}
      </div>
      {groups.map(({ name, items }) => items.length > 0 && (
        <details key={name} className={panel.details}>
          <summary>{name} ({items.length})</summary>
          {items.map(([item, count]) => (
            <div className={panel.line} key={item}><span>{item}</span><span>{count.toLocaleString()}</span></div>
          ))}
        </details>
      ))}
    </div>
  );
}

export function ContextMeter({ usage }: { usage: AgentUsage }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const tx = useTx();
  const pct = contextPercent(usage);
  if (pct === null) return null;
  const { short, detail } = usageLabel(usage);
  const title = tx`Context window: ${short} used, ${detail}`;
  return (
    <>
      <button type="button" ref={ref} title={title} aria-label={title} aria-expanded={open}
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
        <ContextDetails usage={usage} />
      </Popup>
    </>
  );
}
