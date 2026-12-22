import { useEffect, useReducer } from "react";
import type { AgentLimit } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { tooltipAttrs } from "@/ui/Tooltip";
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
  allowDefault?: boolean;
}

const MAX_READING_AGE_MS = 10 * 60_000;

/** Never starts a CLI or refreshes account data. Only a report from a verified
 * wrapper route can contribute quota. Terminal cache files do not prove its account. */
export function DraftQuota({ provider, profileId = null, profileBindingKey, allowDefault = true }: DraftAccount) {
  const enabled = useProject((s) => s.settings?.agents?.showUsageLimits !== false);
  const supported = provider === "claude" || provider === "codex";
  const matched = (task: Parameters<typeof verifiedDefaultProfile>[0] & { provider: string }) =>
    task.provider === provider && (profileId === null
      ? allowDefault && verifiedDefaultProfile(task)
      : matchesNamedProfile(task, provider, { profileId, profileBindingKey }));
  const fromWrapper = useAgents((s) => {
    if (!enabled || !supported) return;
    let latest: string | undefined;
    for (const [id] of s.limits) {
      const task = s.tasks.get(id);
      if (task && matched(task) && s.limitReported.has(id)) latest = id;
    }
    return latest;
  });
  const cached = useAgents((s) => fromWrapper ? s.limits.get(fromWrapper) : undefined);
  const cachedAt = useAgents((s) => fromWrapper ? s.limitReported.get(fromWrapper) : undefined);
  const reading = cached && cachedAt != null ? { limits: cached, reportedMs: cachedAt } : null;

  // Hide a percentage when its reset or freshness deadline passes. No polling.
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  const reported = reading && Number.isFinite(reading.reportedMs)
    && reading.reportedMs <= now + 60_000 && now - reading.reportedMs < MAX_READING_AGE_MS ? reading : null;
  useEffect(() => {
    if (!reported) return;
    const resets = reported.limits.flatMap((l) => l.resetsMs != null && l.resetsMs > now ? [l.resetsMs] : []);
    const expires = reported.reportedMs + MAX_READING_AGE_MS;
    const timer = setTimeout(refresh, Math.min(60_000, Math.min(expires, ...resets) - now));
    return () => clearTimeout(timer);
  }, [reported, now]);
  if (!enabled || !supported) return null;
  const limits = quotaWindows(provider, reported?.limits ?? [], now)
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
      {...tooltipAttrs(title, undefined, true)}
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
