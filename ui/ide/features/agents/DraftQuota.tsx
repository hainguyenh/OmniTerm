import { useEffect, useReducer } from "react";
import { useProject } from "@/platform/project";
import { matchesNamedProfile, verifiedDefaultProfile } from "./profileIdentity";
import { QuotaMeter } from "./QuotaMeter";
import { quotaWindows } from "./quotaWindows";
import { useAgents } from "./store";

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
  const credits = useAgents((s) => fromWrapper ? s.credits.get(fromWrapper) : undefined);
  const resets = useAgents((s) => fromWrapper ? s.resetCredits.get(fromWrapper) : undefined);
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
  const limits = quotaWindows(provider, reported?.limits ?? [], now);
  return <QuotaMeter limits={limits} credits={reported ? credits : null} resets={reported ? resets : null} now={now} />;
}
