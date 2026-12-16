import { useEffect, useReducer } from "react";
import type { AgentLimit } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { limitLabel } from "./composerModel";
import { matchesNamedProfile, verifiedDefaultProfile } from "./profileIdentity";
import { quotaWindows } from "./quotaWindows";
import { useAgents } from "./store";
import { quotaColor } from "./wrapperUsage";
import styles from "./DraftQuota.module.css";

interface DraftAccount {
  provider: string;
  profileId?: string | null;
  profileBindingKey?: string | null;
}

/** Passive: rendering an empty draft never starts a CLI or queries an account.
 * Each session's newest report is moved to the end of the map on receipt.
 * Both profile identity fields must be explicit nulls for a confirmed default. */
export function DraftQuota({ provider, profileId = null, profileBindingKey }: DraftAccount) {
  const enabled = useProject((s) => s.settings?.agents?.showUsageLimits !== false);
  const supported = provider === "claude" || provider === "codex";
  const reported = useAgents((s) => {
    if (!enabled || !supported) return;
    let latest: AgentLimit[] | undefined;
    for (const [id, limits] of s.limits) {
      const task = s.tasks.get(id);
      if (task?.provider === provider && (profileId === null
        ? verifiedDefaultProfile(task)
        : matchesNamedProfile(task, provider, { profileId, profileBindingKey }))) latest = limits;
    }
    return latest;
  });

  // Wake for a reset or to refresh the minute-resolution tooltip. No polling.
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  useEffect(() => {
    const resets = reported?.flatMap((l) => l.resetsMs != null && l.resetsMs > now ? [l.resetsMs] : []);
    if (!resets?.length) return;
    const timer = setTimeout(refresh, Math.min(60_000, Math.min(...resets) - now));
    return () => clearTimeout(timer);
  }, [reported, now]);
  if (!enabled || !supported) return null;
  const limits = quotaWindows(provider, reported ?? [], now)
    .filter((l) => l.window === "five_hour" || l.window === "seven_day");
  if (!limits.length) return null;
  return (
    <span className={styles.rings}>
      {limits.map((l) => <Ring key={l.window} limit={l} now={now} />)}
    </span>
  );
}

function Ring({ limit, now }: { limit: AgentLimit; now: number }) {
  const tx = useTx();
  const short = limit.window === "five_hour" ? "5H" : "7D";
  const label = limit.usedPercent == null ? null : limitLabel(limit, now);
  const title = label?.detail ?? tx`${short} limit unavailable: no current reading for this profile.`;
  return (
    <span
      className={styles.ring}
      role={label ? "meter" : "img"}
      title={title}
      aria-label={title}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
      aria-valuenow={label?.percent}
      data-tone={limit.usedPercent == null ? "missing" : quotaColor(limit.usedPercent)}
    >
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" strokeWidth="3" aria-hidden="true">
        <circle cx="10" cy="10" r="8" stroke="var(--border)" />
        {label && (
          <circle cx="10" cy="10" r="8" pathLength="100" stroke="currentColor"
            strokeDasharray={`${label.percent} 100`} transform="rotate(-90 10 10)" />
        )}
      </svg>
      <span>{short}</span>
      <strong>{label ? `${label.percent}%` : "—"}</strong>
    </span>
  );
}
