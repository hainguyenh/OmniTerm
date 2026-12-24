/** The recorded freezes as plain English text, for reading or pasting into a bug report. */
import { FREEZE_MS, MAX_FREEZES, readFreezes, type Freeze, type FreezeScript } from "./freezes";

interface Total {
  count: number;
  total: number;
  longest: number;
}

function add(totals: Map<string, Total>, key: string, ms: number) {
  const t = totals.get(key) ?? { count: 0, total: 0, longest: 0 };
  totals.set(key, { count: t.count + 1, total: t.total + ms, longest: Math.max(t.longest, ms) });
}

const where = ({ file, pos, fn }: FreezeScript) =>
  `${file || "(unknown file)"}${pos === null ? "" : `:${pos}`} ${fn || "(anonymous)"}`;

/** Totals per script and function, the most total time first. */
function summary(freezes: Freeze[]): string[] {
  const totals = new Map<string, Total>();
  for (const f of freezes) {
    if (!f.scripts.length) add(totals, "(no script detail)", f.ms);
    for (const s of f.scripts) add(totals, where(s), s.ms);
  }
  return [...totals]
    .sort(([, a], [, b]) => b.total - a.total)
    .map(
      ([key, t]) =>
        `- ${key}: ${t.count} ${t.count === 1 ? "time" : "times"}, total ${t.total} ms, longest ${t.longest} ms`,
    );
}

function lines(f: Freeze): string[] {
  const parts = [
    new Date(f.at).toISOString(),
    `${f.ms} ms`,
    ...(f.blockingMs === null ? [] : [`blocking ${f.blockingMs} ms`]),
    f.visible ? "window visible" : "window not visible throughout",
  ];
  return [parts.join("  "), ...f.scripts.map((s) => `    ${where(s)} (${s.type}) ${s.ms} ms`)];
}

export function freezeReport(freezes: Freeze[] = readFreezes()): string {
  const header = [
    "OmniTerm freeze report",
    `Freezes over ${FREEZE_MS} ms: ${freezes.length} (the last ${MAX_FREEZES} are kept). Times are UTC.`,
    "",
  ];
  if (!freezes.length) return [...header, "No freezes recorded."].join("\n");
  const newest = [...freezes].sort((a, b) => b.at - a.at);
  return [
    ...header,
    "By script and function (count, total, longest):",
    ...summary(freezes),
    "",
    "Freezes, newest first:",
    ...newest.flatMap(lines),
  ].join("\n");
}
