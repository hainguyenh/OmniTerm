/**
 * The account's quota in the chat box: one donut, its upper arc the 5-hour window and its
 * lower arc the 7-day one, then both percentages. Either opens every reported window with
 * its reset time, and the account's credits and reset credits when the agent reports them.
 */
import { useRef, useState } from "react";
import clsx from "clsx";
import type { AgentCredits, AgentLimit } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Popup, T, tooltipAttrs } from "@/ui";
import { limitLabel, limitName, untilReset } from "./composerModel";
import { formatSentAt } from "./conversation";
import { quotaColor } from "./wrapperUsage";
import styles from "./QuotaMeter.module.css";

/** Left to right: over the top, and under the bottom. */
const ARCS = [
  { window: "five_hour", path: "M2.6 8.7A7.5 7.5 0 0 1 17.4 8.7" },
  { window: "seven_day", path: "M2.6 11.3A7.5 7.5 0 0 0 17.4 11.3" },
];

interface Props {
  limits: AgentLimit[];
  credits?: AgentCredits | null;
  /** Reset credits left to spend. */
  resets?: number | null;
  now: number;
  className?: string;
}

const percent = (limit: AgentLimit) => Math.min(100, Math.round(limit.usedPercent ?? 0));

/** Every reported window, then the account's credits. A missing reading is unavailable, never 0. */
export function QuotaDetails({ limits, credits, resets, now }: Omit<Props, "className">) {
  const tx = useTx();
  const balance = !credits || !(credits.hasCredits || credits.unlimited) ? null
    : credits.unlimited ? tx("Unlimited") : (credits.balance ?? tx("Unavailable"));
  return (
    <>
      {limits.map((limit) => (
        <div className={styles.window} key={limit.window}>
          <div className={styles.line}>
            <span>{limitName(limit.window)}</span>
            <strong>{limit.usedPercent == null ? tx("Unavailable") : tx`${percent(limit)}% used`}</strong>
          </div>
          {limit.usedPercent != null && (
            <>
              <div className={styles.bar} aria-hidden="true">
                <span data-tone={quotaColor(limit.usedPercent)} style={{ width: `${percent(limit)}%` }} />
              </div>
              <span className={styles.muted}>
                {limit.resetsMs == null ? <T>Reset time not reported</T>
                  : tx`Resets ${formatSentAt(limit.resetsMs, now)}, in ${untilReset(Math.max(0, limit.resetsMs - now))}`}
              </span>
            </>
          )}
        </div>
      ))}
      {balance != null && (
        <div className={styles.line}>
          <span><T>Credits left</T></span>
          <strong>{balance}</strong>
        </div>
      )}
      {resets != null && (
        <div className={styles.line}>
          <span><T>Usage resets left</T></span>
          <strong>{resets}</strong>
        </div>
      )}
    </>
  );
}

export function QuotaMeter({ limits, credits, resets, now, className }: Props) {
  const tx = useTx();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!limits.length) return null;
  const windows = ARCS.map((arc) => ({ ...arc, limit: limits.find((l) => l.window === arc.window) }));
  // A plan with other periods keeps their names: they are never shown as 5h or 7d.
  const short = windows.some((w) => w.limit)
    ? windows.map((w) => (w.limit?.usedPercent == null ? "—" : `${percent(w.limit)}%`)).join("/")
    : limits.map((l) => limitLabel(l, now).short).join(" · ");
  const detail = limits
    .map((l) => (l.usedPercent == null ? tx`${limitName(l.window)}: unavailable` : limitLabel(l, now).detail))
    .join("; ");
  const title = tx`Usage limits. ${detail}`;
  return (
    <>
      <button type="button" ref={ref} className={clsx(styles.meter, className)}
        {...tooltipAttrs(title, undefined, true)} data-tooltip-focus="" aria-label={title}
        aria-haspopup="dialog" aria-expanded={open}
        data-unread={limits.every((l) => l.usedPercent == null) ? "" : undefined}
        onClick={() => setOpen(!open)}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" strokeWidth="3" aria-hidden="true">
          {windows.map(({ window, path, limit }) => (
            <g key={window}>
              <path d={path} stroke="var(--border)" />
              {limit?.usedPercent != null && (
                <path d={path} data-window={window} data-tone={quotaColor(limit.usedPercent)}
                  className={styles.arc} pathLength="100" strokeDasharray={`${percent(limit)} 100`} />
              )}
            </g>
          ))}
        </svg>
        <span>{short}</span>
      </button>
      <Popup open={open} anchor={ref} placement="top-end" onClose={() => setOpen(false)}
        role="dialog" aria-label={tx("Usage limits")} className={styles.popup}>
        <div className={styles.content}>
          <strong><T>Usage limits</T></strong>
          <QuotaDetails limits={limits} credits={credits} resets={resets} now={now} />
        </div>
      </Popup>
    </>
  );
}
